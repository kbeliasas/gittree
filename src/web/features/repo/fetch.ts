import type { QueryClient } from '@tanstack/react-query';
import { create } from 'zustand';

import { FetchEvent, type RefChange, type RepoInfo } from '../../../shared/api.ts';
import { errorMessage } from '../../components/Screens.tsx';
import { streamJson } from '../../lib/api.ts';
import { reloadRepo, repoInfoQuery } from '../../lib/queries.ts';
import { checkSnapshot } from './freshness.ts';

export type FetchProgress = Omit<Extract<FetchEvent, { type: 'progress' }>, 'type'>;

/** A repository's fetch in this tab: running, or how the last one ended. */
export type FetchState =
  | { status: 'idle' }
  | { status: 'running'; progress: FetchProgress }
  | { status: 'done'; changes: RefChange[] }
  | { status: 'failed'; message: string; hint: string | null; changes: RefChange[] }
  | { status: 'stopped' };

interface Fetches {
  byRepo: Readonly<Record<string, FetchState>>;
  /** The repository whose fetch result is open under the Fetch button. */
  panel: string | null;
}

export const useFetches = create<Fetches>()(() => ({ byRepo: {}, panel: null }));

const IDLE: FetchState = { status: 'idle' };

export function useFetchState(repoId: string): FetchState {
  return useFetches((state) => state.byRepo[repoId] ?? IDLE);
}

/** The Stop button's handle on each running fetch. */
const controllers = new Map<string, AbortController>();

function setState(repoId: string, fetch: FetchState): void {
  useFetches.setState((state) => ({ byRepo: { ...state.byRepo, [repoId]: fetch } }));
}

export function setPanel(repoId: string | null): void {
  useFetches.setState((state) => (state.panel === repoId ? state : { panel: repoId }));
}

/**
 * PLAN §8 Fetch: `git fetch --all --prune` on the server, with its progress. Afterwards the
 * history reloads when refs moved, and the result opens when there is something to see: what
 * changed, or why it failed. The fetch runs on when the user switches views; stopFetch() ends it.
 */
export async function startFetch(repoId: string, client: QueryClient): Promise<void> {
  if (controllers.has(repoId)) return;
  const controller = new AbortController();
  controllers.set(repoId, controller);
  setState(repoId, { status: 'running', progress: { remote: null, phase: 'Connecting', percent: null } });
  setPanel(null);

  let outcome: FetchState | null = null;
  let fetchedAt: number | null = null;
  try {
    const events = streamJson(`/api/repos/${repoId}/fetch`, FetchEvent, controller.signal, { method: 'POST' });
    for await (const event of events) {
      if (event.type === 'progress') {
        setState(repoId, { status: 'running', progress: { remote: event.remote, phase: event.phase, percent: event.percent } });
      } else if (event.type === 'done') {
        outcome = { status: 'done', changes: event.changes };
        fetchedAt = event.fetchedAt;
      } else {
        outcome = { status: 'failed', message: event.message, hint: event.hint ?? null, changes: event.changes };
      }
    }
    outcome ??= { status: 'failed', message: 'The fetch ended without a result.', hint: null, changes: [] };
  } catch (error) {
    outcome = controller.signal.aborted ? { status: 'stopped' } : { status: 'failed', message: errorMessage(error), hint: null, changes: [] };
  } finally {
    controllers.delete(repoId);
  }

  setState(repoId, outcome);
  if (fetchedAt !== null) {
    client.setQueryData(repoInfoQuery(repoId).queryKey, (info: RepoInfo | undefined) => info && { ...info, fetchedAt });
  }
  const changes = 'changes' in outcome ? outcome.changes : [];
  if (changes.length > 0) await reloadRepo(client, repoId);
  else void client.invalidateQueries({ queryKey: ['repo', repoId] }); // the time of the last fetch
  // Also tells the banner about refs a stopped fetch moved before it was stopped.
  void checkSnapshot(repoId);
  if (outcome.status === 'failed' || changes.length > 0) setPanel(repoId);
}

/** Stops a running fetch: the server kills git, and refs fetched so far stay. */
export function stopFetch(repoId: string): void {
  controllers.get(repoId)?.abort();
}
