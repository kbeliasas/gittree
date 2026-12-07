import { lstat, readFile, readlink, realpath } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

import {
  MAX_UNTRACKED_BYTES,
  MAX_UNTRACKED_LISTED,
  type ChangeArea,
  type ChangesPayload,
  type ConflictKind,
  type DiffHunk,
  type FileDiff,
  type WorkingFile,
} from '../../shared/api.ts';
import { FULL_CONTEXT_MAX_BYTES, needingContents, readSizes, sizeable } from '../commits/commit.ts';
import { HttpError } from '../errors.ts';
import { parsePatch, parseRawNumstat, splitCombinedPatch, statusFromLetter, type RawChange } from '../git/diff.ts';
import { isMissingObjectError } from '../git/partial.ts';
import type { GitRunner } from '../git/runner.ts';
import { parseStatus, type TrackedEntry, type UnmergedEntry } from '../git/status.ts';
import type { Repo } from '../repos/repo.ts';
import { readOperation } from './operation.ts';

/**
 * PLAN §8 "Uncommitted changes". Everything here reads: `git status` with GIT_OPTIONAL_LOCKS=0 and
 * `git diff` with diff.autoRefreshIndex=false (env.ts) leave the index alone, and untracked files
 * are read from disk only when git lists them. Nothing is cached: the working tree changes under us.
 */

const STATUS_ARGS = ['--porcelain=v2', '-z', '--branch', '--untracked-files=all', '--find-renames'];
/** Output independent of the user's diff drivers, text conversions and colors. */
const PLAIN_DIFF = ['--no-ext-diff', '--no-textconv', '--no-color'];
/** Untracked files' lines are counted up to this many bytes in all; the rest show no counts. */
const COUNT_BUDGET_BYTES = 32 * 1024 * 1024;
/** git's own test for binary contents: a NUL in the first 8000 bytes. */
const BINARY_SNIFF_BYTES = 8000;
const ZERO_MODE = '000000';
const ZERO_OBJECT = '0'.repeat(40);

interface Counts {
  additions: number | null;
  deletions: number | null;
  binary: boolean;
}

export interface ChangesOptions {
  signal?: AbortSignal;
  /** Default MAX_UNTRACKED_LISTED. */
  maxUntracked?: number;
}

/** The working tree's and the index's changes, as the Changes view lists them. */
export async function readChanges(git: GitRunner, repo: Repo, options: ChangesOptions = {}): Promise<ChangesPayload> {
  const { signal, maxUntracked = MAX_UNTRACKED_LISTED } = options;
  assertWorkTree(repo);
  const [output, stagedCounts, unstagedCounts, operation] = await Promise.all([
    git.text('status', { cwd: repo.path, signal, args: STATUS_ARGS, paths: [] }),
    readCounts(git, repo, true, signal),
    readCounts(git, repo, false, signal),
    readOperation(repo.gitDir),
  ]);
  const status = parseStatus(output);

  const conflicts: WorkingFile[] = [];
  const staged: Array<{ file: WorkingFile; entry: TrackedEntry }> = [];
  const unstaged: Array<{ file: WorkingFile; entry: TrackedEntry }> = [];
  const untracked: string[] = [];
  for (const entry of status.entries) {
    if (entry.kind === 'tracked') {
      if (entry.x !== '.') staged.push({ file: stagedFile(entry, stagedCounts), entry });
      if (entry.y !== '.') unstaged.push({ file: unstagedFile(entry, unstagedCounts), entry });
    } else if (entry.kind === 'unmerged') {
      conflicts.push(conflictFile(entry));
    } else if (entry.kind === 'untracked') {
      untracked.push(entry.path);
    }
  }

  // Sizes: blobs in HEAD and the index from one cat-file call; working-tree files from disk.
  const sizes = await readSizes(git, repo, [
    ...staged.flatMap(({ file, entry }) => [sizeable(file.oldMode, entry.objects.head), sizeable(file.newMode, entry.objects.index)]),
    ...unstaged.map(({ file, entry }) => sizeable(file.oldMode, entry.objects.index)),
  ], signal);
  for (const { file, entry } of staged) setSizes(file, sizes.get(entry.objects.head), sizes.get(entry.objects.index));
  await mapLimit(unstaged, 16, async ({ file, entry }) => {
    const onDisk = file.newMode === ZERO_MODE || file.newMode === '160000' ? undefined : await diskSize(join(repo.path, file.path));
    setSizes(file, sizes.get(entry.objects.index), onDisk);
  });

  const budget = { left: COUNT_BUDGET_BYTES };
  const listed = await mapLimit(untracked.slice(0, maxUntracked), 16, (path) => untrackedFile(repo.path, path, budget));

  const { branch } = status;
  return {
    head: { sha: branch.oid, branch: branch.head },
    upstream:
      branch.upstream === null
        ? null
        : branch.ahead === null || branch.behind === null
          ? { name: branch.upstream, ahead: 0, behind: 0, gone: true }
          : { name: branch.upstream, ahead: branch.ahead, behind: branch.behind },
    operation,
    conflicts,
    staged: staged.map(({ file }) => file),
    unstaged: unstaged.map(({ file }) => file),
    untracked: listed,
    untrackedTotal: untracked.length,
  };
}

export interface ChangeDiffRequest {
  area: ChangeArea;
  path: string;
  /** Staged renames and copies: the path in HEAD. */
  old?: string;
  ignoreWhitespace: boolean;
  signal?: AbortSignal;
  /** Default FULL_CONTEXT_MAX_BYTES. */
  fullContextMaxBytes?: number;
}

/** One file's uncommitted change in one area. */
export async function readChangeDiff(git: GitRunner, repo: Repo, request: ChangeDiffRequest): Promise<FileDiff> {
  assertWorkTree(repo);
  switch (request.area) {
    case 'untracked':
      return untrackedDiff(git, repo, request.path, request.signal);
    case 'conflicts':
      return conflictDiff(git, repo, request);
    default:
      return trackedDiff(git, repo, request);
  }
}

function assertWorkTree(repo: Repo): void {
  if (repo.bare) {
    throw new HttpError(400, 'no_working_tree', 'This is a bare repository: it has no working tree, so nothing in it is uncommitted.');
  }
}

/**
 * Lines added and removed per path: the index against HEAD (`cached`, renames found as git status
 * finds them) or the working tree against the index. Without a partial clone's missing contents,
 * nothing is counted (null).
 */
async function readCounts(git: GitRunner, repo: Repo, cached: boolean, signal?: AbortSignal): Promise<Map<string, Counts> | null> {
  try {
    const output = await git.text('diff', {
      cwd: repo.path,
      signal,
      args: [...(cached ? ['--cached', '-M'] : []), '-z', '--numstat', ...PLAIN_DIFF],
      paths: [],
    });
    return parseNumstat(output);
  } catch (error) {
    if (await isMissingObjectError(git, repo.path, error, signal)) return null;
    throw error;
  }
}

const NUMSTAT = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/;

/** `git diff -z --numstat`: `<added>\t<removed>\t<path>`, or for a rename an empty path then the old and new paths. */
export function parseNumstat(output: string): Map<string, Counts> {
  const counts = new Map<string, Counts>();
  const tokens = output.split('\0');
  for (let i = 0; i < tokens.length; ) {
    const token = tokens[i++]!;
    if (token === '') continue;
    const match = NUMSTAT.exec(token);
    if (!match) throw new Error(`unexpected numstat record: ${JSON.stringify(token)}`);
    let path = match[3]!;
    if (path === '') {
      i++; // the old path
      path = tokens[i++] ?? '';
    }
    const binary = match[1] === '-';
    counts.set(path, {
      additions: binary ? null : Number.parseInt(match[1]!, 10),
      deletions: binary ? null : Number.parseInt(match[2]!, 10),
      binary,
    });
  }
  return counts;
}

function withCounts(file: WorkingFile, counts: Map<string, Counts> | null): WorkingFile {
  const found = counts?.get(file.path);
  if (found) {
    file.additions = found.additions;
    file.deletions = found.deletions;
    if (found.binary) file.binary = true;
  }
  return file;
}

function stagedFile(entry: TrackedEntry, counts: Map<string, Counts> | null): WorkingFile {
  const file: WorkingFile = {
    path: entry.path,
    status: statusFromLetter(entry.x),
    additions: null,
    deletions: null,
    oldMode: entry.modes.head,
    newMode: entry.modes.index,
  };
  if ((entry.x === 'R' || entry.x === 'C') && entry.origPath !== undefined) {
    file.oldPath = entry.origPath;
    if (entry.score !== undefined) file.similarity = entry.score;
  }
  if (entry.submodule) file.submodule = { ...entry.submodule };
  return withCounts(file, counts);
}

function unstagedFile(entry: TrackedEntry, counts: Map<string, Counts> | null): WorkingFile {
  const file: WorkingFile = {
    path: entry.path,
    // `A`: added with --intent-to-add, so the index has an empty entry for it.
    status: statusFromLetter(entry.y),
    additions: null,
    deletions: null,
    oldMode: entry.modes.index,
    newMode: entry.modes.worktree,
  };
  if ((entry.y === 'R' || entry.y === 'C') && entry.origPath !== undefined) {
    file.oldPath = entry.origPath;
    if (entry.score !== undefined) file.similarity = entry.score;
  }
  if (entry.submodule) file.submodule = { ...entry.submodule };
  return withCounts(file, counts);
}

const CONFLICTS: Readonly<Record<string, ConflictKind>> = {
  UU: 'both-modified',
  AA: 'both-added',
  DD: 'both-deleted',
  AU: 'added-by-us',
  UA: 'added-by-them',
  DU: 'deleted-by-us',
  UD: 'deleted-by-them',
};

function conflictFile(entry: UnmergedEntry): WorkingFile {
  const file: WorkingFile = {
    path: entry.path,
    status: 'unmerged',
    additions: null,
    deletions: null,
    // Ours (stage 2) against what is in the working tree now, conflict markers and all.
    oldMode: entry.modes.ours,
    newMode: entry.modes.worktree,
    conflict: CONFLICTS[entry.xy] ?? 'both-modified',
  };
  if (entry.submodule) file.submodule = { ...entry.submodule };
  return file;
}

function setSizes(file: WorkingFile, oldSize: number | undefined, newSize: number | undefined): void {
  if (oldSize !== undefined && file.oldMode !== ZERO_MODE) file.oldSize = oldSize;
  if (newSize !== undefined && file.newMode !== ZERO_MODE) file.newSize = newSize;
}

/**
 * Where a requested path is on disk, checked to be inside the working tree before anything reads it.
 * RepoPath already turns away `..` and absolute paths, and only paths git lists get this far; this
 * holds whatever the platform's separators are (a backslash is one on Windows).
 */
function inWorkTree(repo: Repo, path: string): string {
  const full = resolve(repo.path, path);
  if (!full.startsWith(repo.path + sep)) throw new HttpError(404, 'file_not_changed', `${path} isn't in the working tree.`);
  return full;
}

/** A file's size on disk (a symlink's: its target's length, as git stores it); undefined when it isn't there. */
async function diskSize(path: string): Promise<number | undefined> {
  try {
    const info = await lstat(path);
    return info.isFile() || info.isSymbolicLink() ? info.size : undefined;
  } catch {
    return undefined;
  }
}

/**
 * An untracked file as an added one: its mode and size, and its lines when it is text, no bigger
 * than MAX_UNTRACKED_BYTES and within the request's budget. A folder (git lists one only when it
 * holds another repository) is that repository.
 */
async function untrackedFile(root: string, listed: string, budget: { left: number }): Promise<WorkingFile> {
  const folder = listed.endsWith('/');
  const path = folder ? listed.slice(0, -1) : listed;
  const file: WorkingFile = { path, status: 'added', additions: null, deletions: null, oldMode: ZERO_MODE, newMode: '100644' };
  if (folder) return { ...file, newMode: '160000', repository: true };
  try {
    const full = join(root, path);
    const info = await lstat(full);
    if (info.isSymbolicLink()) {
      // git stores a symlink as its target: one line without a final newline.
      return { ...file, newMode: '120000', newSize: info.size, additions: 1, deletions: 0 };
    }
    if (!info.isFile()) return file;
    file.newMode = info.mode & 0o111 ? '100755' : '100644';
    file.newSize = info.size;
    if (info.size > MAX_UNTRACKED_BYTES || info.size > budget.left) return file;
    budget.left -= info.size;
    const content = await readFile(full);
    if (isBinary(content)) return { ...file, binary: true };
    return { ...file, additions: countLines(content), deletions: 0 };
  } catch {
    return file; // gone or unreadable since git listed it: no counts
  }
}

function isBinary(content: Buffer): boolean {
  return content.subarray(0, BINARY_SNIFF_BYTES).includes(0);
}

function countLines(content: Buffer): number {
  if (content.length === 0) return 0;
  let lines = 0;
  for (let at = content.indexOf(10); at !== -1; at = content.indexOf(10, at + 1)) lines++;
  return content[content.length - 1] === 10 ? lines : lines + 1;
}

/** Staged (index against HEAD) or unstaged (working tree against the index) diff of one file. */
async function trackedDiff(git: GitRunner, repo: Repo, request: ChangeDiffRequest): Promise<FileDiff> {
  const { path, old, ignoreWhitespace, signal } = request;
  const staged = request.area === 'staged';
  const maxBytes = request.fullContextMaxBytes ?? FULL_CONTEXT_MAX_BYTES;
  const cached = staged ? ['--cached'] : [];
  const renamed = staged && old !== undefined && old !== path;
  const paths = renamed ? [old, path] : [path];
  const what = staged ? 'staged' : 'unstaged';
  const download = `git diff${staged ? ' --cached' : ''} -- ${paths.join(' ')}`;

  // The file's record (status, modes, full object ids), as the diff below will see it. Staged: from
  // `git diff --cached --raw`, which compares object ids. Unstaged: from git status, which compares
  // contents; `git diff` without its index refresh (env.ts) would list a file that was only touched.
  let change: ChangeRecord | undefined;
  if (staged) {
    const raw = await needingContents(
      git,
      repo,
      git.text('diff', { cwd: repo.path, signal, args: [...cached, '-z', '--raw', '--no-abbrev', ...(renamed ? ['-M'] : []), ...PLAIN_DIFF], paths }),
      'the file versions this diff compares',
      download,
      signal,
    );
    change = parseRawNumstat(raw).find((c) => c.path === path);
  } else {
    change = await unstagedRecord(git, repo, path, signal);
  }
  if (!change) throw new HttpError(404, 'file_not_changed', `${path} has no ${what} changes (any more).`);
  const base = { path, ...(change.oldPath !== undefined ? { oldPath: change.oldPath } : {}), status: change.status };
  if (change.status === 'unmerged') return { ...base, fullContext: false, columns: 1, hunks: [] };

  const sizes = await readSizes(git, repo, [sizeable(change.oldMode, change.oldObject), ...(staged ? [sizeable(change.newMode, change.newObject)] : [])], signal);
  const oldSize = sizes.get(change.oldObject) ?? 0;
  const newSize = staged ? (sizes.get(change.newObject) ?? 0) : ((await diskSize(inWorkTree(repo, path))) ?? 0);
  const fullContext = oldSize <= maxBytes && newSize <= maxBytes;
  // A file of n bytes has at most n + 1 lines, so this much context always yields a single hunk.
  const context = fullContext ? Math.max(oldSize, newSize) + 1 : 3;
  const output = await needingContents(
    git,
    repo,
    git.text('diff', {
      cwd: repo.path,
      signal,
      args: [...cached, '-p', ...PLAIN_DIFF, `-U${context}`, ...(ignoreWhitespace ? ['-w'] : []), ...(renamed ? ['-M'] : [])],
      paths,
    }),
    'the file versions this diff compares',
    download,
    signal,
  );
  const patch = parsePatch(output);
  return {
    ...base,
    ...(patch.binary ? { binary: true as const } : {}),
    // The working-tree file may have grown since its size was read.
    fullContext: fullContext && patch.hunks.length <= 1,
    columns: 1,
    hunks: patch.hunks,
  };
}

/** What trackedDiff needs of a file's record. */
type ChangeRecord = Pick<RawChange, 'status' | 'oldPath' | 'oldMode' | 'newMode' | 'oldObject' | 'newObject'>;

/** The working tree against the index for one tracked file, as git status sees it; undefined: unchanged. */
async function unstagedRecord(git: GitRunner, repo: Repo, path: string, signal?: AbortSignal): Promise<ChangeRecord | undefined> {
  const output = await git.text('status', { cwd: repo.path, signal, args: ['--porcelain=v2', '-z', '--untracked-files=no'], paths: [path] });
  for (const entry of parseStatus(output).entries) {
    if (entry.kind === 'unmerged' && entry.path === path) {
      return { status: 'unmerged', oldMode: entry.modes.ours, newMode: entry.modes.worktree, oldObject: entry.objects.ours, newObject: ZERO_OBJECT };
    }
    if (entry.kind === 'tracked' && entry.path === path && entry.y !== '.') {
      const { status, oldPath, oldMode, newMode } = unstagedFile(entry, null);
      // The working tree's side has no object id: git hashes it only to compare.
      return { status, ...(oldPath !== undefined ? { oldPath } : {}), oldMode, newMode, oldObject: entry.objects.index, newObject: ZERO_OBJECT };
    }
  }
  return undefined;
}

/**
 * A conflicted file: the working tree's version (conflict markers and all) against ours and theirs,
 * as a combined diff. git has none when one side deleted the file; the hunks are empty then.
 */
async function conflictDiff(git: GitRunner, repo: Repo, request: ChangeDiffRequest): Promise<FileDiff> {
  const { path, ignoreWhitespace, signal } = request;
  const output = await needingContents(
    git,
    repo,
    git.text('diff', { cwd: repo.path, signal, args: ['-p', ...PLAIN_DIFF, ...(ignoreWhitespace ? ['-w'] : [])], paths: [path] }),
    'the file versions this conflict compares',
    `git diff -- ${path}`,
    signal,
  );
  const section = splitCombinedPatch(output, 2).find((s) => s.path === path);
  if (!section && !output.includes('* Unmerged path ')) {
    throw new HttpError(404, 'file_not_changed', `${path} isn't in conflict (any more).`);
  }
  return {
    path,
    status: 'unmerged',
    ...(section?.binary ? { binary: true as const } : {}),
    fullContext: false,
    columns: section ? 2 : 1,
    hunks: section?.hunks ?? [],
  };
}

/**
 * An untracked file's contents as an added file. Only a path git lists as untracked is read, so
 * nothing outside the work tree, ignored or tracked can be; a symlink's target is shown, not followed.
 */
async function untrackedDiff(git: GitRunner, repo: Repo, path: string, signal?: AbortSignal): Promise<FileDiff> {
  const listed = parseStatus(
    await git.text('status', { cwd: repo.path, signal, args: ['--porcelain=v2', '-z', '--untracked-files=all'], paths: [path] }),
  ).entries.find((entry) => entry.kind === 'untracked' && (entry.path === path || entry.path === `${path}/`));
  const notUntracked = () => new HttpError(404, 'file_not_changed', `${path} isn't an untracked file (any more).`);
  if (!listed) throw notUntracked();
  const added = { path, status: 'added' as const, fullContext: true, columns: 1 };
  if (listed.path.endsWith('/')) return { ...added, hunks: [] }; // another repository: no lines

  const full = inWorkTree(repo, path);
  let content: Buffer;
  try {
    // The folders on the way are real folders inside the work tree (git doesn't list files behind a symlink).
    const folder = await realpath(dirname(full));
    if (folder !== repo.path && !folder.startsWith(repo.path + sep)) throw notUntracked();
    const info = await lstat(full);
    if (info.isSymbolicLink()) {
      return { ...added, hunks: [addedHunk(Buffer.from(await readlink(full), 'utf8'))] };
    }
    if (!info.isFile()) throw notUntracked();
    if (info.size > MAX_UNTRACKED_BYTES) {
      throw new HttpError(413, 'file_too_large', `${path} is larger than ${MAX_UNTRACKED_BYTES / 1024 / 1024} MB, so it isn't shown.`);
    }
    content = await readFile(full);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') throw notUntracked();
    throw new HttpError(403, 'file_unreadable', `gittree can't read ${path}: ${(error as Error).message}`);
  }
  if (isBinary(content)) return { ...added, binary: true, hunks: [] };
  return { ...added, hunks: content.length === 0 ? [] : [addedHunk(content)] };
}

/** One hunk adding every line of `content` (not empty), as git shows a new file. */
function addedHunk(content: Buffer): DiffHunk {
  const text = content.toString('utf8');
  const lines = text.split('\n');
  const finalNewline = text.endsWith('\n');
  if (finalNewline) lines.pop();
  return {
    old: [{ start: 0, count: 0 }],
    new: { start: 1, count: lines.length },
    heading: '',
    lines: [...lines.map((line) => `+${line}`), ...(finalNewline ? [] : ['\\ No newline at end of file'])],
  };
}

/** `fn` over `items`, at most `limit` at once; results in the items' order. */
async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
