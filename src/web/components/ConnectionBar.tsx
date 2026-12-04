import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { HealthResponse } from '../../shared/api.ts';
import { getJson } from '../lib/api.ts';
import { useOutage } from '../lib/outage.ts';

/** Focus and visibility events often come in pairs; one check answers both. */
const MIN_CHECK_INTERVAL_MS = 1_000;

/**
 * Asks whether gittree is still there whenever the tab comes back into view: a gittree stopped
 * meanwhile shows up at once as the bar below (lib/outage.ts notes the answer). No polling.
 */
export function useServerCheck(): void {
  useEffect(() => {
    let last = 0;
    const check = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < MIN_CHECK_INTERVAL_MS) return;
      last = Date.now();
      getJson('/api/health', HealthResponse).catch(() => {});
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
}

/**
 * PLAN §8 states: gittree stopped or restarted while this tab was open. Shown on every page, over
 * whatever it still shows from before; Try again asks once more and reloads what failed.
 */
export function ConnectionBar() {
  const client = useQueryClient();
  const serverGone = useOutage((state) => state.serverGone);
  const signedOut = useOutage((state) => state.signedOut);
  const [trying, setTrying] = useState(false);
  if (!serverGone && !signedOut) return null;

  const tryAgain = async () => {
    setTrying(true);
    try {
      await getJson('/api/health', HealthResponse);
      await client.refetchQueries({ type: 'active', predicate: (query) => query.state.status === 'error' });
    } catch {
      // still gone, or signed out: the bar says which
    } finally {
      setTrying(false);
    }
  };
  return (
    <div
      role="alert"
      data-connection-bar
      className="fixed inset-x-0 bottom-4 z-50 mx-auto flex w-fit max-w-[calc(100%-2rem)] items-center gap-3 rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-sm text-red-950 shadow-lg dark:border-red-800 dark:bg-red-950 dark:text-red-100"
    >
      <span>
        {signedOut && !serverGone ? (
          <>
            <strong className="font-semibold">gittree was restarted:</strong> this tab isn’t signed in to it any more. Run{' '}
            <code className="font-mono">gittree</code> again for a fresh link.
          </>
        ) : (
          <>
            <strong className="font-semibold">gittree isn’t answering:</strong> it was stopped or restarted. Run{' '}
            <code className="font-mono">gittree</code> in a terminal for a fresh link.
          </>
        )}
      </span>
      {serverGone && (
        <button
          type="button"
          className="shrink-0 rounded border border-red-400 bg-white px-2 py-0.5 text-xs font-medium hover:bg-red-100 disabled:opacity-50 dark:border-red-700 dark:bg-transparent dark:hover:bg-red-900"
          disabled={trying}
          onClick={() => void tryAgain()}
        >
          {trying ? 'Trying…' : 'Try again'}
        </button>
      )}
    </div>
  );
}
