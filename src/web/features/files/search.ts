import type { CompareWith } from '../../../shared/api.ts';
import { isRepoPath } from '../../../shared/paths.ts';
import { validateParent } from '../../lib/search.ts';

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
  /** Ignore whitespace in the diff. */
  ws?: true;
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
  return clean;
}
