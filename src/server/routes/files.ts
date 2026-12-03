import {
  BlamePayload,
  BlameQuery,
  FileHistoryPayload,
  FileHistoryQuery,
  LineHistoryPayload,
  LineHistoryQuery,
} from '../../shared/api.ts';
import type { App } from '../app.ts';
import { readBlame } from '../files/blame.ts';
import { readFileHistory } from '../files/history.ts';
import { readLineHistory } from '../files/line-history.ts';
import type { GitRunner } from '../git/runner.ts';
import { LruCache } from '../lru.ts';
import type { RepoRegistry } from '../repos/registry.ts';
import { findRepo, RepoParams } from './repos.ts';
import { clientGoneSignal } from './signal.ts';

/**
 * PLAN §8 Files view. A history up to a commit, blame at a commit and a line history never
 * change, so they are cached by commit, path and options, independent of the refs snapshot.
 */
export function fileRoutes(app: App, options: { git: GitRunner; registry: RepoRegistry }): void {
  const { git, registry } = options;
  const histories = new LruCache<string, FileHistoryPayload>(32);
  // A blame holds the whole file (up to MAX_BLAME_BYTES), so fewer are kept.
  const blames = new LruCache<string, BlamePayload>(12);
  const lineHistories = new LruCache<string, LineHistoryPayload>(16);

  app.get(
    '/api/repos/:id/file-history',
    { schema: { params: RepoParams, querystring: FileHistoryQuery, response: { 200: FileHistoryPayload } } },
    async (request, reply) => {
      const repo = await findRepo(registry, request.params.id);
      const { at, path } = request.query;
      const key = `${repo.id}:${at}:${path}`;
      const cached = histories.get(key);
      if (cached) return cached;
      const history = await readFileHistory(git, repo, at, path, clientGoneSignal(reply.raw));
      // Without the contents, the list lacks counts and renames: read it again once git has them.
      if (!history.contentsMissing) histories.set(key, history);
      return history;
    },
  );

  app.get(
    '/api/repos/:id/blame',
    { schema: { params: RepoParams, querystring: BlameQuery, response: { 200: BlamePayload } } },
    async (request, reply) => {
      const repo = await findRepo(registry, request.params.id);
      const { at, path, ws, moves, skip } = request.query;
      const key = `${repo.id}:${at}:${ws}${moves}${skip}:${path}`;
      const cached = blames.get(key);
      if (cached) return cached;
      const blame = await readBlame(git, repo, at, path, {
        ignoreWhitespace: ws === '1',
        moves: moves === '1',
        skip: skip === '1',
        signal: clientGoneSignal(reply.raw),
      });
      blames.set(key, blame);
      return blame;
    },
  );

  app.get(
    '/api/repos/:id/line-history',
    { schema: { params: RepoParams, querystring: LineHistoryQuery, response: { 200: LineHistoryPayload } } },
    async (request, reply) => {
      const repo = await findRepo(registry, request.params.id);
      const { at, path, start, end } = request.query;
      const key = `${repo.id}:${at}:${start}-${end}:${path}`;
      const cached = lineHistories.get(key);
      if (cached) return cached;
      const history = await readLineHistory(git, repo, { at, path, start, end, signal: clientGoneSignal(reply.raw) });
      lineHistories.set(key, history);
      return history;
    },
  );
}
