import type { App } from '../app.ts';
import { HttpError } from '../errors.ts';
import { startFetch, type FetchRun } from '../fetch/fetch.ts';
import type { GitRunner } from '../git/runner.ts';
import type { RepoRegistry } from '../repos/registry.ts';
import { readRemoteUrls } from '../repos/remotes.ts';
import { ndjson, NDJSON } from './ndjson.ts';
import { findRepo, RepoParams } from './repos.ts';
import { clientGoneSignal } from './signal.ts';

/**
 * PLAN §8 Fetch, the one write: progress streamed as NDJSON (one FetchEvent per line), then what
 * changed. The client stops a fetch by going away, which kills git. One fetch per repository at a
 * time: git would trip over its own ref locks otherwise.
 */
export function fetchRoutes(app: App, options: { git: GitRunner; registry: RepoRegistry; timeoutMs?: number }): void {
  const { git, registry, timeoutMs } = options;
  const running = new Set<string>();

  app.post('/api/repos/:id/fetch', { schema: { params: RepoParams } }, async (request, reply) => {
    const repo = await findRepo(registry, request.params.id);
    if (running.has(repo.id)) {
      throw new HttpError(409, 'fetch_running', 'This repository is already being fetched; wait for that fetch to finish.');
    }
    running.add(repo.id); // right after the check, with nothing awaited between: a second request can't slip in

    let run: FetchRun;
    try {
      const signal = clientGoneSignal(reply.raw);
      if ((await readRemoteUrls(git, repo, signal)).size === 0) {
        throw new HttpError(409, 'no_remotes', 'This repository has no remotes to fetch from.');
      }
      run = startFetch(git, repo, signal, { timeoutMs });
    } catch (error) {
      running.delete(repo.id);
      throw error;
    }
    // Until git has exited, even when the client left before reading anything.
    void run.finished.finally(() => running.delete(repo.id));

    reply.header('content-type', NDJSON).header('cache-control', 'no-store');
    return reply.send(ndjson(run.events));
  });
}
