import { ChangeDiffQuery, ChangesPayload, FileDiff } from '../../shared/api.ts';
import type { App } from '../app.ts';
import { readChangeDiff, readChanges } from '../changes/changes.ts';
import type { GitRunner } from '../git/runner.ts';
import type { RepoRegistry } from '../repos/registry.ts';
import { findRepo, RepoParams } from './repos.ts';
import { clientGoneSignal } from './signal.ts';

/**
 * PLAN §8 "Uncommitted changes": the Changes view's list and one file's diff. The working tree and
 * the index change without the refs moving, so nothing is cached; the page asks again when it
 * opens, when the tab regains focus and on Refresh.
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
}
