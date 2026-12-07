import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

import type { RefChange, RepoInfo } from '../../../shared/api.ts';
import { cx } from '../../lib/cx.ts';
import { dateTime, longAge, plural, shortSha } from '../../lib/format.ts';
import { changesKey, reloadRepo } from '../../lib/queries.ts';
import { useNow } from '../../lib/useNow.ts';
import { groupChanges } from './changes.ts';
import { setPanel, startFetch, stopFetch, useFetches, useFetchState, type FetchState } from './fetch.ts';
import { checkSnapshot } from './freshness.ts';

const BUTTON =
  'shrink-0 rounded border border-zinc-300 px-2 py-0.5 hover:bg-zinc-100 disabled:opacity-40 disabled:hover:bg-transparent dark:border-zinc-700 dark:hover:bg-zinc-800';
const LINK = 'rounded hover:underline focus-visible:underline';

/**
 * The header's fetch controls (PLAN §8): when the repository was last fetched, Fetch (Stop while
 * it runs, with git's progress), the last fetch's outcome, which opens its result, and Refresh.
 */
export function FetchControl({ repo }: { repo: RepoInfo }) {
  const client = useQueryClient();
  const state = useFetchState(repo.id);
  const open = useFetches((fetches) => fetches.panel === repo.id);
  const running = state.status === 'running';
  const box = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setPanel(null);
    };
    // Capture: Esc closes the result before the History view's own Esc handling sees it.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setPanel(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  const select = (sha: string) => {
    setPanel(null);
    void navigate({
      to: '/r/$repoId/history',
      params: { repoId: repo.id },
      search: (previous: Record<string, unknown>) => ({ ...previous, sel: sha, file: undefined, parent: undefined }),
    });
  };
  const toggle = () => setPanel(open ? null : repo.id);
  const noRemotes = repo.remotes.length === 0;

  return (
    <div ref={box} className="relative flex shrink-0 items-center gap-2 text-xs">
      {state.status === 'running' ? (
        <span className="flex items-center gap-1.5 text-zinc-600 dark:text-zinc-300" aria-live="polite" data-fetch-progress>
          <span>
            {state.progress.remote && `${state.progress.remote}: `}
            {state.progress.phase}
            {state.progress.percent === null ? '…' : ` ${state.progress.percent}%`}
          </span>
          <progress className="h-1 w-16 accent-sky-600" max={100} value={state.progress.percent ?? undefined} aria-label="Fetch progress" />
        </span>
      ) : (
        <span className="flex items-center gap-1 text-muted" data-fetch-status>
          <LastFetch repo={repo} />
          <Outcome state={state} open={open} panelId={panelId} onToggle={toggle} />
        </span>
      )}
      {running ? (
        <button type="button" className={BUTTON} title="Stop fetching; what was fetched so far stays" onClick={() => stopFetch(repo.id)}>
          Stop
        </button>
      ) : (
        <button
          type="button"
          className={BUTTON}
          disabled={noRemotes}
          title={noRemotes ? 'This repository has no remotes to fetch from' : 'Fetch every remote (git fetch --all --prune); nothing else in the repository changes'}
          onClick={() => void startFetch(repo.id, client)}
        >
          Fetch
        </button>
      )}
      <RefreshButton repoId={repo.id} disabled={running} />
      {open && state.status !== 'idle' && state.status !== 'running' && state.status !== 'stopped' && (
        <FetchResult id={panelId} state={state} onSelect={select} onClose={() => setPanel(null)} />
      )}
    </div>
  );
}

function LastFetch({ repo }: { repo: RepoInfo }) {
  const now = useNow(30_000);
  if (repo.remotes.length === 0) return <span>no remotes</span>;
  if (repo.fetchedAt === null) return <span>never fetched</span>;
  return <span title={`Last fetch: ${dateTime(repo.fetchedAt)}`}>fetched {longAge(repo.fetchedAt, now)}</span>;
}

/** How the last fetch in this tab went; a button that opens its result when there is one to read. */
function Outcome(props: { state: FetchState; open: boolean; panelId: string; onToggle(): void }) {
  const { state, open, panelId, onToggle } = props;
  const opener = (label: ReactNode, className?: string) => (
    <>
      {' · '}
      <button type="button" className={cx(LINK, className)} aria-expanded={open} aria-controls={panelId} onClick={onToggle}>
        {label}
      </button>
    </>
  );
  switch (state.status) {
    case 'done':
      return state.changes.length === 0 ? <span> · nothing new</span> : opener(plural(state.changes.length, 'change'), 'text-sky-700 dark:text-sky-300');
    case 'failed':
      return opener('fetch failed', 'text-red-700 dark:text-red-400');
    case 'stopped':
      return <span> · stopped</span>;
    default:
      return null;
  }
}

/** What the fetch changed, or why it failed. A changed ref's new commit is a click away. */
function FetchResult(props: {
  id: string;
  state: Extract<FetchState, { status: 'done' | 'failed' }>;
  onSelect(sha: string): void;
  onClose(): void;
}) {
  const { id, state, onSelect, onClose } = props;
  const groups = groupChanges(state.changes);
  const failed = state.status === 'failed';
  return (
    <div
      id={id}
      role="dialog"
      aria-label="Fetch result"
      className="absolute top-full right-0 z-40 mt-2 w-[28rem] max-w-[calc(100vw-2rem)] rounded border border-zinc-200 bg-[var(--page-bg)] p-3 text-xs shadow-lg dark:border-zinc-700"
    >
      <div className="mb-2 flex items-start gap-2">
        <h2 className={cx('flex-1 text-sm font-semibold', failed && 'text-red-700 dark:text-red-400')}>
          {failed ? 'Fetch failed' : `Fetched: ${plural(state.changes.length, 'change')}`}
        </h2>
        <button type="button" aria-label="Close" title="Close (Esc)" className="rounded px-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800" onClick={onClose}>
          ✕
        </button>
      </div>
      {failed && (
        <>
          <p className="font-mono break-words whitespace-pre-wrap text-red-800 dark:text-red-300" data-fetch-error>
            {state.message}
          </p>
          {state.hint && <p className="mt-2 text-zinc-600 dark:text-zinc-400">{state.hint}</p>}
          {state.changes.length > 0 && <p className="mt-3 font-medium">Changed before it failed:</p>}
        </>
      )}
      <ChangeList title="Updated" changes={groups.updated} onSelect={onSelect} />
      <ChangeList title="New" changes={groups.added} onSelect={onSelect} />
      <ChangeList title="Deleted" changes={groups.deleted} onSelect={onSelect} />
    </div>
  );
}

function ChangeList(props: { title: string; changes: readonly RefChange[]; onSelect(sha: string): void }) {
  const { title, changes, onSelect } = props;
  if (changes.length === 0) return null;
  return (
    <section className="mt-2" aria-label={title}>
      <h3 className="mb-0.5 text-[11px] font-medium tracking-wide text-muted uppercase">{title}</h3>
      <ul className="max-h-48 overflow-auto">
        {changes.map((change) => {
          const label = (
            <>
              <span className="min-w-0 truncate font-mono">{change.name}</span>
              {change.kind !== 'remote' && <span className="shrink-0 text-muted">{change.kind === 'tag' ? 'tag' : 'local'}</span>}
              <span className="ml-auto shrink-0 font-mono text-muted">
                {change.from && change.to
                  ? `${shortSha(change.from)} → ${shortSha(change.to)}`
                  : change.to
                    ? shortSha(change.to)
                    : `was ${shortSha(change.from!)}`}
              </span>
            </>
          );
          return (
            <li key={`${change.kind}:${change.name}`}>
              {change.to ? (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  title={`Select ${shortSha(change.to)}`}
                  onClick={() => onSelect(change.to!)}
                >
                  {label}
                </button>
              ) : (
                <div className="flex items-center gap-2 px-1 py-0.5 text-muted">{label}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * PLAN §5 Refresh: asks whether refs or HEAD moved (work in a terminal or an IDE) and reloads the
 * history at once when they did, without the banner's detour.
 */
function RefreshButton({ repoId, disabled }: { repoId: string; disabled: boolean }) {
  const client = useQueryClient();
  const [state, setState] = useState<'idle' | 'busy' | 'fresh'>('idle');
  useEffect(() => {
    if (state !== 'fresh') return;
    const timer = window.setTimeout(() => setState('idle'), 2_000);
    return () => window.clearTimeout(timer);
  }, [state]);

  const refresh = async () => {
    setState('busy');
    const result = await checkSnapshot(repoId);
    if (result === 'unchanged') {
      void client.invalidateQueries({ queryKey: ['repo', repoId] }); // a fetch elsewhere may have brought nothing new
      void client.invalidateQueries({ queryKey: changesKey(repoId) }); // files change without any ref moving
      setState('fresh');
    } else {
      await reloadRepo(client, repoId);
      setState('idle');
    }
  };

  return (
    <button
      type="button"
      className={BUTTON}
      disabled={disabled || state === 'busy'}
      title="Look for new commits, branches and tags (from a terminal or an IDE) and reload if anything moved; read the uncommitted changes again"
      onClick={() => void refresh()}
    >
      {state === 'busy' ? 'Refreshing…' : state === 'fresh' ? 'Up to date' : 'Refresh'}
    </button>
  );
}
