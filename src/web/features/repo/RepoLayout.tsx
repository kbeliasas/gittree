import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { getRouteApi, Link, Outlet } from '@tanstack/react-router';
import { useEffect } from 'react';

import { healthQuery, repoInfoQuery } from '../../lib/queries.ts';
import { PaletteButton } from '../palette/PaletteButton.tsx';
import { markOpened } from '../repos/repos.ts';
import { RepoSwitcher } from '../repos/RepoSwitcher.tsx';
import { useFetchState } from './fetch.ts';
import { FetchControl } from './FetchControl.tsx';
import { useSnapshotWatch } from './freshness.ts';
import { StaleBanner } from './StaleBanner.tsx';

const route = getRouteApi('/r/$repoId');

const LATER_VIEWS = [{ name: 'Stats', milestone: 'M7' }] as const;

const NAV_LINK = 'block rounded px-2 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-900';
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
  // Opening a repository's page puts it first in Recent.
  useEffect(() => {
    markOpened(client, repoId).catch(() => {});
  }, [client, repoId]);

  return (
    <div className="flex h-screen flex-col">
      <header className="flex h-10 shrink-0 items-center gap-3 border-b border-zinc-200 px-4 text-sm dark:border-zinc-800">
        <Link to="/" className="font-semibold tracking-tight" title="All repositories">
          gittree
        </Link>
        <span className="text-zinc-400">/</span>
        <RepoSwitcher repo={repo} />
        <span className="shrink-0 rounded-full bg-sky-100 px-2 py-0.5 text-xs font-medium text-sky-900 dark:bg-sky-950 dark:text-sky-200">
          {repo.head.branch ?? 'detached HEAD'}
        </span>
        {flags && <span className="shrink-0 text-xs text-zinc-500 dark:text-zinc-400">{flags}</span>}
        <div className="ml-auto flex shrink-0 items-center gap-3">
          <PaletteButton />
          <FetchControl repo={repo} />
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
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
              <Link to="/r/$repoId/branches" params={{ repoId }} className={NAV_LINK} activeProps={NAV_ACTIVE}>
                Branches
              </Link>
            </li>
            <li>
              <Link to="/r/$repoId/files" params={{ repoId }} className={NAV_LINK} activeProps={NAV_ACTIVE}>
                Files
              </Link>
            </li>
            {LATER_VIEWS.map((view) => (
              <li
                key={view.name}
                aria-disabled="true"
                className="flex items-center justify-between rounded px-2 py-1.5 text-zinc-400 dark:text-zinc-500"
              >
                {view.name}
                <span className="text-[10px] uppercase tracking-wide">{view.milestone}</span>
              </li>
            ))}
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
