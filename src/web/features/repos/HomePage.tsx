import { useQuery } from '@tanstack/react-query';
import { getRouteApi, Link } from '@tanstack/react-router';

import { healthQuery } from '../../lib/queries.ts';
import { PaletteButton } from '../palette/PaletteButton.tsx';
import { RepoPicker } from './RepoPicker.tsx';

const route = getRouteApi('/');

/**
 * The home page: recent and scanned repositories and a path field (PLAN §8). What `gittree` shows
 * when started outside a repository (`?folder=` says what that folder holds), and the switcher's
 * "All repositories".
 */
export function HomePage() {
  const { folder } = route.useSearch();
  const health = useQuery(healthQuery()).data;
  return (
    <div className="flex min-h-screen flex-col">
      <AppHeader version={health ? `v${health.version} · git ${health.git.version}` : null} />
      <main className="mx-auto w-full max-w-2xl px-4 py-8">
        <h1 className="mb-3 text-lg font-semibold">Repositories</h1>
        <RepoPicker variant="page" folder={folder} autoFocus />
      </main>
    </div>
  );
}

/** The header of pages outside a repository: the home page and Settings. */
export function AppHeader({ version }: { version: string | null }) {
  return (
    <header className="flex h-10 shrink-0 items-center gap-3 border-b border-zinc-200 px-4 text-sm dark:border-zinc-800">
      <Link to="/" className="font-semibold tracking-tight">
        gittree
      </Link>
      <div className="ml-auto flex items-center gap-3">
        <PaletteButton />
        <Link
          to="/settings"
          className="rounded px-2 py-0.5 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          activeProps={{ className: 'bg-zinc-100 font-medium dark:bg-zinc-900', 'aria-current': 'page' }}
        >
          Settings
        </Link>
        {version && <span className="text-xs text-zinc-500 dark:text-zinc-400">{version}</span>}
      </div>
    </header>
  );
}
