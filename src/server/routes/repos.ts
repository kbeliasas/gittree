import { z } from 'zod';

import { OpenRequest, OpenResponse, RepoId, RepoInfo, ReposResponse } from '../../shared/api.ts';
import type { App } from '../app.ts';
import { HttpError } from '../errors.ts';
import type { GitRunner } from '../git/runner.ts';
import { readRepoInfo, toSummary } from '../repos/info.ts';
import type { RepoRegistry } from '../repos/registry.ts';
import { RepoError, RepoMissingError, type Repo } from '../repos/repo.ts';
import { readSettings } from '../settings/settings.ts';
import { clientGoneSignal } from './signal.ts';

export const RepoParams = z.object({ id: RepoId });

/** The repository with this id (opened, recent or found by the scan); 404 for an unknown id, 410 when its folder is gone. */
export async function findRepo(registry: RepoRegistry, id: string): Promise<Repo> {
  let repo: Repo | undefined;
  try {
    repo = await registry.find(id);
  } catch (error) {
    if (error instanceof RepoMissingError) throw new HttpError(410, 'repo_missing', error.message, undefined, { path: error.path });
    throw error;
  }
  if (!repo) {
    throw new HttpError(404, 'repo_not_found', `No repository with id ${id}: it isn't recent or in a scan root (any more).`);
  }
  return repo;
}

/** A path that isn't there, or isn't a folder: 400 with the reason. */
export function pathError(error: unknown): unknown {
  return error instanceof RepoError ? new HttpError(400, error.code.toLowerCase(), error.message) : error;
}

export function repoRoutes(app: App, options: { git: GitRunner; registry: RepoRegistry; configDir: string }): void {
  const { git, registry, configDir } = options;

  app.get('/api/repos', { schema: { response: { 200: ReposResponse } } }, async () => registry.list());

  // A path typed into the switcher: a repository opens; a folder says what it holds.
  app.post('/api/repos', { schema: { body: OpenRequest, response: { 200: OpenResponse } } }, async (request) => {
    let opened;
    try {
      opened = await registry.open(request.body.path);
    } catch (error) {
      throw pathError(error);
    }
    if (opened.kind === 'repo') return { kind: 'repo' as const, repo: toSummary(opened.repo) };
    const { scanRoots } = await readSettings(configDir);
    return { kind: 'folder' as const, path: opened.path, ...(await registry.probe(opened.path, scanRoots)) };
  });

  app.get('/api/repos/:id', { schema: { params: RepoParams, response: { 200: RepoInfo } } }, async (request, reply) =>
    readRepoInfo(git, await findRepo(registry, request.params.id), clientGoneSignal(reply.raw)),
  );

  // The repository page was opened: it moves to the top of the recents.
  app.post('/api/repos/:id/open', { schema: { params: RepoParams } }, async (request, reply) => {
    await registry.opened(await findRepo(registry, request.params.id));
    return reply.code(204).send();
  });

  app.delete('/api/recents/:id', { schema: { params: RepoParams } }, async (request, reply) => {
    if (!(await registry.forget(request.params.id))) {
      throw new HttpError(404, 'not_recent', `No recent repository with id ${request.params.id}.`);
    }
    return reply.code(204).send();
  });

  app.post('/api/scan', { schema: { response: { 200: ReposResponse } } }, async () => {
    await registry.scanner?.rescan();
    return registry.list();
  });
}
