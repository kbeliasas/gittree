import { FILE_HISTORY_LIMIT, type FileHistoryCommit, type FileHistoryPayload, type PathKind } from '../../shared/api.ts';
import { HttpError } from '../errors.ts';
import { GitError } from '../git/errors.ts';
import { FILE_LOG_FORMAT, parseFileLog, type FileLogRecord } from '../git/file-log.ts';
import { isMissingObjectError } from '../git/partial.ts';
import type { GitRunner } from '../git/runner.ts';
import type { Repo } from '../repos/repo.ts';

/** Diff options that keep output independent of the user's diff drivers and colors. */
const PLAIN_DIFF = ['--no-ext-diff', '--no-textconv', '--no-color'];

/**
 * What `path` is at commit `at` (`ls-tree`, one entry): a file, symlink, submodule or folder, or
 * missing. 404 when `at` isn't a commit of this repository.
 */
export async function readPathKind(git: GitRunner, repo: Repo, at: string, path: string, signal?: AbortSignal): Promise<PathKind> {
  let output: string;
  try {
    // `^{commit}`: a tree or blob id fails here instead of listing something.
    output = await git.text('ls-tree', { cwd: repo.path, signal, args: ['-z', '--full-tree'], revs: [`${at}^{commit}`], paths: [path] });
  } catch (error) {
    if (error instanceof GitError && error.code === 'GIT_FAILED') {
      throw new HttpError(404, 'commit_not_found', `No commit ${at} in this repository.`);
    }
    throw error;
  }
  // "<mode> <type> <object>\t<path>"
  for (const entry of output.split('\0')) {
    const tab = entry.indexOf('\t');
    if (tab === -1 || entry.slice(tab + 1) !== path) continue;
    const [mode, type] = entry.slice(0, tab).split(' ');
    if (type === 'tree') return 'folder';
    if (type === 'commit') return 'submodule';
    return mode === '120000' ? 'symlink' : 'file';
  }
  return 'missing';
}

/**
 * PLAN §6 "File history": the commits up to `at` that changed `path`, newest first. A file's
 * history follows renames (`--follow`); a folder's lists every commit that changed something
 * inside it. Merges count as with the `path:` search: only when the path differs from every
 * parent (`-c`). A partial clone without the contents gets the commits that changed the path
 * itself, without line counts or renames (git isn't let to download what it lacks).
 */
export async function readFileHistory(
  git: GitRunner,
  repo: Repo,
  at: string,
  path: string,
  signal?: AbortSignal,
): Promise<FileHistoryPayload> {
  const kind = await readPathKind(git, repo, at, path, signal);
  const log = (options: { contents: boolean }) =>
    git.text('log', {
      cwd: repo.path,
      signal,
      args: [
        '-z',
        '-c',
        '--raw',
        '--no-abbrev',
        // --follow works for one file; for a folder it would only slow the walk down.
        ...(options.contents ? ['-M', '--numstat', ...(kind === 'folder' ? [] : ['--follow'])] : ['--no-renames']),
        ...PLAIN_DIFF,
        `--max-count=${FILE_HISTORY_LIMIT + 1}`,
        FILE_LOG_FORMAT,
      ],
      revs: [at],
      paths: [path],
    });

  let output: string;
  let contents = true;
  try {
    output = await log({ contents: true });
  } catch (error) {
    if (!(await isMissingObjectError(git, repo.path, error, signal))) throw error;
    output = await log({ contents: false });
    contents = false;
  }

  const records = parseFileLog(output);
  // A path that isn't there any more may have been a folder: then its commits changed files inside it.
  const inside = `${path}/`;
  const folder =
    kind === 'folder' ||
    (kind === 'missing' && records.some((record) => record.changes.some((c) => c.path.startsWith(inside) || c.oldPath?.startsWith(inside))));
  const commits: FileHistoryCommit[] = [];
  for (const record of records.slice(0, FILE_HISTORY_LIMIT)) {
    const entry = folder ? folderCommit(record, path, contents) : fileCommit(record, contents);
    if (entry) commits.push(entry);
  }
  return {
    at,
    path,
    kind,
    commits,
    followed: !folder && contents,
    ...(contents ? {} : { contentsMissing: true as const }),
    ...(records.length > FILE_HISTORY_LIMIT ? { truncated: true as const } : {}),
  };
}

type CommitBase = Pick<FileHistoryCommit, 'sha' | 'parents' | 'author' | 'authorTime' | 'subject'>;

function base(record: FileLogRecord): CommitBase {
  return {
    sha: record.sha,
    parents: record.parents,
    author: { name: record.authorName, email: record.authorEmail },
    authorTime: record.authorTime,
    subject: record.subject,
  };
}

/** A file's change in one commit: `--follow` limits the records to the file (under its name then). */
function fileCommit(record: FileLogRecord, contents: boolean): FileHistoryCommit | null {
  const change = record.changes[0];
  if (!change) return null;
  // No numstat record: nothing to count (a mode change). null counts: binary.
  const counts = record.counts.get(change.path) ?? { additions: 0, deletions: 0 };
  const binary = contents && counts.additions === null;
  return {
    ...base(record),
    path: change.path,
    status: change.status,
    ...(change.oldPath !== undefined ? { oldPath: change.oldPath } : {}),
    ...(change.similarity !== undefined ? { similarity: change.similarity } : {}),
    additions: contents ? counts.additions : null,
    deletions: contents ? counts.deletions : null,
    ...(binary ? { binary: true as const } : {}),
  };
}

/** How many files inside the folder one commit changed, and their line counts (binary files count no lines). */
function folderCommit(record: FileLogRecord, path: string, contents: boolean): FileHistoryCommit | null {
  const paths = new Set(record.changes.map((change) => change.path));
  if (paths.size === 0) return null; // a merge whose files each match one parent
  let additions = 0;
  let deletions = 0;
  for (const changed of paths) {
    const counts = record.counts.get(changed);
    additions += counts?.additions ?? 0;
    deletions += counts?.deletions ?? 0;
  }
  return {
    ...base(record),
    path,
    files: paths.size,
    additions: contents ? additions : null,
    deletions: contents ? deletions : null,
  };
}
