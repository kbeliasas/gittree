import { useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { getRouteApi, Link, Outlet } from '@tanstack/react-router';
import { useEffect } from 'react';

import { GitMissing, RepoMissing } from '../../components/Screens.tsx';
import { numberFormat, plural } from '../../lib/format.ts';
import { useOutage } from '../../lib/outage.ts';
import { changesQuery, healthQuery, repoInfoQuery } from '../../lib/queries.ts';
import { useReadOnFocus } from '../changes/refresh.ts';
import { changeBreakdown, changedFileCount } from '../changes/selection.ts';
import { PaletteButton } from '../palette/PaletteButton.tsx';
import { markOpened } from '../repos/repos.ts';
import { RepoSwitcher } from '../repos/RepoSwitcher.tsx';
import { useFetchState } from './fetch.ts';
import { FetchControl } from './FetchControl.tsx';
import { useSnapshotWatch } from './freshness.ts';
import { StaleBanner } from './StaleBanner.tsx';

const route = getRouteApi('/r/$repoId');

const NAV_LINK = 'block rounded px-2 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-900';
/** A nav item with a count at its right end. */
const NAV_LINK_COUNTED = 'flex items-center justify-between gap-2 rounded px-2 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-900';
const NAV_ACTIVE = { className: 'bg-zinc-100 font-medium dark:bg-zinc-900', 'aria-current': 'page' } as const;

/** Header (repository switcher, Fetch and Refresh), the "history changed" banner, view navigation and the active view. */
export function RepoLayout() {
  const { repoId } = route.useParams();
  const client = useQueryClient();
  const { data: health } = useSuspenseQuery(healthQuery());
  const { data: repo } = useSuspenseQuery(repoInfoQuery(repoId));
  const flags = [repo.bare && 'bare', repo.shallow && 'shallow clone'].filter(Boolean).join(' · ');
  // A running fetch reloads the history itself when it ends.
  useSnapshotWatch(repoId, useFetchState(repoId).status === 'running');
  // The nav count, History's "Uncommitted changes" row and the Changes view follow the working tree.
  useReadOnFocus(repoId, !repo.bare);
  // Opening a repository's page puts it first in Recent.
  useEffect(() => {
    markOpened(client, repoId).catch(() => {});
  }, [client, repoId]);
  // Its folder went away, or git stopped working, while the page was open: say so instead of every panel failing.
  const missingPath = useOutage((state) => state.missing[repoId]);
  const gitMissing = useOutage((state) => state.gitMissing);
  const tryAgain = () => client.refetchQueries({ queryKey: repoInfoQuery(repoId).queryKey });
  if (missingPath !== undefined) return <RepoMissing repoId={repoId} path={missingPath || repo.path} onRetry={tryAgain} />;
  if (gitMissing !== null) return <GitMissing message={gitMissing} onRetry={tryAgain} />;

  return (
    <div className="flex h-screen flex-col">
      <header className="flex h-10 shrink-0 items-center gap-3 border-b border-zinc-200 px-4 text-sm dark:border-zinc-800">
        <Link to="/" className="font-semibold tracking-tight" title="All repositories">
          gittree
        </Link>
        <span className="text-muted">/</span>
        <RepoSwitcher repo={repo} />
        <span className="shrink-0 rounded-full bg-sky-100 px-2 py-0.5 text-xs font-medium text-sky-900 dark:bg-sky-950 dark:text-sky-200">
          {repo.head.branch ?? 'detached HEAD'}
        </span>
        {flags && <span className="shrink-0 text-xs text-muted">{flags}</span>}
        <div className="ml-auto flex shrink-0 items-center gap-3">
          <PaletteButton />
          <FetchControl repo={repo} />
          <span className="text-xs text-muted">
            v{health.version} · git {health.git.version}
          </span>
        </div>
      </header>
      <StaleBanner repoId={repoId} />
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Views" className="w-36 shrink-0 border-r border-zinc-200 p-2 dark:border-zinc-800">
          <ul className="space-y-0.5 text-sm">
            <li>
              <Link to="/r/$repoId/history" params={{ repoId }} className={NAV_LINK} activeProps={NAV_ACTIVE}>
                History
              </Link>
            </li>
            <li>
              <Link to="/r/$repoId/changes" params={{ repoId }} className={NAV_LINK_COUNTED} activeProps={NAV_ACTIVE}>
                Changes
                {!repo.bare && <ChangeCount repoId={repoId} />}
              </Link>
            </li>
            <li>
              <Link to="/r/$repoId/branches" params={{ repoId }} className={NAV_LINK} activeProps={NAV_ACTIVE}>
                Branches
              </Link>
            </li>
            <li>
              <Link to="/r/$repoId/files" params={{ repoId }} className={NAV_LINK} activeProps={NAV_ACTIVE}>
                Files
              </Link>
            </li>
            <li>
              <Link to="/r/$repoId/stats" params={{ repoId }} className={NAV_LINK} activeProps={NAV_ACTIVE}>
                Stats
              </Link>
            </li>
            <li>
              <Link to="/r/$repoId/settings" params={{ repoId }} className={NAV_LINK} activeProps={NAV_ACTIVE}>
                Settings
              </Link>
            </li>
          </ul>
        </nav>
        <main className="flex min-w-0 flex-1 flex-col">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

/** PLAN §8: how many files have something uncommitted, next to Changes in the nav; nothing when none do. */
function ChangeCount({ repoId }: { repoId: string }) {
  const { data } = useQuery(changesQuery(repoId));
  const count = data ? changedFileCount(data) : 0;
  if (!data || count === 0) return null;
  return (
    <span
      className="shrink-0 rounded-full bg-zinc-200 px-1.5 text-[11px] leading-4 font-medium text-zinc-700 tabular-nums dark:bg-zinc-800 dark:text-zinc-300"
      title={`${plural(count, 'changed file')}: ${changeBreakdown(data)}`}
      data-change-count={count}
    >
      <span className="sr-only">, </span>
      {numberFormat.format(count)}
      <span className="sr-only"> {count === 1 ? 'changed file' : 'changed files'}</span>
    </span>
  );
}
