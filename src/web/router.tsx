import type { QueryClient } from '@tanstack/react-query';
import { createRootRouteWithContext, createRoute, createRouter, Outlet, redirect } from '@tanstack/react-router';

import { ConnectionBar, useServerCheck } from './components/ConnectionBar.tsx';
import { ErrorScreen, NotFound } from './components/Screens.tsx';
import { BranchesView } from './features/branches/BranchesView.tsx';
import { validateBranchesSearch } from './features/branches/search.ts';
import { ChangesView } from './features/changes/ChangesView.tsx';
import { validateChangesSearch } from './features/changes/search.ts';
import { FilesView } from './features/files/FilesView.tsx';
import { validateFilesSearch } from './features/files/search.ts';
import { HistoryView } from './features/history/HistoryView.tsx';
import { RepoLayout } from './features/repo/RepoLayout.tsx';
import { CommandPalette } from './features/palette/CommandPalette.tsx';
import { HomePage } from './features/repos/HomePage.tsx';
import { RepoSettingsView, SettingsPage } from './features/settings/SettingsView.tsx';
import { validateStatsSearch } from './features/stats/search.ts';
import { StatsView } from './features/stats/StatsView.tsx';
import { healthQuery, queryClient, repoInfoQuery } from './lib/queries.ts';
import { parseSearch, stringifySearch, validateHistorySearch } from './lib/search.ts';

export type { HistorySearch } from './lib/search.ts';

/** Every page: the Cmd+K palette, and the bar that says when gittree stopped answering. */
function Root() {
  useServerCheck();
  return (
    <>
      <Outlet />
      <CommandPalette />
      <ConnectionBar />
    </>
  );
}

const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: Root,
  errorComponent: ({ error }) => <ErrorScreen error={error} />,
  notFoundComponent: NotFound,
});

/** The home page: recent and scanned repositories, and a path field. */
const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  // `gittree` started in a folder that isn't a repository: the page says what the folder holds.
  validateSearch: (search: Record<string, unknown>): { folder?: string } =>
    typeof search.folder === 'string' && search.folder.startsWith('/') && search.folder.length <= 4096 ? { folder: search.folder } : {},
  component: HomePage,
});

/** Settings outside a repository (from the home page). */
const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'settings',
  component: SettingsPage,
});

const repoRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'r/$repoId',
  loader: ({ context, params }) =>
    Promise.all([
      context.queryClient.ensureQueryData(healthQuery()),
      context.queryClient.ensureQueryData(repoInfoQuery(params.repoId)),
    ]),
  component: RepoLayout,
});

const repoIndexRoute = createRoute({
  getParentRoute: () => repoRoute,
  path: '/',
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/r/$repoId/history', params, replace: true });
  },
});

const historyRoute = createRoute({
  getParentRoute: () => repoRoute,
  path: 'history',
  validateSearch: validateHistorySearch,
  component: HistoryView,
});

const changesRoute = createRoute({
  getParentRoute: () => repoRoute,
  path: 'changes',
  validateSearch: validateChangesSearch,
  component: ChangesView,
});

const branchesRoute = createRoute({
  getParentRoute: () => repoRoute,
  path: 'branches',
  validateSearch: validateBranchesSearch,
  component: BranchesView,
});

const filesRoute = createRoute({
  getParentRoute: () => repoRoute,
  path: 'files',
  validateSearch: validateFilesSearch,
  component: FilesView,
});

const statsRoute = createRoute({
  getParentRoute: () => repoRoute,
  path: 'stats',
  validateSearch: validateStatsSearch,
  component: StatsView,
});

const repoSettingsRoute = createRoute({
  getParentRoute: () => repoRoute,
  path: 'settings',
  component: RepoSettingsView,
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  settingsRoute,
  repoRoute.addChildren([repoIndexRoute, historyRoute, changesRoute, branchesRoute, filesRoute, statsRoute, repoSettingsRoute]),
]);

export const router = createRouter({
  routeTree,
  context: { queryClient },
  parseSearch,
  stringifySearch,
  defaultPreload: false,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
