import { FileHistoryPayload, FileHistoryQuery } from '../../shared/api.ts';
import type { App } from '../app.ts';
import { readFileHistory } from '../files/history.ts';
import type { GitRunner } from '../git/runner.ts';
import { LruCache } from '../lru.ts';
import type { RepoRegistry } from '../repos/registry.ts';
import { findRepo, RepoParams } from './repos.ts';
import { clientGoneSignal } from './signal.ts';

/**
 * PLAN §8 Files view. A history up to a commit never changes, so it is cached by commit and
 * path, independent of the refs snapshot.
 */
export function fileRoutes(app: App, options: { git: GitRunner; registry: RepoRegistry }): void {
  const { git, registry } = options;
  const histories = new LruCache<string, FileHistoryPayload>(32);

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
}
