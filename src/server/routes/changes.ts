import { ChangeDiffQuery, ChangesPayload, FileDiff, StashesPayload } from '../../shared/api.ts';
import type { App } from '../app.ts';
import { readChangeDiff, readChanges } from '../changes/changes.ts';
import { readStashes } from '../changes/stashes.ts';
import type { GitRunner } from '../git/runner.ts';
import type { RepoRegistry } from '../repos/registry.ts';
import { findRepo, RepoParams } from './repos.ts';
import { clientGoneSignal } from './signal.ts';

/**
 * PLAN §8 "Uncommitted changes": the Changes view's list, one file's diff and the stashes. The
 * working tree, the index and the stashes change without the refs gittree watches moving, so
 * nothing is cached; the page asks again when it opens, when the tab regains focus and on Refresh.
 */
export function changeRoutes(app: App, options: { git: GitRunner; registry: RepoRegistry }): void {
  const { git, registry } = options;

  app.get('/api/repos/:id/changes', { schema: { params: RepoParams, response: { 200: ChangesPayload } } }, async (request, reply) => {
    const repo = await findRepo(registry, request.params.id);
    return readChanges(git, repo, { signal: clientGoneSignal(reply.raw) });
  });

  app.get(
    '/api/repos/:id/changes/diff',
    { schema: { params: RepoParams, querystring: ChangeDiffQuery, response: { 200: FileDiff } } },
    async (request, reply) => {
      const repo = await findRepo(registry, request.params.id);
      const { area, path, old, ws } = request.query;
      return readChangeDiff(git, repo, { area, path, old, ignoreWhitespace: ws === '1', signal: clientGoneSignal(reply.raw) });
    },
  );

  app.get('/api/repos/:id/stashes', { schema: { params: RepoParams, response: { 200: StashesPayload } } }, async (request, reply) => {
    const repo = await findRepo(registry, request.params.id);
    return { stashes: await readStashes(git, repo, clientGoneSignal(reply.raw)) };
  });
}
