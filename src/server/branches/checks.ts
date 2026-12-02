import type { BranchCheck, BranchChecksPayload, BranchChecksQuery } from '../../shared/api.ts';
import { HttpError } from '../errors.ts';
import { GitError } from '../git/errors.ts';
import { isMissingObjectError } from '../git/partial.ts';
import type { ParsedRef } from '../git/refs.ts';
import type { GitRunner } from '../git/runner.ts';
import type { RefsSnapshot } from '../graph/graph.ts';
import type { Repo } from '../repos/repo.ts';

/**
 * PLAN §8 "maybe merged": branches the base branch doesn't reach can still be merged in a way the
 * commit graph doesn't show.
 *  - Rebased or cherry-picked: `git cherry <base> <branch>` marks each of the branch's own commits
 *    (merges left out) that has a copy with the same change (patch id) in the base.
 *  - Squash-merged: one base commit made since the branch forked has the same change as the whole
 *    branch (`git diff base...branch`), by `git patch-id`. A squash that needed conflict fixes (or
 *    whose surroundings changed in the base meanwhile) has another change and isn't found.
 *  - A branch whose commits change nothing since it forked adds nothing to the base either.
 * All read-only; in a partial clone the file contents may be missing, and git isn't let to
 * download them (GIT_NO_LAZY_FETCH), so such a branch is reported as not checkable.
 */
export async function checkBranches(
  git: GitRunner,
  repo: Repo,
  snapshot: RefsSnapshot,
  query: BranchChecksQuery,
  signal?: AbortSignal,
): Promise<BranchChecksPayload> {
  const empty = { snapshot: snapshot.id, base: null, against: null, branches: [] };
  const base = findBase(snapshot, query);
  if (!base) return empty;
  const twin = twinOf(base, snapshot.refs);
  const cwd = repo.path;

  // The base line moves to the twin when the twin has everything the base has (fetched, not pulled).
  const twinAhead = twin !== undefined && twin.commit !== base.commit && (await isAncestor(git, cwd, base.commit, twin.commit, signal));
  const against = twinAhead ? twin : base;

  const unmerged = await notMerged(git, cwd, [base.commit, ...(twin ? [twin.commit] : [])], signal);
  const refs = snapshot.refs.filter((ref) => ref.kind !== 'tag' && unmerged.has(fullName(ref)));
  const results = new Map<string, Result>();
  await forEachLimited([...new Set(refs.map((ref) => ref.commit))], PARALLEL, async (tip) => {
    results.set(tip, await checkTip(git, cwd, against.commit, tip, signal));
  });

  return {
    snapshot: snapshot.id,
    base: base.name,
    against: against.name,
    branches: refs.map((ref): BranchCheck => ({ name: ref.name, kind: ref.kind === 'local' ? 'local' : 'remote', tip: ref.commit, ...results.get(ref.commit)! })),
  };
}

/** Branches checked at once; each runs its git commands one after another (the runner allows 8 processes). */
const PARALLEL = 3;
/** A squash merge is looked for only among base commits that touch the branch's files; more files than this, and it isn't looked for. */
const MAX_SQUASH_FILES = 2_000;
/** The same diff on both sides of a patch-id comparison, whatever the user's diff settings. */
const DIFF_OPTIONS = ['--no-renames', '--no-ext-diff', '--no-textconv', '--binary'];

type Result = DistributiveOmit<BranchCheck, 'name' | 'kind' | 'tip'>;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

async function checkTip(git: GitRunner, cwd: string, against: string, tip: string, signal?: AbortSignal): Promise<Result> {
  try {
    const marks = (await git.text('cherry', { cwd, signal, revs: [against, tip] })).split('\n').filter((line) => line !== '');
    const commits = marks.length;
    const equivalent = marks.filter((line) => line.startsWith('-')).length;
    const files = (await git.text('diff', { cwd, signal, args: ['--name-only', '-z', '--no-renames'], revs: [`${against}...${tip}`] }))
      .split('\0')
      .filter((path) => path !== '');
    const result: Result = { state: 'checked', commits, equivalent, changes: files.length > 0 };
    const rebased = commits > 0 && equivalent === commits;
    if (files.length === 0 || rebased || files.length > MAX_SQUASH_FILES) return result;
    const squashedIn = await findSquash(git, cwd, against, tip, files, signal);
    return squashedIn ? { ...result, squashedIn } : result;
  } catch (error) {
    if (error instanceof GitError && error.code === 'GIT_ABORTED') throw error;
    if (await isMissingObjectError(git, cwd, error, signal)) return { state: 'contents_missing' };
    if (error instanceof GitError) return { state: 'failed', message: error.message };
    throw error;
  }
}

/**
 * The base commit (since the branch forked, touching its files) whose patch id equals the one of
 * the branch's whole change; null when there is none. One `git patch-id` hashes both: the
 * branch's diff under its own tip, then each candidate commit.
 */
async function findSquash(git: GitRunner, cwd: string, against: string, tip: string, files: readonly string[], signal?: AbortSignal): Promise<string | null> {
  const candidates = await git.run('log', {
    cwd,
    signal,
    args: ['--no-merges', '--format=commit %H', '-p', ...DIFF_OPTIONS],
    revs: [`${tip}..${against}`],
    paths: files,
  });
  if (candidates.stdout.length === 0) return null;
  const branch = await git.run('diff', { cwd, signal, args: DIFF_OPTIONS, revs: [`${against}...${tip}`] });
  const input = Buffer.concat([Buffer.from(`commit ${tip}\n`), branch.stdout, candidates.stdout]);
  const ids = new Map<string, string>(); // commit → patch id
  let squash: string | null = null;
  for (const line of (await git.text('patch-id', { cwd, signal, args: ['--stable'], input })).split('\n')) {
    const [patchId, commit] = line.split(' ');
    if (patchId && commit && !ids.has(commit)) ids.set(commit, patchId);
  }
  const own = ids.get(tip);
  if (own === undefined) return null;
  for (const [commit, patchId] of ids) {
    // Newest first: the last match is the oldest base commit with the branch's change.
    if (commit !== tip && patchId === own) squash = commit;
  }
  return squash;
}

/** The base branch asked for, or the default branch. */
function findBase(snapshot: RefsSnapshot, query: BranchChecksQuery): ParsedRef | undefined {
  const name = query.base ?? snapshot.defaultBranch;
  if (name === null) return undefined;
  const matches = snapshot.refs.filter((ref) => ref.name === name && ref.kind !== 'tag' && (query.kind === undefined || ref.kind === query.kind));
  const found = matches.find((ref) => ref.kind === 'local') ?? matches[0];
  if (!found) throw new HttpError(400, 'unknown_branch', `There is no branch ${name} (any more).`);
  return found;
}

/** The remote branch a local base tracks, or origin/<same name> when it tracks nothing (as the Branches view pairs them). */
function twinOf(base: ParsedRef, refs: readonly ParsedRef[]): ParsedRef | undefined {
  if (base.kind !== 'local') return undefined;
  const name = base.upstream ?? `origin/${base.name}`;
  return refs.find((ref) => ref.kind === 'remote' && ref.name === name);
}

/** Whether `ancestor` is reachable from `descendant`. */
async function isAncestor(git: GitRunner, cwd: string, ancestor: string, descendant: string, signal?: AbortSignal): Promise<boolean> {
  const count = await git.text('rev-list', { cwd, signal, args: ['--count'], revs: [`${descendant}..${ancestor}`] });
  return Number.parseInt(count, 10) === 0;
}

/** Full names of the branches (local and remote) that none of `bases` reaches. */
async function notMerged(git: GitRunner, cwd: string, bases: readonly string[], signal?: AbortSignal): Promise<Set<string>> {
  for (const sha of bases) if (!/^[0-9a-f]{40,64}$/.test(sha)) throw new Error(`not a commit id: ${sha}`);
  const output = await git.text('for-each-ref', {
    cwd,
    signal,
    args: ['--format=%(refname)', ...bases.map((sha) => `--no-merged=${sha}`), 'refs/heads', 'refs/remotes'],
  });
  return new Set(output.split('\n').filter((line) => line !== ''));
}

function fullName(ref: ParsedRef): string {
  return `${ref.kind === 'local' ? 'refs/heads/' : 'refs/remotes/'}${ref.name}`;
}

/** Runs `task` for every item, at most `limit` at a time. */
async function forEachLimited<T>(items: readonly T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await task(items[next++]!);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}
