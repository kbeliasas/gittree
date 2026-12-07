import { ChangeArea, MAX_PARENTS, type CompareWith, type GraphOrder } from '../../shared/api.ts';

/**
 * PLAN §7: the URL holds the view state — repository, view, selected commit,
 * graph order, focused branch, open diff — so links are bookmarkable and
 * Back/Forward retrace your exploration.
 */
export interface HistorySearch {
  /** Selected commit (full or abbreviated hash); HEAD when absent. */
  sel?: string;
  /** Graph order; date order when absent. */
  order?: GraphOrder;
  /** Focused branch name. */
  focus?: string;
  /** What the selected commit's changes are compared with: a parent number (≥ 2) or `cc`; the first parent when absent. */
  parent?: Exclude<CompareWith, 1>;
  /** PLAN §8: the "Uncommitted changes" row above HEAD is selected (instead of `sel`). */
  uncommitted?: true;
  /** Path of the file whose diff is open; the details panel when absent. */
  file?: string;
  /** With `uncommitted`: the group of the file whose diff is open (staged, unstaged, …). */
  area?: ChangeArea;
  /** Ignore whitespace in the diff. */
  ws?: true;
  /** Search query (PLAN §8 syntax). */
  q?: string;
  /** Hide commits the search doesn't match instead of dimming them. */
  matches?: 'hide';
  /** Branch visibility preset: local branches, local + origin's, or the current branch (with HEAD). All refs when absent. */
  refs?: 'local' | 'origin' | 'head';
  /** A custom branch pick: branch names separated by spaces (ref names can't contain spaces). Wins over `refs`. */
  show?: string;
  /** Hide tags: their badges, and the commits only tags reach. */
  tags?: 'hide';
  /** First-parent view: one branch's first-parent line (the focused branch's, else the default branch's). */
  fp?: true;
  /** Topology only: tips, tags, merges, fork points and roots. */
  topology?: true;
}

/** Longer queries are cut off when read from the URL. */
export const MAX_QUERY_LENGTH = 2_000;
/** Custom branch picks longer than this are ignored. */
const MAX_SHOW_LENGTH = 20_000;

const HASH = /^[0-9a-f]{4,64}$/;

export function validateHistorySearch(search: Record<string, unknown>): HistorySearch {
  const result: HistorySearch = {};
  if (typeof search.sel === 'string' && HASH.test(search.sel)) result.sel = search.sel;
  if (search.order === 'topo') result.order = 'topo';
  if (typeof search.focus === 'string' && search.focus !== '' && search.focus.length <= 255) result.focus = search.focus;
  const parent = validateParent(search.parent);
  if (parent !== undefined) result.parent = parent;
  if (search.uncommitted === '1') result.uncommitted = true;
  if (typeof search.file === 'string' && search.file !== '' && search.file.length <= 4096) result.file = search.file;
  const area = ChangeArea.safeParse(search.area);
  if (area.success) result.area = area.data;
  if (search.ws === '1') result.ws = true;
  if (typeof search.q === 'string' && search.q.trim() !== '') result.q = search.q.slice(0, MAX_QUERY_LENGTH);
  if (search.matches === 'hide') result.matches = 'hide';
  if (search.refs === 'local' || search.refs === 'origin' || search.refs === 'head') result.refs = search.refs;
  if (typeof search.show === 'string' && search.show.length <= MAX_SHOW_LENGTH) {
    const names = search.show.split(/\s+/).filter((name) => name !== '');
    if (names.length > 0) result.show = names.join(' ');
  }
  if (search.tags === 'hide') result.tags = 'hide';
  if (search.fp === '1') result.fp = true;
  if (search.topology === '1') result.topology = true;
  return result;
}

/** A `parent` search param: `cc`, or a parent number from 2 (the first parent is the default, so it isn't written). */
export function validateParent(value: unknown): Exclude<CompareWith, 1> | undefined {
  if (value === 'cc') return 'cc';
  if (typeof value !== 'string' || !/^\d{1,2}$/.test(value)) return undefined;
  const parent = Number(value);
  return parent >= 2 && parent <= MAX_PARENTS ? parent : undefined;
}

/** Plain key=value search params: TanStack's JSON default would turn an all-digit hash into a number. */
export function parseSearch(text: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(text));
}

/** Leaves out empty values; `true` flags are written as `1`. */
export function stringifySearch(search: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    if (value === undefined || value === null || value === '' || value === false) continue;
    params.set(key, value === true ? '1' : String(value));
  }
  const text = params.toString();
  return text === '' ? '' : `?${text}`;
}
