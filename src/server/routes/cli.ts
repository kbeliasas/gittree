import type { App } from '../app.ts';
import { HttpError } from '../errors.ts';
import { CLI_OPEN_PATH, CliOpenRequest, CliOpenResponse } from '../instance/instance.ts';
import { toSummary } from '../repos/info.ts';
import type { RepoRegistry } from '../repos/registry.ts';
import { AUTH_PATH } from '../security/guard.ts';
import { safeEqual, type Session } from '../security/session.ts';
import { pathError } from './repos.ts';

/** Where a sign-in link leads for a repository. */
export function historyPath(repoId: string): string {
  return `/r/${repoId}/history`;
}

/** The home page; with a folder that isn't a repository, it says what the folder holds. */
export function homePath(folder?: string): string {
  return folder === undefined ? '/' : `/?folder=${encodeURIComponent(folder)}`;
}

/**
 * PLAN §8 single instance: a second `gittree` hands its path to this server, which opens it and
 * answers with a fresh one-time sign-in link. Only the CLI can call it: it needs the secret from
 * server.json (mode 600) instead of the browser's cookie, and a browser request is refused.
 */
export function cliRoutes(app: App, options: { secret: string; registry: RepoRegistry; session: Session; port: () => number }): void {
  const { secret, registry, session } = options;

  app.post(CLI_OPEN_PATH, { schema: { body: CliOpenRequest, response: { 200: CliOpenResponse } } }, async (request) => {
    const authorization = request.headers.authorization;
    if (authorization === undefined || !safeEqual(authorization, `Bearer ${secret}`)) {
      throw new HttpError(401, 'unauthorized', 'Only the gittree command can open repositories this way.');
    }
    if (request.headers.origin !== undefined || request.headers['sec-fetch-mode'] !== undefined) {
      throw new HttpError(403, 'cross_site', 'Browsers cannot call this.');
    }
    let opened;
    try {
      opened = await registry.open(request.body.path);
    } catch (error) {
      throw pathError(error);
    }
    const next = opened.kind === 'repo' ? historyPath(opened.repo.id) : homePath(opened.path);
    const token = session.issue(next);
    return {
      authUrl: `http://127.0.0.1:${options.port()}${AUTH_PATH}?token=${encodeURIComponent(token)}`,
      repo: opened.kind === 'repo' ? toSummary(opened.repo) : null,
      folder: opened.kind === 'folder' ? opened.path : null,
    };
  });
}
