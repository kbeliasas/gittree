import { ALL_REFS } from '../../../shared/api.ts';

/** A date range: the last few months up to today, a calendar year, or all of the history. */
export type RangeKey = '3m' | '6m' | '12m' | 'all' | `${number}`;

/** PLAN §7: the Stats view's state lives in the URL too, so a view of the numbers is a link. */
export interface StatsSearch {
  /** A branch or tag, or `*` for every ref; the default branch when absent. */
  ref?: string;
  /** The last 12 months when absent. */
  range?: Exclude<RangeKey, '12m'>;
  /** Columns per week or per month; weeks for a year or less, months for longer, when absent. */
  by?: 'week' | 'month';
  /** Count lines added and removed instead of commits. */
  measure?: 'lines';
  /** `0`: count changes in the excluded paths too. */
  excl?: '0';
  /** File hotspots as a folder tree; a list of files when absent. */
  files?: 'tree';
  /** File hotspots' order: lines changed or name; most commits first when absent. */
  sort?: 'lines' | 'name';
}

const MAX_NAME_LENGTH = 1_000;

export function validateStatsSearch(search: Record<string, unknown>): StatsSearch {
  const result: StatsSearch = {};
  if (typeof search.ref === 'string' && search.ref !== '' && search.ref.length <= MAX_NAME_LENGTH && ![...search.ref].some((c) => c < ' ')) {
    result.ref = search.ref;
  }
  if (search.range === '3m' || search.range === '6m' || search.range === 'all') result.range = search.range;
  else if (typeof search.range === 'string' && /^(?:19|20|21)\d\d$/.test(search.range)) result.range = search.range as `${number}`;
  if (search.by === 'week' || search.by === 'month') result.by = search.by;
  if (search.measure === 'lines') result.measure = 'lines';
  if (search.excl === '0') result.excl = '0';
  if (search.files === 'tree') result.files = 'tree';
  if (search.sort === 'lines' || search.sort === 'name') result.sort = search.sort;
  return result;
}

/** The ref a search covers, as the API names it: undefined for the default branch. */
export function apiRef(search: Pick<StatsSearch, 'ref'>): string | undefined {
  return search.ref === ALL_REFS ? ALL_REFS : search.ref;
}
