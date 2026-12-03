import type { StatsPayload } from '../../../shared/api.ts';
import { quoteValue } from '../../lib/query.ts';
import type { HistorySearch } from '../../lib/search.ts';
import { dayKey } from './range.ts';

/** What a chart element stands for: a person, a stretch of time (local midnights, `to` exclusive), or both. */
export interface Slice {
  author?: string;
  from?: number;
  to?: number;
}

/**
 * PLAN §8: every chart element links to History with the matching filter. Stats leave merges out,
 * so the search does too (`merges:none`), shows only the matches, and on a branch shows that
 * branch's commits only (History's branch pick; tags and every ref keep all branches).
 */
export function historyFor(stats: Pick<StatsPayload, 'ref' | 'refs'>, slice: Slice): HistorySearch {
  const terms: string[] = [];
  if (slice.author !== undefined) terms.push(`author:${quoteValue(slice.author)}`);
  if (slice.from !== undefined) terms.push(`after:${dayKey(slice.from)}`);
  if (slice.to !== undefined) terms.push(`before:${dayKey(slice.to)}`);
  terms.push('merges:none');
  const branch = stats.ref !== null && stats.refs.some((ref) => ref.name === stats.ref && ref.kind !== 'tag') ? stats.ref : undefined;
  return { q: terms.join(' '), matches: 'hide', ...(branch !== undefined ? { show: branch } : {}) };
}
