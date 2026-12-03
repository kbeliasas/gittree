import { StatsQuery, type StatsPayload } from '../../shared/api.ts';
import type { App } from '../app.ts';
import type { GitRunner } from '../git/runner.ts';
import { LruCache } from '../lru.ts';
import type { RepoRegistry } from '../repos/registry.ts';
import { readSettings } from '../settings/settings.ts';
import { startStats, type StatsTuning } from '../stats/stats.ts';
import type { ChangeCache } from '../stats/store.ts';
import { ndjson, NDJSON } from './ndjson.ts';
import { findRepo, RepoParams } from './repos.ts';
import { clientGoneSignal } from './signal.ts';

/**
 * PLAN §8 Stats, streamed as NDJSON (one StatsEvent per line): progress while commits are counted
 * for the first time, then the stats. Finished stats are kept per refs snapshot and request; the
 * excluded paths are read from config.json on every request.
 */
export function statsRoutes(
  app: App,
  options: { git: GitRunner; registry: RepoRegistry; configDir: string; cache: ChangeCache; tuning?: Partial<StatsTuning> },
): void {
  const { git, registry, configDir, cache } = options;
  const results = new LruCache<string, StatsPayload>(8);

  app.get('/api/repos/:id/stats', { schema: { params: RepoParams, querystring: StatsQuery } }, async (request, reply) => {
    const repo = await findRepo(registry, request.params.id);
    const { ref, since, until, excl } = request.query;
    const exclude = excl === '0' ? [] : (await readSettings(configDir)).stats.excludedPaths;
    const signal = clientGoneSignal(reply.raw);
    const events = await startStats(git, repo, cache.forRepo(repo), { ref, since, until, exclude }, signal, { results, tuning: options.tuning });
    reply.header('content-type', NDJSON).header('cache-control', 'no-store');
    return reply.send(ndjson(events));
  });
}
