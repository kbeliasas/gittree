import type { DiffHunk } from '../../shared/api.ts';
import { parsePatch, unquotePath } from './diff.ts';

/** Commit fields for `git log -L`: a 0x01 marks each commit, NULs end its fields; git's patch follows. */
export const LINE_LOG_FORMAT = '--format=%x01%H%x00%P%x00%aN%x00%aE%x00%at%x00%s%x00';

export interface LineLogRecord {
  sha: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  /** Unix seconds. */
  authorTime: number;
  subject: string;
  /**
   * The commit's change to the traced lines, or null where git prints none (merges). Paths are
   * the file's names before and after; `oldPath` is null where the commit added the file.
   */
  patch: { oldPath: string | null; path: string; hunks: DiffHunk[] } | null;
}

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * Parses `git log -L<start>,<end>:<path> LINE_LOG_FORMAT` output. Patch lines all start with a
 * marker (' ', '+', '-', '\'), and git quotes control characters in the paths of its headers, so a
 * 0x01 right after a newline can only start the next commit.
 */
export function parseLineLog(output: string): LineLogRecord[] {
  if (output.trim() === '') return [];
  if (!output.startsWith('\x01')) throw new Error(`unexpected git log -L output: ${JSON.stringify(output.slice(0, 80))}`);
  return output
    .slice(1)
    .split('\n\x01')
    .map((record) => {
      const fields = record.split('\0', 6);
      const rest = record.slice(fields.join('\0').length + 1);
      const [sha, parents, authorName, authorEmail, authorTime, subject] = fields;
      if (fields.length !== 6 || !SHA.test(sha!)) throw new Error(`unexpected git log -L record: ${JSON.stringify(record.slice(0, 80))}`);
      return {
        sha: sha!,
        parents: parents === '' ? [] : parents!.split(' '),
        authorName: authorName!,
        authorEmail: authorEmail!,
        authorTime: Number(authorTime),
        subject: subject!,
        patch: parseFilePatch(rest),
      };
    });
}

/** One file's patch from `git log -L` (headers, then hunks), or null where there is none. */
function parseFilePatch(text: string): LineLogRecord['patch'] {
  const start = text.search(/^diff --git /m);
  if (start === -1) return null;
  const body = text.slice(start);
  const oldName = /^--- (.*)$/m.exec(body)?.[1];
  const newName = /^\+\+\+ (.*)$/m.exec(body)?.[1];
  if (oldName === undefined || newName === undefined) throw new Error(`git log -L patch without file names: ${JSON.stringify(body.slice(0, 120))}`);
  const path = stripPrefix(newName, 'b/');
  if (path === null) throw new Error(`git log -L patch without a new file name: ${JSON.stringify(newName)}`);
  // The hunks come after the +++ line; a header-looking line before it can't be mistaken for one.
  const hunksFrom = body.indexOf('\n', body.indexOf(`+++ ${newName}`)) + 1;
  const { hunks } = parsePatch(body.slice(hunksFrom));
  return { oldPath: stripPrefix(oldName, 'a/'), path, hunks };
}

/**
 * "a/src/x.ts" or "\"a/tab\\there\"" → the path; /dev/null → null. git ends a name that has a space
 * with a tab (a tab in a name itself is always quoted).
 */
function stripPrefix(name: string, prefix: 'a/' | 'b/'): string | null {
  if (name === '/dev/null') return null;
  const unquoted = unquotePath(name.replace(/\t$/, ''));
  if (!unquoted.startsWith(prefix)) throw new Error(`unexpected file name in git log -L patch: ${JSON.stringify(name)}`);
  return unquoted.slice(prefix.length);
}
