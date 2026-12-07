import { ChangeArea } from '../../../shared/api.ts';
import { isRepoPath } from '../../../shared/paths.ts';

/** PLAN §7: the Changes view's state lives in the URL too, so Back retraces the files opened. */
export interface ChangesSearch {
  /** The group of the file whose diff is open. */
  area?: ChangeArea;
  /** The file whose diff is open; the first one listed when absent or no longer changed. */
  file?: string;
  /** Ignore whitespace in the diff (`-w`). */
  ws?: true;
}

export function validateChangesSearch(search: Record<string, unknown>): ChangesSearch {
  const result: ChangesSearch = {};
  const area = ChangeArea.safeParse(search.area);
  if (area.success) result.area = area.data;
  if (typeof search.file === 'string' && search.file.length <= 4096 && isRepoPath(search.file)) result.file = search.file;
  if (search.ws === '1') result.ws = true;
  return result;
}

/** Leaves out what is unset, so URLs stay short. */
export function cleanChangesSearch(search: ChangesSearch): ChangesSearch {
  const clean: ChangesSearch = {};
  if (search.area) clean.area = search.area;
  if (search.file) clean.file = search.file;
  if (search.ws) clean.ws = true;
  return clean;
}
