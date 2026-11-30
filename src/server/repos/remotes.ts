import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';

import type { GitRunner } from '../git/runner.ts';
import type { Repo } from './repo.ts';

/** The configured remotes and their URLs, in config order (the first URL of each). */
export async function readRemoteUrls(git: GitRunner, repo: Repo, signal?: AbortSignal): Promise<Map<string, string>> {
  const result = await git.run('config', {
    cwd: repo.path,
    signal,
    args: ['--get-regexp', '^remote\\..*\\.url$'],
    okExitCodes: [0, 1], // 1: no remotes
  });
  const remotes = new Map<string, string>();
  for (const line of result.stdout.toString('utf8').split('\n')) {
    const match = /^remote\.(.+)\.url (.+)$/.exec(line);
    if (match && !remotes.has(match[1]!)) remotes.set(match[1]!, match[2]!.trim());
  }
  return remotes;
}

/**
 * When the repository was last fetched: FETCH_HEAD's modification time (git rewrites it on every
 * fetch, even one that brings nothing new). FETCH_HEAD belongs to a worktree, so a linked
 * worktree also looks at the main one's: a fetch there updated the same remote branches.
 */
export async function readFetchedAt(git: GitRunner, repo: Repo, signal?: AbortSignal): Promise<number | null> {
  const output = await git.text('rev-parse', { cwd: repo.path, signal, args: ['--git-path', 'FETCH_HEAD', '--git-common-dir'] });
  const [own = 'FETCH_HEAD', common = '.'] = output.trimEnd().split('\n');
  const paths = new Set([resolve(repo.path, own), resolve(repo.path, common, 'FETCH_HEAD')]);
  let newest: number | null = null;
  for (const path of paths) {
    try {
      const seconds = Math.floor((await stat(path)).mtimeMs / 1000);
      if (newest === null || seconds > newest) newest = seconds;
    } catch {
      // never fetched here
    }
  }
  return newest;
}
