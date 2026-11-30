import { useEffect } from 'react';
import { create } from 'zustand';

import { SnapshotPayload } from '../../../shared/api.ts';
import { getJson } from '../../lib/api.ts';

/**
 * PLAN §5 refresh: whether the page still shows the repository as it is. Each graph carries the
 * refs snapshot it was read at; the server reports the current one when asked (on focus, on
 * Refresh, after a fetch). When they differ, the "history changed" banner offers a reload.
 */
interface Freshness {
  /** The snapshot each repository's page shows: its graph's. */
  shown: Readonly<Record<string, string>>;
  /** The newest snapshot the server reported. */
  latest: Readonly<Record<string, string>>;
  /** A snapshot whose banner was dismissed: it stays hidden until the history changes again. */
  dismissed: Readonly<Record<string, string>>;
}

export const useFreshness = create<Freshness>()(() => ({ shown: {}, latest: {}, dismissed: {} }));

export function setShownSnapshot(repoId: string, snapshot: string): void {
  useFreshness.setState((state) => (state.shown[repoId] === snapshot ? state : { shown: { ...state.shown, [repoId]: snapshot } }));
}

export function dismissStale(repoId: string): void {
  useFreshness.setState((state) => {
    const latest = state.latest[repoId];
    return latest === undefined ? state : { dismissed: { ...state.dismissed, [repoId]: latest } };
  });
}

/** The page shows an older history than the repository has: refs or HEAD moved since it loaded. */
export function useStale(repoId: string): boolean {
  return useFreshness((state) => {
    const latest = state.latest[repoId];
    const shown = state.shown[repoId];
    return latest !== undefined && shown !== undefined && latest !== shown && state.dismissed[repoId] !== latest;
  });
}

export type CheckResult = 'changed' | 'unchanged' | 'unknown';

/** Asks the server for the current snapshot: `unknown` when it can't be compared (no graph shown yet, or the request failed). */
export async function checkSnapshot(repoId: string): Promise<CheckResult> {
  let snapshot: string;
  try {
    snapshot = (await getJson(`/api/repos/${repoId}/snapshot`, SnapshotPayload)).snapshot;
  } catch {
    return 'unknown';
  }
  useFreshness.setState((state) => (state.latest[repoId] === snapshot ? state : { latest: { ...state.latest, [repoId]: snapshot } }));
  const shown = useFreshness.getState().shown[repoId];
  return shown === undefined ? 'unknown' : shown === snapshot ? 'unchanged' : 'changed';
}

/** Focus and visibility events often come in pairs; one check answers both. */
const MIN_CHECK_INTERVAL_MS = 1_000;

/**
 * Checks the snapshot whenever the tab comes back into view or the window regains focus: work
 * done in a terminal or an IDE meanwhile shows up as the banner. No polling, no file watching.
 */
export function useSnapshotWatch(repoId: string, paused: boolean): void {
  useEffect(() => {
    if (paused) return;
    let last = 0;
    const check = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < MIN_CHECK_INTERVAL_MS) return;
      last = Date.now();
      void checkSnapshot(repoId);
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [repoId, paused]);
}
