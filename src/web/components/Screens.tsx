import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useRouter } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';

import { forgetRecent } from '../features/repos/repos.ts';
import { ApiError, ServerGoneError, SignedOutError } from '../lib/api.ts';
import { reposQuery } from '../lib/queries.ts';

export function Centered({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <main className="grid min-h-screen place-items-center p-6">
      <div className="max-w-md">
        <h1 className="text-lg font-semibold">{title}</h1>
        {children && <div className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">{children}</div>}
      </div>
    </main>
  );
}

export function SignedOut() {
  return (
    <Centered title="This tab isn’t signed in to gittree">
      gittree only answers the browser that opened the link printed in your terminal. Run{' '}
      <code className="rounded bg-zinc-100 px-1.5 py-0.5 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100">gittree</code>{' '}
      again to get a fresh link.
    </Centered>
  );
}

/** An address gittree has no page for (a mistyped or old link). */
export function NotFound() {
  return (
    <Centered title="Page not found">
      gittree has no page at this address.{' '}
      <Link to="/" className="text-sky-700 hover:underline dark:text-sky-300">
        Pick a repository
      </Link>
      .
    </Centered>
  );
}

/** gittree stopped (or restarted) before this page could load. */
export function ServerGone() {
  return (
    <Centered title="gittree isn’t running">
      This tab lost its connection to gittree: it was stopped (Ctrl+C in its terminal) or restarted. Run{' '}
      <code className="rounded bg-zinc-100 px-1.5 py-0.5 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100">gittree</code>{' '}
      again to get a fresh link.
    </Centered>
  );
}

const BUTTON =
  'rounded border border-zinc-300 px-2.5 py-1 text-sm font-medium text-zinc-900 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-100 dark:hover:bg-zinc-800';
const LINK_BUTTON = 'rounded px-2.5 py-1 text-sm font-medium text-sky-700 hover:underline dark:text-sky-300';

/**
 * A repository whose folder went away while gittree showed it, or that a bookmark or Recent still
 * names: moved, deleted, or on a disk that isn't mounted. Try again once it's back.
 */
export function RepoMissing({ repoId, path, onRetry }: { repoId: string | undefined; path: string | undefined; onRetry?: () => Promise<unknown> }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const recent = useQuery(reposQuery()).data?.recent.some((entry) => entry.id === repoId) ?? false;
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Centered title="This repository isn’t there any more">
      <p>
        {path ? (
          <code className="rounded bg-zinc-100 px-1.5 py-0.5 break-all text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100">{path}</code>
        ) : (
          'Its folder'
        )}{' '}
        was moved or deleted, or is on a disk that isn’t connected. If it moved, open it from its new place.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Link to="/" className={BUTTON}>
          Pick a repository
        </Link>
        {onRetry && (
          <button type="button" className={BUTTON} disabled={busy} onClick={() => void run(onRetry)}>
            Try again
          </button>
        )}
        {recent && repoId && (
          <button
            type="button"
            className={LINK_BUTTON}
            disabled={busy}
            onClick={() => void run(async () => {
              await forgetRecent(client, repoId);
              await navigate({ to: '/' });
            })}
          >
            Remove from Recent
          </button>
        )}
      </div>
    </Centered>
  );
}

/** git stopped working while gittree ran: uninstalled, or macOS's Command Line Tools removed. */
export function GitMissing({ message, onRetry }: { message: string; onRetry?: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  return (
    <Centered title="gittree can’t run git">
      <p>{message}</p>
      {onRetry && (
        <div className="mt-4">
          <button
            type="button"
            className={BUTTON}
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void onRetry().finally(() => setBusy(false));
            }}
          >
            Try again
          </button>
        </div>
      )}
    </Centered>
  );
}

/** A page that couldn't load: why, and what to do. */
export function ErrorScreen({ error }: { error: unknown }) {
  const { repoId } = useParams({ strict: false });
  const router = useRouter();
  const retry = () => router.invalidate(); // runs the page's loaders again
  if (error instanceof SignedOutError) return <SignedOut />;
  if (error instanceof ServerGoneError) return <ServerGone />;
  if (error instanceof ApiError && error.code === 'repo_missing') return <RepoMissing repoId={repoId} path={error.path} onRetry={retry} />;
  if (error instanceof ApiError && error.code === 'git_not_found') return <GitMissing message={error.message} onRetry={retry} />;
  if (error instanceof ApiError && error.code === 'repo_not_found') {
    return (
      <Centered title="This repository isn’t in gittree’s lists">
        The link points at a repository that isn’t recent or in a scan root (any more): it may have moved, or been removed from Recent.{' '}
        <Link to="/" className="text-sky-700 hover:underline dark:text-sky-300">
          Pick a repository
        </Link>{' '}
        or open it by its path there.
      </Centered>
    );
  }
  return <Centered title="Something went wrong">{errorMessage(error)}</Centered>;
}

/** An error inside a page, where a whole screen would be too much. */
export function InlineError({ error }: { error: unknown }) {
  if (error instanceof SignedOutError) return <SignedOut />;
  return (
    <p role="alert" className="text-sm text-red-700 dark:text-red-400">
      {errorMessage(error)}
    </p>
  );
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A message in place of a view's content: loading, empty or failed. */
export function ViewMessage({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="grid flex-1 place-items-center p-6">
      <div className="max-w-md text-center">
        <h2 className="font-semibold">{title}</h2>
        {children && <p className="mt-2 text-sm text-muted">{children}</p>}
      </div>
    </div>
  );
}
