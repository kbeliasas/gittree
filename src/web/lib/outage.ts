import { create } from 'zustand';

/**
 * PLAN §8 "Empty and error states": what keeps gittree from answering at all. The API client
 * (lib/api.ts) notes every answer, and every request that got none; the pages say what's wrong
 * and what to do instead of showing "Failed to fetch" in each panel.
 */
export interface Outage {
  /** A request got no answer: gittree was stopped (Ctrl+C) or restarted. The next answer clears it. */
  serverGone: boolean;
  /** gittree answered 401: a restarted gittree (each run has its own sign-in) doesn't know this tab. */
  signedOut: boolean;
  /** git can't run any more (uninstalled, or macOS's Command Line Tools removed): the server's explanation. */
  gitMissing: string | null;
  /** Repositories whose folder is gone (moved or deleted), by id: where they were. */
  missing: Readonly<Record<string, string>>;
}

export const useOutage = create<Outage>()(() => ({ serverGone: false, signedOut: false, gitMissing: null, missing: {} }));

const REPO_URL = /^\/api\/repos\/([0-9a-f]{12})(?:[/?]|$)/;

/** A request got no answer at all (not one that was aborted). */
export function noteNoAnswer(): void {
  if (!useOutage.getState().serverGone) useOutage.setState({ serverGone: true });
}

/** gittree answered a request for `url` with `status`, and for errors with this body. */
export function noteAnswer(url: string, status: number, error?: { code: string; message: string; path?: string }): void {
  const repoId = REPO_URL.exec(url)?.[1];
  useOutage.setState((state) => {
    const next: Partial<Outage> = {};
    if (state.serverGone) next.serverGone = false;
    if ((status === 401) !== state.signedOut) next.signedOut = status === 401;
    if (error?.code === 'git_not_found') {
      if (state.gitMissing !== error.message) next.gitMissing = error.message;
    } else if (repoId !== undefined && status < 400 && state.gitMissing !== null) {
      next.gitMissing = null; // a repository's request ran git again
    }
    if (repoId !== undefined && error?.code === 'repo_missing') {
      if (state.missing[repoId] === undefined) next.missing = { ...state.missing, [repoId]: error.path ?? '' };
    } else if (repoId !== undefined && status < 400 && state.missing[repoId] !== undefined) {
      next.missing = Object.fromEntries(Object.entries(state.missing).filter(([id]) => id !== repoId));
    }
    return Object.keys(next).length === 0 ? state : next;
  });
}
