import { QueryClient, queryOptions } from '@tanstack/react-query';

import {
  BlamePayload,
  BranchChecksPayload,
  ChangesPayload,
  CommitDetails,
  DirsResponse,
  FileDiff,
  FileHistoryPayload,
  GraphPayload,
  HealthResponse,
  LineHistoryPayload,
  MessagesPayload,
  RepoInfo,
  ReposResponse,
  SettingsResponse,
  StashesPayload,
  TreePayload,
  type ChangeArea,
  type CompareWith,
  type GraphOrder,
} from '../../shared/api.ts';
import { ApiError, getJson, SignedOutError } from './api.ts';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Repository data changes only when refs move; reloadRepo() refreshes it (Refresh, Fetch, the banner).
      staleTime: Number.POSITIVE_INFINITY,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      retry: (failures, error) =>
        failures < 1 && !(error instanceof SignedOutError) && !(error instanceof ApiError && error.status < 500),
    },
  },
});

export const healthQuery = () =>
  queryOptions({ queryKey: ['health'], queryFn: ({ signal }) => getJson('/api/health', HealthResponse, signal) });

/** Recent repositories and the scan roots' (the first request after a start or a settings change scans). */
export const reposQuery = () =>
  queryOptions({ queryKey: ['repos'], queryFn: ({ signal }) => getJson('/api/repos', ReposResponse, signal) });

/** Folders that complete a partly typed path. Folders change: cached briefly. */
export const dirsQuery = (path: string) =>
  queryOptions({
    queryKey: ['dirs', path],
    queryFn: ({ signal }) => getJson(`/api/fs/dirs?${new URLSearchParams({ path })}`, DirsResponse, signal),
    staleTime: 10_000,
    gcTime: 30_000,
  });

export const repoInfoQuery = (repoId: string) =>
  queryOptions({
    queryKey: ['repo', repoId],
    queryFn: ({ signal }) => getJson(`/api/repos/${repoId}`, RepoInfo, signal),
  });

export const graphQuery = (repoId: string, order: GraphOrder) =>
  queryOptions({
    queryKey: ['graph', repoId, order],
    queryFn: ({ signal }) => getJson(`/api/repos/${repoId}/graph?order=${order}`, GraphPayload, signal),
    structuralSharing: false, // large, and replaced wholesale
  });

/** Message bodies for search; the graph's snapshot in the key refetches them when refs move. */
export const messagesQuery = (repoId: string, order: GraphOrder, snapshot: string) =>
  queryOptions({
    queryKey: ['messages', repoId, order, snapshot],
    queryFn: ({ signal }) => getJson(`/api/repos/${repoId}/messages?order=${order}`, MessagesPayload, signal),
    structuralSharing: false, // large, and replaced wholesale
  });

/**
 * The Branches view's "maybe merged" checks against a base branch. Keyed by the graph's snapshot,
 * so they follow the history when it reloads.
 */
export const branchChecksQuery = (repoId: string, snapshot: string, base: { name: string; kind: 'local' | 'remote' }) =>
  queryOptions({
    queryKey: ['branch-checks', repoId, snapshot, base.kind, base.name],
    queryFn: ({ signal }) =>
      getJson(`/api/repos/${repoId}/branches/checks?${new URLSearchParams({ base: base.name, kind: base.kind })}`, BranchChecksPayload, signal),
    structuralSharing: false,
  });

/** Every file at a commit; `path:` suggestions use HEAD's. */
export const treeQuery = (repoId: string, at: string) =>
  queryOptions({
    queryKey: ['tree', repoId, at],
    queryFn: ({ signal }) => getJson(`/api/repos/${repoId}/tree?at=${at}`, TreePayload, signal),
    structuralSharing: false,
  });

/**
 * A file's or folder's commits up to a commit (PLAN §8 Files view). Keyed by hash: a history up to
 * a commit never changes; the view asks again for HEAD's new hash when HEAD moves.
 */
/** Blame never changes for a commit, path and options (PLAN §8). */
export const blameQuery = (repoId: string, at: string, path: string, options: { ws: boolean; moves: boolean; skip: boolean }) =>
  queryOptions({
    queryKey: ['blame', repoId, at, path, options.ws, options.moves, options.skip],
    queryFn: ({ signal }) => {
      const flag = (value: boolean) => (value ? '1' : '0');
      const query = new URLSearchParams({ at, path, ws: flag(options.ws), moves: flag(options.moves), skip: flag(options.skip) });
      return getJson(`/api/repos/${repoId}/blame?${query}`, BlamePayload, signal);
    },
    structuralSharing: false, // a whole file, replaced wholesale
    gcTime: 60_000,
  });

/** The commits up to `at` that changed lines `start`–`end` of `path` (git log -L). */
export const lineHistoryQuery = (repoId: string, at: string, path: string, start: number, end: number) =>
  queryOptions({
    queryKey: ['line-history', repoId, at, path, start, end],
    queryFn: ({ signal }) =>
      getJson(`/api/repos/${repoId}/line-history?${new URLSearchParams({ at, path, start: String(start), end: String(end) })}`, LineHistoryPayload, signal),
    structuralSharing: false,
  });

export const fileHistoryQuery = (repoId: string, at: string, path: string) =>
  queryOptions({
    queryKey: ['file-history', repoId, at, path],
    queryFn: ({ signal }) => getJson(`/api/repos/${repoId}/file-history?${new URLSearchParams({ at, path })}`, FileHistoryPayload, signal),
    structuralSharing: false, // can be long, and replaced wholesale
  });

/** Read from the config file on every request: a page reload picks up hand edits; Settings' Save updates it. */
export const settingsQuery = () =>
  queryOptions({ queryKey: ['settings'], queryFn: ({ signal }) => getJson('/api/settings', SettingsResponse, signal) });

/**
 * Loads what depends on refs and HEAD again: the repository's summary, its graph pages, message
 * bodies, stats and uncommitted changes. Commits, diffs and file lists are keyed by hash and never
 * change; searches are keyed by the graph's snapshot, so they follow the new graph on their own.
 */
export function reloadRepo(client: QueryClient, repoId: string): Promise<void> {
  return Promise.all(
    [['repo', repoId], ['graph', repoId], ['messages', repoId], ['stats', repoId], changesKey(repoId)].map((queryKey) =>
      client.invalidateQueries({ queryKey }),
    ),
  ).then(() => undefined);
}

/** The Changes view's list, diffs and stashes (and the nav count): invalidating it reads the working tree again. */
export const changesKey = (repoId: string) => ['changes', repoId];

/**
 * The working tree's uncommitted changes (PLAN §8 Changes view), behind the Changes view, History's
 * "Uncommitted changes" row and the nav count. They change without any ref moving: read again
 * whenever a view that shows them opens, the window regains focus, and on Refresh.
 */
export const changesQuery = (repoId: string) =>
  queryOptions({
    queryKey: [...changesKey(repoId), 'list'],
    queryFn: ({ signal }) => getJson(`/api/repos/${repoId}/changes`, ChangesPayload, signal),
    staleTime: 0,
  });

/** The stashes, newest first (PLAN §8 Changes view): read again with the working tree. */
export const stashesQuery = (repoId: string) =>
  queryOptions({
    queryKey: [...changesKey(repoId), 'stashes'],
    queryFn: ({ signal }) => getJson(`/api/repos/${repoId}/stashes`, StashesPayload, signal),
    staleTime: 0,
  });

/**
 * One file's uncommitted change in one group. Structural sharing keeps the object while its
 * contents stay the same, so a refetch that finds nothing new doesn't redraw or highlight again.
 */
export const changeDiffQuery = (repoId: string, area: ChangeArea, path: string, old: string | undefined, ignoreWhitespace: boolean) =>
  queryOptions({
    queryKey: [...changesKey(repoId), 'diff', area, path, old ?? null, ignoreWhitespace],
    queryFn: ({ signal }) => {
      const query = new URLSearchParams({ area, path, ...(old !== undefined ? { old } : {}), ws: ignoreWhitespace ? '1' : '0' });
      return getJson(`/api/repos/${repoId}/changes/diff?${query}`, FileDiff, signal);
    },
    staleTime: 0,
    gcTime: 30_000,
  });

/** Commits never change, so details and diffs stay cached for the session. */
export const commitQuery = (repoId: string, sha: string, compare: CompareWith) =>
  queryOptions({
    queryKey: ['commit', repoId, sha, String(compare)],
    queryFn: ({ signal }) => getJson(`/api/repos/${repoId}/commits/${sha}?parent=${compare}`, CommitDetails, signal),
  });

export const diffQuery = (repoId: string, sha: string, compare: CompareWith, path: string, ignoreWhitespace: boolean) =>
  queryOptions({
    queryKey: ['diff', repoId, sha, String(compare), path, ignoreWhitespace],
    queryFn: ({ signal }) => {
      const query = new URLSearchParams({ sha, parent: String(compare), path, ws: ignoreWhitespace ? '1' : '0' });
      return getJson(`/api/repos/${repoId}/diff?${query}`, FileDiff, signal);
    },
    structuralSharing: false, // can be large, and replaced wholesale
  });
