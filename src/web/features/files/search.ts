import { MAX_TRACED_LINES, type CompareWith } from '../../../shared/api.ts';
import { isRepoPath } from '../../../shared/paths.ts';
import { validateParent } from '../../lib/search.ts';
import { formatLines, parseLines } from './lines.ts';

/** PLAN §7: the Files view's state lives in the URL too, so its links are bookmarkable and Back retraces them. */
export interface FilesSearch {
  /** The file or folder whose history is shown; the view asks for one when absent. */
  path?: string;
  /** Full hash of the revision the history goes up to; HEAD when absent. */
  at?: string;
  /** The selected commit of the history (full or abbreviated hash); the newest when absent. */
  sel?: string;
  /** What a merge is compared with: a parent number (≥ 2) or `cc`; the first parent when absent. */
  parent?: Exclude<CompareWith, 1>;
  /** A folder's history: the file whose diff is open; the commit's first file in the folder when absent. */
  file?: string;
  /** Ignore whitespace in the diff, and in blame (`-w`). */
  ws?: true;
  /** The right side: the commit's change or blame at it. A file shows blame, a line history the change, when absent; a folder only has changes. */
  view?: 'diff' | 'blame';
  /** Blame follows moved and copied lines (`-M -C`). */
  moves?: true;
  /** `0`: blame doesn't skip the commits `.git-blame-ignore-revs` lists (it does when absent, the user's pick). */
  skip?: '0';
  /** Lines picked in the selected commit's version, "12" or "10-20": marked, linked on the hosting service, ready for line history. */
  lines?: string;
  /** Line history: lines of the file as of `at` (HEAD when absent), "10-20"; the list shows the commits that changed them. */
  L?: string;
}

const FULL_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const HASH = /^[0-9a-f]{4,64}$/;

export function validateFilesSearch(search: Record<string, unknown>): FilesSearch {
  const result: FilesSearch = {};
  if (typeof search.path === 'string' && search.path.length <= 4096 && isRepoPath(search.path)) result.path = search.path;
  if (typeof search.at === 'string' && FULL_HASH.test(search.at)) result.at = search.at;
  if (typeof search.sel === 'string' && HASH.test(search.sel)) result.sel = search.sel;
  const parent = validateParent(search.parent);
  if (parent !== undefined) result.parent = parent;
  if (typeof search.file === 'string' && search.file.length <= 4096 && isRepoPath(search.file)) result.file = search.file;
  if (search.ws === '1') result.ws = true;
  if (search.view === 'diff' || search.view === 'blame') result.view = search.view;
  if (search.moves === '1') result.moves = true;
  if (search.skip === '0') result.skip = '0';
  const lines = parseLines(search.lines);
  if (lines) result.lines = formatLines(lines);
  const traced = parseLines(search.L);
  if (traced && traced.end - traced.start < MAX_TRACED_LINES) result.L = formatLines(traced);
  return result;
}

/** Leaves out what is unset, so URLs stay short. */
export function cleanFilesSearch(search: FilesSearch): FilesSearch {
  const clean: FilesSearch = {};
  if (search.path) clean.path = search.path;
  if (search.at) clean.at = search.at;
  if (search.sel) clean.sel = search.sel;
  if (search.parent !== undefined) clean.parent = search.parent;
  if (search.file) clean.file = search.file;
  if (search.ws) clean.ws = true;
  if (search.view) clean.view = search.view;
  if (search.moves) clean.moves = true;
  if (search.skip) clean.skip = '0';
  if (search.lines) clean.lines = search.lines;
  if (search.L) clean.L = search.L;
  return clean;
}
