import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { changesKey } from '../../lib/queries.ts';

/** Focus and visibility events often come in pairs; one read answers both. */
const MIN_READ_INTERVAL_MS = 1_000;

/**
 * Reads the working tree again whenever the window regains focus or the tab comes back into view,
 * so edits made in an editor or a terminal show up: in the nav count, History's "Uncommitted
 * changes" row and the Changes view, whichever is on screen. No polling, no file watching.
 */
export function useReadOnFocus(repoId: string, enabled: boolean): void {
  const client = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    let last = Date.now(); // opening the page has just read it
    const read = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < MIN_READ_INTERVAL_MS) return;
      last = Date.now();
      void client.invalidateQueries({ queryKey: changesKey(repoId) });
    };
    window.addEventListener('focus', read);
    document.addEventListener('visibilitychange', read);
    return () => {
      window.removeEventListener('focus', read);
      document.removeEventListener('visibilitychange', read);
    };
  }, [client, repoId, enabled]);
}
