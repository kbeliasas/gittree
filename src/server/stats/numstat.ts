import type { GitRunner } from '../git/runner.ts';
import type { Repo } from '../repos/repo.ts';

/** A file one commit changed, compared with its first parent. */
export interface FileChange {
  /** The name in the commit; for a rename, the new one. */
  path: string;
  /** A rename's old name. */
  oldPath?: string;
  /** Lines added and removed; null for binary files, and when only names were read. */
  additions: number | null;
  deletions: number | null;
}

/**
 * PLAN §6 "Stats input": what each commit changed, for commits whose ids arrive on stdin. diff-tree
 * prints `\x01<id>` and then NUL-terminated numstat records (a rename's has an empty path, then the
 * old and the new name); a commit that changes nothing prints nothing. Renames are detected (-M), so
 * a moved file counts the lines it changed, not all of them twice.
 */
const NUMSTAT = ['--stdin', '-r', '-z', '--root', '-M', '--numstat', '--no-ext-diff', '--no-textconv', '--format=%x01%H'];
/**
 * Without the file contents (a partial clone): the names only. Rename detection would need the
 * contents too, so a rename is a deletion and an addition here.
 */
const NAMES = ['--stdin', '-r', '-z', '--root', '--no-renames', '--name-only', '--no-ext-diff', '--no-textconv', '--format=%x01%H'];

/** Commits are counted in batches: a long first run can report progress, and stop when nobody waits. */
const BATCH_TIMEOUT_MS = 120_000;

export async function readChanges(
  git: GitRunner,
  repo: Repo,
  commits: readonly string[],
  options: { contents: boolean; signal?: AbortSignal },
): Promise<Map<string, FileChange[]>> {
  const changes = new Map<string, FileChange[]>();
  if (commits.length === 0) return changes;
  const output = await git.text('diff-tree', {
    cwd: repo.path,
    signal: options.signal,
    input: `${commits.join('\n')}\n`,
    timeoutMs: BATCH_TIMEOUT_MS,
    args: options.contents ? NUMSTAT : NAMES,
  });
  const parsed = options.contents ? parseNumstat(output) : parseNames(output);
  // What printed nothing changed nothing.
  for (const sha of commits) changes.set(sha, parsed.get(sha) ?? []);
  return changes;
}

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const COUNTS = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/;

/** `diff-tree -z --numstat --format=%x01%H` output, by commit. */
export function parseNumstat(output: string): Map<string, FileChange[]> {
  return parse(output, (tokens, next) => {
    const counts = COUNTS.exec(tokens);
    if (!counts) throw new Error(`unexpected git diff-tree output: ${JSON.stringify(tokens.slice(0, 80))}`);
    const change: FileChange = {
      path: counts[3]!,
      additions: counts[1] === '-' ? null : Number.parseInt(counts[1]!, 10),
      deletions: counts[2] === '-' ? null : Number.parseInt(counts[2]!, 10),
    };
    if (change.path === '') {
      change.oldPath = next('a rename’s old name');
      change.path = next('a rename’s new name');
    }
    return change;
  });
}

/** `diff-tree -z --name-only --format=%x01%H` output, by commit: names without counts. */
export function parseNames(output: string): Map<string, FileChange[]> {
  return parse(output, (path) => ({ path, additions: null, deletions: null }));
}

/**
 * Splits diff-tree output into commits. A rename's names are read by position, and only the newline
 * right after a header is dropped, so file names may hold tabs, newlines and other odd characters.
 */
function parse(output: string, record: (token: string, next: (what: string) => string) => FileChange): Map<string, FileChange[]> {
  const tokens = output.split('\0');
  // Every field ends with a NUL: what follows the last one is no field.
  const end = tokens.at(-1) === '' ? tokens.length - 1 : tokens.length;
  const commits = new Map<string, FileChange[]>();
  let current: FileChange[] | null = null;
  let afterHeader = false;
  let i = 0;
  const next = (what: string): string => {
    if (i >= end) throw new Error(`git diff-tree output ends before ${what}`);
    return tokens[i++]!;
  };
  while (i < end) {
    let token = tokens[i++]!;
    // A newline separates a header from its first record.
    if (afterHeader && token.startsWith('\n')) token = token.slice(1);
    afterHeader = false;
    if (token.startsWith('\x01') && SHA.test(token.slice(1))) {
      current = [];
      commits.set(token.slice(1), current);
      afterHeader = true;
      continue;
    }
    if (!current) throw new Error(`unexpected git diff-tree output before the first commit: ${JSON.stringify(token.slice(0, 80))}`);
    current.push(record(token, next));
  }
  return commits;
}
