import { MAX_BLAME_BYTES, type BlameChunk, type BlameCommit, type BlamePayload } from '../../shared/api.ts';
import { needingContents, objectsMissing } from '../commits/commit.ts';
import { HttpError } from '../errors.ts';
import { parseBlamePorcelain } from '../git/blame.ts';
import { GitError } from '../git/errors.ts';
import { isMissingObjectError, isPartialClone } from '../git/partial.ts';
import type { GitRunner } from '../git/runner.ts';
import { LruCache } from '../lru.ts';
import type { Repo } from '../repos/repo.ts';

/** The file whose commits blame skips (the convention GitHub and others follow), at the repository's root. */
export const IGNORE_REVS_FILE = '.git-blame-ignore-revs';
/** Each skipped commit is a command-line argument; real files list a handful. */
const MAX_IGNORED_REVS = 2_000;
/** git's test for binary contents: a NUL byte among the first 8000. */
const BINARY_PROBE_BYTES = 8_000;
/** Following moved and copied lines through a long history takes a while. */
export const BLAME_TIMEOUT_MS = 60_000;

/** A path's entry in a commit's tree (`git ls-tree -l`). */
export interface TreeEntry {
  mode: string;
  /** blob, tree or commit (a submodule). */
  type: string;
  object: string;
  /** Bytes; null for folders and submodules. */
  size: number | null;
}

/** `path` in commit `at`, or null when it isn't there. 404 when `at` isn't a commit of this repository. */
export async function readTreeEntry(git: GitRunner, repo: Repo, at: string, path: string, signal?: AbortSignal): Promise<TreeEntry | null> {
  let output: string;
  try {
    // `^{commit}`: a tree or blob id fails here instead of listing something.
    output = await git.text('ls-tree', { cwd: repo.path, signal, args: ['-z', '-l', '--full-tree'], revs: [`${at}^{commit}`], paths: [path] });
  } catch (error) {
    if (error instanceof GitError && error.code === 'GIT_FAILED') {
      throw new HttpError(404, 'commit_not_found', `No commit ${at} in this repository.`);
    }
    throw error;
  }
  // "<mode> <type> <object> <size, padded>\t<path>"; the size is "-" for folders and submodules.
  for (const record of output.split('\0')) {
    const tab = record.indexOf('\t');
    if (tab === -1 || record.slice(tab + 1) !== path) continue;
    const [mode = '', type = '', object = '', size = '-'] = record.slice(0, tab).split(/ +/);
    return { mode, type, object, size: size === '-' ? null : Number(size) };
  }
  return null;
}

/** A file, as blame and line history need it: 404 when it isn't in `at`, 400 for folders and submodules. */
export async function readFileEntry(git: GitRunner, repo: Repo, at: string, path: string, signal?: AbortSignal): Promise<TreeEntry> {
  const entry = await readTreeEntry(git, repo, at, path, signal);
  if (!entry) throw new HttpError(404, 'path_not_found', `There’s no ${path} in commit ${at.slice(0, 7)}.`);
  if (entry.type !== 'blob') {
    throw new HttpError(400, 'not_a_file', `${path} is a ${entry.type === 'tree' ? 'folder' : 'submodule'} in commit ${at.slice(0, 7)}; only files have lines.`);
  }
  return entry;
}

export interface BlameOptions {
  ignoreWhitespace: boolean;
  /** Follow lines moved within the file or copied from files the same commit changed (`-M -C`). */
  moves: boolean;
  /** Skip the commits IGNORE_REVS_FILE lists. */
  skip: boolean;
  signal?: AbortSignal;
  /** Default MAX_BLAME_BYTES. */
  maxBytes?: number;
}

/**
 * PLAN §6 "Blame": who last changed each line of `path` as of commit `at`. Root commits own their
 * lines (`--root`); the commits that IGNORE_REVS_FILE lists at `at` are skipped unless
 * `skip` is off (the user's own `blame.ignoreRevsFile` never applies: the file at the blamed commit
 * does). A partial clone without the file's versions answers 409, as diffs do.
 */
export async function readBlame(git: GitRunner, repo: Repo, at: string, path: string, options: BlameOptions): Promise<BlamePayload> {
  const { signal } = options;
  const maxBytes = options.maxBytes ?? MAX_BLAME_BYTES;
  const entry = await readFileEntry(git, repo, at, path, signal);
  if (entry.size !== null && entry.size > maxBytes) {
    throw new HttpError(413, 'file_too_large', `${path} has ${megabytes(entry.size)}; gittree blames files up to ${megabytes(maxBytes)}.`);
  }
  const download = `git blame ${at.slice(0, 12)} -- ${shellQuote(path)}`;
  const [contents, ignoreRevs, since] = await Promise.all([
    readBlob(git, repo, entry.object, maxBytes, signal),
    readIgnoreRevs(git, repo, at, signal),
    readSince(git, repo, at, signal),
  ]);
  if (contents === null) {
    if (await isPartialClone(git, repo.path, signal)) throw objectsMissing('the file’s contents', download);
    throw new Error(`object ${entry.object} (${path}) is missing: the repository is damaged`);
  }
  const base = { at, path, since, ...(ignoreRevs ? { ignoreRevs: { listed: ignoreRevs.listed, found: ignoreRevs.found.length } } : {}) };
  if (contents.subarray(0, BINARY_PROBE_BYTES).includes(0)) return { ...base, lines: [], chunks: [], commits: {}, binary: true };

  const skipped = options.skip && ignoreRevs ? ignoreRevs.found : [];
  let output: string;
  try {
    output = await needingContents(
      git,
      repo,
      git.text('blame', {
        cwd: repo.path,
        signal,
        timeoutMs: BLAME_TIMEOUT_MS,
        args: [
          '--porcelain',
          '--root',
          ...(options.ignoreWhitespace ? ['-w'] : []),
          ...(options.moves ? ['-M', '-C'] : []),
          // Drops the files blame.ignoreRevsFile names (relative to the work tree, not this commit).
          '--ignore-revs-file=',
          ...skipped.map((sha) => `--ignore-rev=${sha}`),
        ],
        revs: [at],
        paths: [path],
      }),
      'older versions of the file',
      download,
      signal,
    );
  } catch (error) {
    throw configuredIgnoreFileError(error) ?? error;
  }

  const parsed = parseBlamePorcelain(output);
  const commits: Record<string, BlameCommit> = {};
  for (const [sha, info] of parsed.commits) {
    commits[sha] = {
      author: { name: info.authorName, email: info.authorEmail },
      authorTime: info.authorTime,
      summary: info.summary,
      ...(info.boundary ? { boundary: true as const } : {}),
    };
  }
  const chunks: BlameChunk[] = parsed.groups.map((group) => ({ ...group }));
  return { ...base, lines: parsed.lines, chunks, commits };
}

/**
 * git opens the files the user's `blame.ignoreRevsFile` names before the empty `--ignore-revs-file=`
 * drops them, and fails where one is missing. That isn't gittree's to fix, but it can say what to do.
 */
function configuredIgnoreFileError(error: unknown): HttpError | null {
  if (!(error instanceof GitError) || error.code !== 'GIT_FAILED') return null;
  const file = /^fatal: could not open object name list: (.*)$/m.exec(error.stderr)?.[1];
  if (file === undefined) return null;
  return new HttpError(
    409,
    'ignore_revs_file_missing',
    `git blame fails in this repository: your git config’s blame.ignoreRevsFile names ${file}, which isn’t there. ` +
      `Remove the setting (git config --global --unset blame.ignoreRevsFile) or set it per repository instead.`,
  );
}

/** A blob's contents, or null when the repository doesn't store it (`cat-file --batch` says "missing"). */
async function readBlob(git: GitRunner, repo: Repo, object: string, maxBytes: number, signal?: AbortSignal): Promise<Buffer | null> {
  const { stdout } = await git.run('cat-file', { cwd: repo.path, signal, args: ['--batch'], input: `${object}\n`, maxOutputBytes: maxBytes + 256 });
  const newline = stdout.indexOf(10);
  const header = /^[0-9a-f]+ blob (\d+)$/.exec(stdout.subarray(0, newline).toString('utf8'));
  return header ? stdout.subarray(newline + 1, newline + 1 + Number(header[1])) : null;
}

interface IgnoreRevs {
  /** Commit hashes the file lists. */
  listed: number;
  /** Those that are commits in this repository, as full hashes. */
  found: string[];
}

/** IGNORE_REVS_FILE as of `at`, when it has one; hashes that aren't commits here are left out, as git does. */
async function readIgnoreRevs(git: GitRunner, repo: Repo, at: string, signal?: AbortSignal): Promise<IgnoreRevs | null> {
  let file: Buffer;
  try {
    // `<commit>:<path>` on stdin: "<object> blob <size>" and the contents, or "<name> missing".
    file = (await git.run('cat-file', { cwd: repo.path, signal, args: ['--batch'], input: `${at}:${IGNORE_REVS_FILE}\n` })).stdout;
  } catch (error) {
    if (await isMissingObjectError(git, repo.path, error, signal)) return null;
    throw error;
  }
  const newline = file.indexOf(10);
  const header = /^[0-9a-f]+ blob (\d+)$/.exec(file.subarray(0, newline).toString('utf8'));
  if (!header) return null;
  const hashes = parseIgnoreRevs(file.subarray(newline + 1, newline + 1 + Number(header[1])).toString('utf8'));
  if (hashes.length === 0) return { listed: 0, found: [] };
  const check = await git.text('cat-file', {
    cwd: repo.path,
    signal,
    args: ['--batch-check=%(objectname) %(objecttype)'],
    // Tags count as the commits they point at, as with git's own ignore list.
    input: hashes.map((hash) => `${hash}^{commit}\n`).join(''),
  });
  const found = new Set<string>();
  for (const line of check.split('\n')) {
    const match = /^([0-9a-f]{40}|[0-9a-f]{64}) commit$/.exec(line);
    if (match) found.add(match[1]!);
  }
  return { listed: hashes.length, found: [...found] };
}

/**
 * The hashes in an ignore-revs file: one per line, `#` starts a comment. Unlike git, which stops at
 * a line it can't read, other lines are passed over.
 */
export function parseIgnoreRevs(text: string): string[] {
  const hashes = new Set<string>();
  for (const raw of text.split('\n')) {
    const hash = raw.replace(/#.*$/, '').trim().toLowerCase();
    if (/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(hash)) hashes.add(hash);
    if (hashes.size === MAX_IGNORED_REVS) break;
  }
  return [...hashes];
}

/** The repository's first commits by repository and commit: a walk of the whole history each. */
const firstCommits = new LruCache<string, number>(64);

/** Unix seconds of the oldest root commit `at` reaches (several with unrelated histories merged). */
async function readSince(git: GitRunner, repo: Repo, at: string, signal?: AbortSignal): Promise<number> {
  const key = `${repo.path}\0${at}`;
  const cached = firstCommits.get(key);
  if (cached !== undefined) return cached;
  const output = await git.text('log', { cwd: repo.path, signal, args: ['--max-parents=0', '--format=%at'], revs: [at] });
  const times = output.split('\n').filter((line) => line !== '').map(Number);
  const since = times.length > 0 ? Math.min(...times) : 0;
  firstCommits.set(key, since);
  return since;
}

function megabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
}

/** The path as a shell argument, for messages that suggest a command. */
export function shellQuote(path: string): string {
  return /^[\w./@%+=:,-]+$/.test(path) ? path : `'${path.replaceAll("'", String.raw`'\''`)}'`;
}
