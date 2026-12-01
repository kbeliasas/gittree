import { FLAGS, SORT_KEYS, type Flag, type SortKey } from './status.ts';

/** PLAN §7: the URL holds the Branches view's state too: selection, filters and order. */
export interface BranchesSearch {
  /** The selected row's key (a branch name). */
  sel?: string;
  /** Rows with a local branch, or with a remote one; all when absent. */
  show?: 'local' | 'remote';
  /** Status filters, space-separated (`stale merged gone`): rows with any of them. */
  status?: string;
  /** Text filter: part of a branch name or of the last commit's author. */
  q?: string;
  /** Sort column; the last commit (newest first) when absent. */
  sort?: SortKey;
  /** Reverse the column's natural order. */
  rev?: true;
}

const MAX_NAME_LENGTH = 1_000;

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
  return result;
}

/** The status filters in the URL's order-independent form: FLAGS order, each once. */
export function flagsOf(status: string | undefined): Set<Flag> {
  const words = new Set((status ?? '').split(/\s+/));
  return new Set(FLAGS.filter((flag) => words.has(flag)));
}
