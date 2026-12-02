import type { FileStatus } from '../../shared/api.ts';
import { statusFromLetter } from './diff.ts';

/**
 * `git log -z --raw --numstat` format for a path's history: \x01 starts a commit's header (six
 * NUL-terminated fields), then come its diff records. Paths are read by position, never searched
 * for, so a file name holding \x01, a colon or a tab can't be taken for a record.
 */
export const FILE_LOG_FORMAT = '--format=%x01%H%x00%P%x00%aN%x00%aE%x00%at%x00%s%x00';

export interface FileLogChange {
  status: FileStatus;
  /** The path in this commit; for renames and copies, the new one. */
  path: string;
  oldPath?: string;
  similarity?: number;
}

export interface LineCounts {
  /** null: binary. */
  additions: number | null;
  deletions: number | null;
}

export interface FileLogRecord {
  sha: string;
  parents: string[];
  /** After .mailmap. */
  authorName: string;
  authorEmail: string;
  /** Unix seconds. */
  authorTime: number;
  subject: string;
  /** Raw records; a merge's (`-c`) are combined records, which only list files that differ from every parent. */
  changes: FileLogChange[];
  /** numstat counts by path (the new path for renames); a merge's are against its first parent. */
  counts: Map<string, LineCounts>;
}

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const NUMSTAT = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/;

/**
 * Parses `git log -z -c --raw [--numstat] FILE_LOG_FORMAT`. Ordinary commits print raw records
 * (`:<modes> <objects> <status>` then one path, two for renames and copies) and then numstat
 * records; merges print their numstat records first, then combined records (`::…`, one path).
 * Without `--numstat`, `counts` stays empty.
 */
export function parseFileLog(output: string): FileLogRecord[] {
  const tokens = output.split('\0');
  const records: FileLogRecord[] = [];
  let current: FileLogRecord | undefined;
  let i = 0;
  const next = (what: string): string => {
    const token = tokens[i++];
    if (token === undefined) throw new Error(`git log output ends before ${what}`);
    return token;
  };

  while (i < tokens.length) {
    // Separators between a header and its records, and between records, are NULs and newlines.
    const token = trimNewlines(tokens[i++]!);
    if (token === '') continue;

    if (token.startsWith('\x01')) {
      const sha = token.slice(1);
      const parents = next('the parents');
      const authorName = next('the author');
      const authorEmail = next('the author’s email');
      const authorTime = next('the author date');
      const subject = next('the subject');
      const parentList = parents === '' ? [] : parents.split(' ');
      if (!SHA.test(sha) || !parentList.every((p) => SHA.test(p))) {
        throw new Error(`unexpected git log output near commit ${JSON.stringify(sha.slice(0, 64))}`);
      }
      const seconds = Number.parseInt(authorTime, 10);
      current = {
        sha,
        parents: parentList,
        authorName,
        authorEmail,
        authorTime: Number.isSafeInteger(seconds) ? seconds : 0,
        subject,
        changes: [],
        counts: new Map(),
      };
      records.push(current);
      continue;
    }

    if (!current) throw new Error(`unexpected git log output before the first commit: ${JSON.stringify(token.slice(0, 80))}`);

    if (token.startsWith('::')) {
      const statuses = token.split(' ').at(-1) ?? '';
      current.changes.push({ status: combinedStatus(statuses), path: next('a path') });
    } else if (token.startsWith(':')) {
      const fields = token.slice(1).split(' ');
      const code = fields[4];
      if (fields.length !== 5 || !code) throw new Error(`unexpected raw diff record: ${JSON.stringify(token)}`);
      const letter = code[0]!;
      const twoPaths = letter === 'R' || letter === 'C';
      const oldPath = twoPaths ? next('a path') : undefined;
      const change: FileLogChange = { status: statusFromLetter(letter), path: next('a path') };
      if (oldPath !== undefined) change.oldPath = oldPath;
      if (twoPaths && code.length > 1) change.similarity = Number.parseInt(code.slice(1), 10);
      current.changes.push(change);
    } else {
      const match = NUMSTAT.exec(token);
      if (!match) throw new Error(`unexpected git log output: ${JSON.stringify(token.slice(0, 80))}`);
      let path = match[3]!;
      if (path === '') {
        next('a path'); // the old path of a rename or copy
        path = next('a path');
      }
      current.counts.set(path, {
        additions: match[1] === '-' ? null : Number.parseInt(match[1]!, 10),
        deletions: match[2] === '-' ? null : Number.parseInt(match[2]!, 10),
      });
    }
  }
  return records;
}

/** A combined record's status letters, one per parent: the same letter for every parent, else modified. */
function combinedStatus(letters: string): FileStatus {
  const first = letters[0];
  return first !== undefined && [...letters].every((letter) => letter === first) ? statusFromLetter(first) : 'modified';
}

function trimNewlines(token: string): string {
  let start = 0;
  while (token.charCodeAt(start) === 0x0a) start++;
  return start === 0 ? token : token.slice(start);
}
