import type { Stash } from '../../shared/api.ts';
import type { GitRunner } from '../git/runner.ts';
import type { Repo } from '../repos/repo.ts';

/**
 * PLAN §8 "Uncommitted changes": the repository's stashes, read from refs/stash's reflog (what
 * `git stash list` shows) with `git log -g`. Nothing is applied, popped or dropped.
 */

/** Four fields per stash, each terminated by a NUL (git adds a newline after every record). */
const STASH_LOG_FORMAT = '--format=%H%x00%P%x00%ct%x00%gs%x00';
const FIELDS = 4;
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export async function readStashes(git: GitRunner, repo: Repo, signal?: AbortSignal): Promise<Stash[]> {
  const cwd = repo.path;
  // `git log -g refs/stash` fails when there is no stash at all.
  const ref = await git.text('for-each-ref', { cwd, signal, args: ['--format=%(refname)', 'refs/stash'] });
  if (!ref.split('\n').includes('refs/stash')) return [];
  const output = await git.text('log', { cwd, signal, args: ['--walk-reflogs', STASH_LOG_FORMAT], revs: ['refs/stash'] });
  return parseStashLog(output);
}

export function parseStashLog(output: string): Stash[] {
  const tokens = output.split('\0');
  // Whatever follows the last NUL is the final record's newline (or '' for no output).
  const fieldCount = tokens.length - 1;
  if (fieldCount % FIELDS !== 0 || (tokens.at(-1) ?? '').trim() !== '') {
    throw new Error(`unexpected git log -g output: ${fieldCount} fields is not a multiple of ${FIELDS}`);
  }
  const stashes: Stash[] = [];
  for (let i = 0; i < fieldCount; i += FIELDS) {
    const [rawSha = '', parents = '', time = '', subject = ''] = tokens.slice(i, i + FIELDS);
    const sha = rawSha.startsWith('\n') ? rawSha.slice(1) : rawSha;
    const parentList = parents === '' ? [] : parents.split(' ');
    const base = parentList[0];
    if (!SHA.test(sha) || base === undefined || !parentList.every((p) => SHA.test(p))) {
      throw new Error(`unexpected git log -g output near stash ${JSON.stringify(sha.slice(0, 64))}`);
    }
    stashes.push({
      index: stashes.length,
      sha,
      base,
      // A stash commit's parents: HEAD, the index, and the untracked files when it saved any.
      untracked: parentList[2] ?? null,
      ...describe(subject),
      subject,
      time: Number.parseInt(time, 10) || 0,
    });
  }
  return stashes;
}

/**
 * The branch and message in git's description of a stash: "WIP on <branch>: <short hash> <subject>"
 * without a message, "On <branch>: <message>" with one; "(no branch)" on a detached HEAD. Branch
 * names can't contain a colon, so the first ": " ends one.
 */
export function describe(subject: string): { branch: string | null; message: string } {
  const wip = subject.startsWith('WIP on ');
  if (!wip && !subject.startsWith('On ')) return { branch: null, message: subject };
  const rest = subject.slice(wip ? 'WIP on '.length : 'On '.length);
  const colon = rest.indexOf(': ');
  if (colon < 0) return { branch: null, message: subject };
  const name = rest.slice(0, colon);
  let message = rest.slice(colon + 2);
  if (wip) {
    // The base commit's abbreviated hash comes first.
    const space = message.indexOf(' ');
    if (space > 0 && /^[0-9a-f]+$/.test(message.slice(0, space))) message = message.slice(space + 1);
  }
  return { branch: name === '(no branch)' ? null : name, message };
}
