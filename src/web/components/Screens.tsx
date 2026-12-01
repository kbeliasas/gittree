import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';

import { ApiError, SignedOutError } from '../lib/api.ts';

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

export function ErrorScreen({ error }: { error: unknown }) {
  if (error instanceof SignedOutError) return <SignedOut />;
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
        {children && <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">{children}</p>}
      </div>
    </div>
  );
}
