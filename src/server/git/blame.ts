import { unquotePath } from './diff.ts';

/** A commit as `git blame --porcelain` describes it, the first time it names it. */
export interface BlameCommitInfo {
  authorName: string;
  authorEmail: string;
  /** Unix seconds. */
  authorTime: number;
  summary: string;
  /** A shallow clone's boundary (or, without --root, a root commit). */
  boundary: boolean;
}

/** One porcelain group: consecutive lines blamed on the same commit, from one place in its version of the file. */
export interface BlameGroup {
  sha: string;
  /** 1-based, in the blamed version. */
  line: number;
  count: number;
  /** 1-based, in the commit's version. */
  sourceLine: number;
  /** The file's name in that commit. */
  path: string;
  previous?: { sha: string; path: string };
  ignored?: true;
  unblamable?: true;
}

export interface ParsedBlame {
  /** The blamed version's lines, without line ends. */
  lines: string[];
  groups: BlameGroup[];
  commits: Map<string, BlameCommitInfo>;
}

/** "<hash> <source line> <final line>[ <lines in the group>]" starts every line's entry. */
const ENTRY = /^([0-9a-f]{40}|[0-9a-f]{64}) (\d+) (\d+)(?: (\d+))?$/;
const PREVIOUS = /^([0-9a-f]{40}|[0-9a-f]{64}) ([\s\S]+)$/;

interface Origin {
  path: string;
  previous?: { sha: string; path: string };
}

/**
 * Parses `git blame --porcelain` output. Every line of the file gets an entry line and its text
 * (after a tab); the first line of a group also says how many lines the group has, and is followed
 * by the commit's details the first time the commit appears, and by its file name (and the
 * `previous` commit and name) when git prints them: the first time, and whenever the commit's lines
 * come from more than one file. `ignored` and `unblamable` follow with
 * blame.markIgnoredLines / blame.markUnblamableLines (env.ts).
 */
export function parseBlamePorcelain(output: string): ParsedBlame {
  const rows = output.split('\n');
  // The output ends with a newline: the last element is empty.
  if (rows.at(-1) === '') rows.pop();
  const lines: string[] = [];
  const groups: BlameGroup[] = [];
  const commits = new Map<string, BlameCommitInfo>();
  const origins = new Map<string, Origin>();
  let group: BlameGroup | undefined;
  let i = 0;

  while (i < rows.length) {
    const entry = ENTRY.exec(rows[i]!);
    if (!entry) throw new Error(`unexpected git blame output: ${JSON.stringify(rows[i]!.slice(0, 100))}`);
    i++;
    const sha = entry[1]!;
    const sourceLine = Number(entry[2]);
    const line = Number(entry[3]);
    const starts = entry[4] !== undefined;

    let details: Partial<BlameCommitInfo> | undefined;
    let origin: Origin | undefined;
    let ignored = false;
    let unblamable = false;
    for (; i < rows.length && !rows[i]!.startsWith('\t'); i++) {
      const row = rows[i]!;
      const space = row.indexOf(' ');
      const key = space === -1 ? row : row.slice(0, space);
      const value = space === -1 ? '' : row.slice(space + 1);
      switch (key) {
        case 'author':
          (details ??= {}).authorName = value;
          break;
        case 'author-mail':
          (details ??= {}).authorEmail = value.replace(/^<([\s\S]*)>$/, '$1');
          break;
        case 'author-time':
          (details ??= {}).authorTime = Number(value);
          break;
        case 'summary':
          (details ??= {}).summary = value;
          break;
        case 'boundary':
          (details ??= {}).boundary = true;
          break;
        case 'previous': {
          const match = PREVIOUS.exec(value);
          if (!match) throw new Error(`unexpected previous line in git blame output: ${JSON.stringify(row)}`);
          (origin ??= { path: '' }).previous = { sha: match[1]!, path: unquotePath(match[2]!) };
          break;
        }
        case 'filename':
          (origin ??= { path: '' }).path = unquotePath(value);
          break;
        case 'ignored':
          ignored = true;
          break;
        case 'unblamable':
          unblamable = true;
          break;
        default: // committer, author-tz, …: not shown
      }
    }
    if (i >= rows.length) throw new Error('git blame output ends before a line’s text');
    lines.push(rows[i++]!.slice(1));
    if (lines.length !== line) throw new Error(`git blame output skips to line ${line} after line ${lines.length - 1}`);

    if (details) {
      commits.set(sha, {
        authorName: details.authorName ?? '',
        authorEmail: details.authorEmail ?? '',
        authorTime: details.authorTime ?? 0,
        summary: details.summary ?? '',
        boundary: details.boundary ?? false,
      });
    }
    if (origin) origins.set(sha, origin);

    if (starts) {
      const known = origins.get(sha);
      if (!commits.has(sha) || !known) throw new Error(`git blame output names ${sha} before describing it`);
      group = { sha, line, count: 1, sourceLine, path: known.path };
      if (known.previous) group.previous = known.previous;
      if (ignored) group.ignored = true;
      if (unblamable) group.unblamable = true;
      groups.push(group);
    } else {
      if (!group || group.sha !== sha) throw new Error(`git blame output continues a group of another commit at line ${line}`);
      group.count++;
    }
  }
  return { lines, groups, commits };
}
