import { FLAGS, SORT_KEYS, type Flag, type SortKey } from './status.ts';

/** PLAN §7: the URL holds the Branches view's state too: selection, filters and order. */
export interface BranchesSearch {
  /** The selected row's key (a branch name). */
  sel?: string;
  /** Rows with a local branch, or with a remote one; all when absent. */
  show?: 'local' | 'remote';
  /** Status filters, space-separated (`stale merged maybe gone`): rows with any of them. */
  status?: string;
  /** Text filter: part of a branch name or of the last commit's author. */
  q?: string;
  /** Sort column; the last commit (newest first) when absent. */
  sort?: SortKey;
  /** Reverse the column's natural order. */
  rev?: true;
  /** The branch the others are compared with (a row's key); the default branch when absent. */
  base?: string;
  /** Branches picked for copying their delete commands together: row keys separated by spaces. */
  pick?: string;
}

const MAX_NAME_LENGTH = 1_000;
/** Longer picks are ignored. */
const MAX_PICK_LENGTH = 20_000;

export function validateBranchesSearch(search: Record<string, unknown>): BranchesSearch {
  const result: BranchesSearch = {};
  if (typeof search.sel === 'string' && search.sel !== '' && search.sel.length <= MAX_NAME_LENGTH) result.sel = search.sel;
  if (search.show === 'local' || search.show === 'remote') result.show = search.show;
  if (typeof search.status === 'string') {
    const flags = flagsOf(search.status);
    if (flags.size > 0) result.status = [...flags].join(' ');
  }
  if (typeof search.q === 'string' && search.q.trim() !== '') result.q = search.q.slice(0, MAX_NAME_LENGTH);
  if (typeof search.sort === 'string' && (SORT_KEYS as readonly string[]).includes(search.sort) && search.sort !== 'last') {
    result.sort = search.sort as SortKey;
  }
  if (search.rev === '1') result.rev = true;
  if (typeof search.base === 'string' && search.base !== '' && search.base.length <= MAX_NAME_LENGTH) result.base = search.base;
  if (typeof search.pick === 'string' && search.pick.length <= MAX_PICK_LENGTH) {
    const keys = picksOf(search.pick);
    if (keys.size > 0) result.pick = [...keys].join(' ');
  }
  return result;
}

/** The picked rows' keys (branch names can't contain spaces). */
export function picksOf(pick: string | undefined): Set<string> {
  return new Set((pick ?? '').split(/\s+/).filter((key) => key !== ''));
}

/** The status filters in the URL's order-independent form: FLAGS order, each once. */
export function flagsOf(status: string | undefined): Set<Flag> {
  const words = new Set((status ?? '').split(/\s+/));
  return new Set(FLAGS.filter((flag) => words.has(flag)));
}
