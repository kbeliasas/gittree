import type { StatsPayload } from '../../../shared/api.ts';
import { quoteValue } from '../../lib/query.ts';
import type { HistorySearch } from '../../lib/search.ts';
import { pathTerm } from '../palette/terms.ts';
import { dayKey } from './range.ts';

/** What a chart element stands for: a person, a stretch of time (local midnights, `to` exclusive), files, or a mix. */
export interface Slice {
  author?: string;
  from?: number;
  to?: number;
  /** Files or folders, any of them (`path:` terms; a file's older names too). */
  paths?: readonly string[];
}

/**
 * PLAN §8: every chart element links to History with the matching filter. Stats leave merges out,
 * so the search does too (`merges:none`), shows only the matches, and on a branch shows that
 * branch's commits only (History's branch pick; tags and every ref keep all branches).
 */
export function historyFor(stats: Pick<StatsPayload, 'ref' | 'refs'>, slice: Slice): HistorySearch {
  const terms: string[] = [];
  if (slice.author !== undefined) terms.push(`author:${quoteValue(slice.author)}`);
  terms.push(...dateTerms(slice));
  for (const path of slice.paths ?? []) terms.push(pathTerm(path));
  terms.push('merges:none');
  const branch = branchOf(stats, stats.ref);
  return { q: terms.join(' '), matches: 'hide', ...(branch !== undefined ? { show: branch } : {}) };
}

/**
 * The habits' first-parent line in History: the line's branch alone, First-parent on (it follows the
 * focused branch, else the default one), and the dates. Or one merge selected on the branch, without
 * First-parent, so the commits it brought in show, marked. A tag's line can't be picked: the dates or
 * the merge alone, then.
 */
export function lineHistoryFor(
  stats: Pick<StatsPayload, 'refs' | 'defaultBranch'>,
  line: string,
  target: { from?: number; to?: number } | { merge: string },
): HistorySearch {
  const branch = branchOf(stats, line);
  if ('merge' in target) return { ...(branch !== undefined ? { show: branch } : {}), sel: target.merge };
  const view: HistorySearch = branch === undefined ? {} : { show: branch, fp: true, ...(branch !== stats.defaultBranch ? { focus: branch } : {}) };
  const terms = dateTerms(target);
  return terms.length > 0 ? { ...view, q: terms.join(' '), matches: 'hide' } : view;
}

function dateTerms(slice: { from?: number; to?: number }): string[] {
  const terms: string[] = [];
  if (slice.from !== undefined) terms.push(`after:${dayKey(slice.from)}`);
  if (slice.to !== undefined) terms.push(`before:${dayKey(slice.to)}`);
  return terms;
}

/** A branch History can pick: not a tag, not every ref. */
function branchOf(stats: Pick<StatsPayload, 'refs'>, name: string | null): string | undefined {
  return name !== null && stats.refs.some((ref) => ref.name === name && ref.kind !== 'tag') ? name : undefined;
}
