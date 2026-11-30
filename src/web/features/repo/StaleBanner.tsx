import { useQueryClient } from '@tanstack/react-query';

import { reloadRepo } from '../../lib/queries.ts';
import { dismissStale, useStale } from './freshness.ts';

/**
 * PLAN §5: "History changed — reload". Shown when the repository's refs or HEAD moved since the
 * page loaded its history (noticed when the tab regains focus). Reloading keeps the URL, so the
 * selection, search and view stay; ✕ keeps the old history until something else changes.
 */
export function StaleBanner({ repoId }: { repoId: string }) {
  const client = useQueryClient();
  const stale = useStale(repoId);
  if (!stale) return null;

  const reload = () => {
    dismissStale(repoId); // the toolbar shows "Loading…" while the new history comes in
    void reloadRepo(client, repoId);
  };
  return (
    <div
      role="status"
      data-stale-banner
      className="flex shrink-0 items-center gap-3 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-100"
    >
      <span className="min-w-0 flex-1">History changed: branches, tags or HEAD moved since this page loaded it.</span>
      <button
        type="button"
        className="shrink-0 rounded border border-amber-400 bg-white px-2 py-0.5 text-xs font-medium hover:bg-amber-100 dark:border-amber-700 dark:bg-transparent dark:hover:bg-amber-900"
        onClick={reload}
      >
        Reload
      </button>
      <button
        type="button"
        aria-label="Dismiss"
        title="Keep showing the history as it was loaded"
        className="shrink-0 rounded px-1.5 text-xs hover:bg-amber-100 dark:hover:bg-amber-900"
        onClick={() => dismissStale(repoId)}
      >
        ✕
      </button>
    </div>
  );
}
