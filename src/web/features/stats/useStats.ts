import { experimental_streamedQuery as streamedQuery, queryOptions, useQuery } from '@tanstack/react-query';

import { StatsEvent, type StatsPayload } from '../../../shared/api.ts';
import { streamJson } from '../../lib/api.ts';

/** What a stats request has delivered so far. */
export interface StatsState {
  /** Counting commits for the first time: how many of how many. */
  progress: { done: number; total: number } | null;
  stats: StatsPayload | null;
  /** A failure after the stream started; one before it is the query's error. */
  failure: string | null;
}

const NOTHING_YET: StatsState = { progress: null, stats: null, failure: null };

function reduce(state: StatsState, event: StatsEvent): StatsState {
  switch (event.type) {
    case 'progress':
      return { ...state, progress: { done: event.done, total: event.total } };
    case 'done':
      return { progress: null, stats: event.stats, failure: null };
    case 'error':
      return { ...state, progress: null, failure: event.message };
  }
}

export interface StatsRequest {
  /** A branch or tag, `*`, or undefined for the default branch. */
  ref?: string;
  since?: number;
  until?: number;
  /** Leave the excluded paths out (the default). */
  exclude: boolean;
}

/**
 * PLAN §8 Stats: one streamed request per ref, range and exclusion. The server counts commits it
 * hasn't seen yet (progress) and answers with each counted commit; Refresh (reloadRepo) asks again,
 * keeping the old numbers on screen until the new ones are in.
 */
export const statsQuery = (repoId: string, request: StatsRequest) =>
  queryOptions({
    queryKey: ['stats', repoId, request.ref ?? '', request.since ?? '', request.until ?? '', request.exclude],
    queryFn: streamedQuery<StatsEvent, StatsState>({
      streamFn: (context) => {
        const params = new URLSearchParams();
        if (request.ref !== undefined) params.set('ref', request.ref);
        if (request.since !== undefined) params.set('since', String(request.since));
        if (request.until !== undefined) params.set('until', String(request.until));
        if (!request.exclude) params.set('excl', '0');
        return streamJson(`/api/repos/${repoId}/stats?${params}`, StatsEvent, context.signal);
      },
      reducer: reduce,
      initialValue: NOTHING_YET,
      refetchMode: 'replace',
    }),
    retry: false,
    structuralSharing: false, // large, and replaced wholesale
    gcTime: 10 * 60_000,
  });

export function useStats(repoId: string, request: StatsRequest) {
  return useQuery(statsQuery(repoId, request));
}
