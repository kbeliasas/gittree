import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';

import { installErrorHandler } from './errors.ts';
import { GitError } from './git/errors.ts';

describe('the error handler', () => {
  it('answers a working directory that went away as repo_missing, and a git that can’t run with 503', async () => {
    const app = Fastify();
    installErrorHandler(app);
    app.get('/moved', async () => {
      throw new GitError('GIT_CWD_MISSING', 'directory does not exist: /code/shop', { cwd: '/code/shop' });
    });
    app.get('/no-git', async () => {
      throw new GitError('GIT_NOT_FOUND', 'git isn’t installed: there’s no git command on your PATH.');
    });

    const moved = await app.inject('/moved');
    expect(moved.statusCode).toBe(410);
    expect(moved.json()).toEqual({ error: 'repo_missing', message: 'The repository isn’t at /code/shop any more: it was moved or deleted.', path: '/code/shop' });
    const noGit = await app.inject('/no-git');
    expect(noGit.statusCode).toBe(503);
    expect(noGit.json()).toEqual({ error: 'git_not_found', message: 'git isn’t installed: there’s no git command on your PATH.' });
    await app.close();
  });
});
