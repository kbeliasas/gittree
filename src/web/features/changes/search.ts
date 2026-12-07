import { ChangeArea } from '../../../shared/api.ts';
import { isRepoPath } from '../../../shared/paths.ts';
import { STASH_PARTS, type StashPart, type Where } from './selection.ts';

/** PLAN §7: the Changes view's state lives in the URL too, so Back retraces the files opened. */
export interface ChangesSearch {
  /** Where the file whose diff is open is: a working-tree group, or a part of the open stash. */
  area?: Where;
  /** The file whose diff is open; the first one listed when absent or no longer changed. */
  file?: string;
  /** The open stash: its commit's full hash. */
  stash?: string;
  /** Ignore whitespace in the diff (`-w`). */
  ws?: true;
}

const FULL_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export function validateChangesSearch(search: Record<string, unknown>): ChangesSearch {
  const result: ChangesSearch = {};
  const area = ChangeArea.safeParse(search.area);
  if (area.success) result.area = area.data;
  else if (STASH_PARTS.includes(search.area as StashPart)) result.area = search.area as StashPart;
  if (typeof search.file === 'string' && search.file.length <= 4096 && isRepoPath(search.file)) result.file = search.file;
  if (typeof search.stash === 'string' && FULL_HASH.test(search.stash)) result.stash = search.stash;
  if (search.ws === '1') result.ws = true;
  return result;
}

/** Leaves out what is unset, so URLs stay short. */
export function cleanChangesSearch(search: ChangesSearch): ChangesSearch {
  const clean: ChangesSearch = {};
  if (search.area) clean.area = search.area;
  if (search.file) clean.file = search.file;
  if (search.stash) clean.stash = search.stash;
  if (search.ws) clean.ws = true;
  return clean;
}
