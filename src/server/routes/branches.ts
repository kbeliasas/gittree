import { BranchChecksPayload, BranchChecksQuery } from '../../shared/api.ts';
import type { App } from '../app.ts';
import { checkBranches } from '../branches/checks.ts';
import type { GitRunner } from '../git/runner.ts';
import { readSnapshot } from '../graph/graph.ts';
import { LruCache } from '../lru.ts';
import type { RepoRegistry } from '../repos/registry.ts';
import { findRepo, RepoParams } from './repos.ts';
import { clientGoneSignal } from './signal.ts';

/**
 * PLAN §8 Branches view: "maybe merged" checks for the branches the base branch doesn't reach.
 * Everything else in the view comes from the commit graph. Results are kept per refs snapshot and
 * base, unless a check failed (a timeout, say), which the next request tries again.
 */
export function branchRoutes(app: App, options: { git: GitRunner; registry: RepoRegistry }): void {
  const { git, registry } = options;
  const cache = new LruCache<string, BranchChecksPayload>(8);

  app.get(
    '/api/repos/:id/branches/checks',
    { schema: { params: RepoParams, querystring: BranchChecksQuery, response: { 200: BranchChecksPayload } } },
    async (request, reply) => {
      const repo = await findRepo(registry, request.params.id);
      const signal = clientGoneSignal(reply.raw);
      const snapshot = await readSnapshot(git, repo, signal);
      const key = [repo.id, snapshot.id, request.query.base ?? '', request.query.kind ?? ''].join('\0');
      const cached = cache.get(key);
      if (cached) return cached;
      const payload = await checkBranches(git, repo, snapshot, request.query, signal);
      if (!payload.branches.some((branch) => branch.state === 'failed')) cache.set(key, payload);
      return payload;
    },
  );
}
