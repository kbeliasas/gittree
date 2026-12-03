import { LINE_HISTORY_LIMIT, type DiffHunk, type LineHistoryCommit, type LineHistoryPayload } from '../../shared/api.ts';
import { needingContents } from '../commits/commit.ts';
import { HttpError } from '../errors.ts';
import { GitError } from '../git/errors.ts';
import { LINE_LOG_FORMAT, parseLineLog } from '../git/line-log.ts';
import type { GitRunner } from '../git/runner.ts';
import type { Repo } from '../repos/repo.ts';
import { BLAME_TIMEOUT_MS, readFileEntry, shellQuote } from './blame.ts';

/**
 * PLAN §8 line history (extra taken in M6): the commits up to `at` that changed lines `start`–`end`
 * of `path` as it is in `at`, newest first (`git log -L`, which follows the lines across renames).
 * Each comes with its change to those lines. Merges are listed where the lines differ from every
 * parent, as in the file's history; git shows no change for them.
 */
export async function readLineHistory(
  git: GitRunner,
  repo: Repo,
  request: { at: string; path: string; start: number; end: number; signal?: AbortSignal },
): Promise<LineHistoryPayload> {
  const { at, path, signal } = request;
  await readFileEntry(git, repo, at, path, signal);
  let output: string;
  try {
    output = await needingContents(
      git,
      repo,
      git.text('log', {
        cwd: repo.path,
        signal,
        timeoutMs: BLAME_TIMEOUT_MS,
        args: [LINE_LOG_FORMAT, '--no-ext-diff', '--no-textconv', '--no-color', `--max-count=${LINE_HISTORY_LIMIT + 1}`],
        lineRange: { start: request.start, end: request.end, path },
        revs: [at],
      }),
      'older versions of the file',
      `git log -L${request.start},${request.end}:${shellQuote(path)} ${at.slice(0, 12)}`,
      signal,
    );
  } catch (error) {
    // "file x has only 12 lines": the range starts after the end.
    const short = error instanceof GitError && error.code === 'GIT_FAILED' ? /has only (\d+) lines?/.exec(error.stderr) : null;
    if (short) throw new HttpError(400, 'bad_range', `${path} has only ${short[1]} lines in commit ${at.slice(0, 7)}.`);
    throw error;
  }

  const records = parseLineLog(output);
  const truncated = records.length > LINE_HISTORY_LIMIT;
  const commits: LineHistoryCommit[] = [];
  let name = path; // the file's name in the newer commit: where a merge (without a patch) finds it
  for (const record of records.slice(0, LINE_HISTORY_LIMIT)) {
    const patch = record.patch;
    const commit: LineHistoryCommit = {
      sha: record.sha,
      parents: record.parents,
      author: { name: record.authorName, email: record.authorEmail },
      authorTime: record.authorTime,
      subject: record.subject,
      path: patch?.path ?? name,
      range: patch ? rangeOf(patch.hunks) : null,
      additions: 0,
      deletions: 0,
      hunks: patch?.hunks ?? [],
    };
    if (patch) {
      if (patch.oldPath === null) commit.status = 'added';
      else if (patch.oldPath !== patch.path) {
        commit.status = 'renamed';
        commit.oldPath = patch.oldPath;
      } else commit.status = 'modified';
      for (const hunk of patch.hunks) {
        for (const line of hunk.lines) {
          if (line.startsWith('+')) commit.additions++;
          else if (line.startsWith('-')) commit.deletions++;
        }
      }
      name = patch.oldPath ?? patch.path;
    }
    commits.push(commit);
  }
  return { at, path, start: request.start, end: request.end, commits, ...(truncated ? { truncated: true as const } : {}) };
}

/** Where the hunks' lines are in the commit's version: from the first to the last line they hold. */
function rangeOf(hunks: readonly DiffHunk[]): LineHistoryCommit['range'] {
  const shown = hunks.filter((hunk) => hunk.new.count > 0);
  if (shown.length === 0) return null;
  const start = Math.min(...shown.map((hunk) => hunk.new.start));
  const end = Math.max(...shown.map((hunk) => hunk.new.start + hunk.new.count - 1));
  return { start, end };
}
