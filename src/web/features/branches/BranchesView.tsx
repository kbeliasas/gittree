import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { getRouteApi, Link } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useRef } from 'react';

import { DEFAULT_STALENESS } from '../../../shared/api.ts';
import { Segmented, Toggle } from '../../components/Controls.tsx';
import { errorMessage, ViewMessage } from '../../components/Screens.tsx';
import type { GraphModel } from '../../graph/model.ts';
import { cx } from '../../lib/cx.ts';
import { numberFormat, plural } from '../../lib/format.ts';
import { jiraMatcher } from '../../lib/jira.ts';
import { repoInfoQuery, settingsQuery } from '../../lib/queries.ts';
import { useNow } from '../../lib/useNow.ts';
import { setShownSnapshot } from '../repo/freshness.ts';
import { ageTitleOf, historySearchFor } from './BranchParts.tsx';
import { BranchPanel } from './BranchPanel.tsx';
import { BranchTable, type BranchEntry } from './BranchTable.tsx';
import { flagsOf, type BranchesSearch } from './search.ts';
import { FLAGS, hasFlag, matchesFilter, sortRows, statusOf, type BranchFilter, type Flag, type SortKey } from './status.ts';
import { useBranches, type Branches } from './useBranches.ts';

const route = getRouteApi('/r/$repoId/branches');

/** PLAN §4 Branches: which branches can go — stale, merged, upstream gone — with the commands that delete them. */
export function BranchesView() {
  const { repoId } = route.useParams();
  const { data: repo } = useSuspenseQuery(repoInfoQuery(repoId));
  const { data, error } = useBranches(repoId, repo.remotes);
  // What the page shows, for the "history changed" banner.
  const shownSnapshot = data?.model.payload.snapshot;
  useEffect(() => {
    if (shownSnapshot) setShownSnapshot(repoId, shownSnapshot);
  }, [repoId, shownSnapshot]);

  if (!data) {
    return error ? <ViewMessage title="Couldn’t load the branches">{errorMessage(error)}</ViewMessage> : <ViewMessage title="Loading branches…" />;
  }
  if (data.rows.length === 0) {
    return (
      <ViewMessage title="No branches">
        {data.model.count === 0 ? 'This repository has no commits yet.' : 'This repository has commits, but no branches point at them.'}
      </ViewMessage>
    );
  }
  return <BranchesPage repoId={repoId} branches={data} />;
}

const FLAG_LABEL: Record<Flag, { label: string; title: string }> = {
  stale: { label: 'Stale', title: 'Branches without commits for longer than the stale threshold' },
  merged: { label: 'Merged', title: 'Branches whose every commit is in the base branch' },
  gone: { label: 'Gone', title: 'Local branches whose upstream was deleted on the remote' },
};

function BranchesPage({ repoId, branches }: { repoId: string; branches: Branches }) {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const { model, rows, counting } = branches;
  const settings = useQuery(settingsQuery()).data;
  const staleness = settings?.staleness ?? DEFAULT_STALENESS;
  const projectKeys = settings?.jira.projectKeys;
  const jira = useMemo(() => ({ matcher: jiraMatcher(projectKeys ?? []), baseUrl: settings?.jira.baseUrl ?? null }), [projectKeys, settings?.jira.baseUrl]);
  const now = useNow(60_000);
  const tableRef = useRef<HTMLTableElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const baseName = model.payload.defaultBranch;

  const update = useCallback(
    (patch: BranchesSearch, replace = false) => {
      void navigate({ search: (previous) => cleanSearch({ ...previous, ...patch }), replace });
    },
    [navigate],
  );
  const select = useCallback((key: string | null, replace: boolean) => update({ sel: key ?? undefined }, replace), [update]);

  const entries = useMemo(
    (): BranchEntry[] =>
      rows.map((info) => {
        const status = statusOf(info, model, now, staleness);
        const last = model.commits[info.last]!;
        return {
          info,
          status,
          author: model.payload.authors[last.author]?.name ?? '',
          ageTitle: ageTitleOf(status, last.commitTime, now, staleness),
        };
      }),
    [rows, model, now, staleness],
  );

  const show = search.show ?? 'all';
  const flags = useMemo(() => flagsOf(search.status), [search.status]);
  const text = search.q ?? '';
  const sort: SortKey = search.sort ?? 'last';
  const reverse = search.rev === true;
  // Each status filter's count among the branches the other filters (Show, text) leave.
  const candidates = useMemo(() => {
    const filter: BranchFilter = { show, flags: new Set(), text };
    return entries.filter((entry) => !entry.info.isBase && matchesFilter(entry.info, entry.status, filter, entry.author));
  }, [entries, show, text]);
  const shown = useMemo(() => {
    const filter: BranchFilter = { show, flags, text };
    const kept = entries.filter((entry) => entry.info.isBase || matchesFilter(entry.info, entry.status, filter, entry.author));
    return sortRows(kept, sort, reverse, model);
  }, [entries, show, flags, text, sort, reverse, model]);
  const others = entries.filter((entry) => !entry.info.isBase).length;
  const shownOthers = shown.filter((entry) => !entry.info.isBase).length;
  const selected = shown.find((entry) => entry.info.key === search.sel) ?? null;

  // The table takes the keys right away (unless something else has the focus).
  useEffect(() => {
    if (document.activeElement === null || document.activeElement === document.body) tableRef.current?.focus({ preventScroll: true });
  }, []);

  const openInHistory = (entry: BranchEntry) =>
    void navigate({ to: '/r/$repoId/history', params: { repoId }, search: historySearchFor(entry.info, model) });

  return (
    <div className="flex min-h-0 flex-1 flex-col" aria-label="Branches">
      <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-zinc-200 px-3 py-1 text-xs dark:border-zinc-800">
        <span className="text-zinc-500 dark:text-zinc-400">Show</span>
        <Segmented
          label="Branches to list"
          value={show}
          options={[
            { value: 'local', label: 'Local', title: 'Local branches (with the remote branch each tracks)' },
            { value: 'remote', label: 'Remote', title: 'Remote branches, tracked or not' },
            { value: 'all', label: 'All', title: 'Every branch' },
          ]}
          onChange={(value) => update({ show: value === 'all' ? undefined : value })}
        />
        <div role="group" aria-label="Status filters" className="flex items-center gap-1.5">
          {FLAGS.map((flag) => (
            <Toggle
              key={flag}
              on={flags.has(flag)}
              title={`${FLAG_LABEL[flag].title}. With several on, branches with any of them.`}
              onChange={(on) => {
                const next = new Set(flags);
                if (on) next.add(flag);
                else next.delete(flag);
                update({ status: FLAGS.filter((f) => next.has(f)).join(' ') || undefined });
              }}
            >
              {FLAG_LABEL[flag].label}{' '}
              <span className="tabular-nums opacity-70" data-flag-count={flag}>
                {counting && flag === 'merged' ? '…' : candidates.filter((entry) => hasFlag(entry.status, flag)).length}
              </span>
            </Toggle>
          ))}
        </div>
        <input
          ref={filterRef}
          type="search"
          aria-label="Filter branches by name or author"
          placeholder="Filter by name or author (/)"
          spellCheck={false}
          className="w-56 rounded border border-zinc-300 bg-transparent px-2 py-0.5 outline-none focus:border-sky-500 dark:border-zinc-700"
          value={text}
          onChange={(event) => update({ q: event.target.value || undefined }, true)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' || event.key === 'Enter' || event.key === 'ArrowDown') {
              event.preventDefault();
              if (event.key === 'Escape' && text !== '') update({ q: undefined }, true);
              else tableRef.current?.focus();
            }
          }}
        />
        <span className="ml-auto shrink-0 text-zinc-500 dark:text-zinc-400" data-branch-count>
          vs <strong className="font-medium text-zinc-700 dark:text-zinc-300">{baseName ?? 'no base branch'}</strong> ·{' '}
          <Link to="/r/$repoId/settings" params={{ repoId }} className="hover:underline" title="Change the thresholds in Settings">
            aging after {staleness.agingAfterDays}d, stale after {staleness.staleAfterDays}d
          </Link>{' '}
          · {shownOthers < others && `${numberFormat.format(shownOthers)} of `}
          {plural(others, 'branch', 'branches')}
        </span>
      </div>
      {model.truncated && (
        <p className="border-b border-zinc-200 px-3 py-1 text-xs text-amber-700 dark:border-zinc-800 dark:text-amber-400">
          Only the newest {numberFormat.format(model.count)} commits are loaded: counts don’t include older ones, and branches that point at older commits
          aren’t listed.
        </p>
      )}
      <div className="flex min-h-0 flex-1">
        <BranchTable
          repoId={repoId}
          model={model}
          entries={shown}
          baseName={baseName}
          selected={selected?.info.key ?? null}
          sort={sort}
          reverse={reverse}
          counting={counting}
          now={now}
          jira={jira}
          tableRef={tableRef}
          onSort={(key) => update(key === sort ? { rev: reverse ? undefined : true } : { sort: key === 'last' ? undefined : key, rev: undefined })}
          onSelect={select}
          onOpen={openInHistory}
          onFind={() => filterRef.current?.focus()}
        />
        <aside aria-label="Branch details" className="w-[clamp(16rem,30%,22rem)] shrink-0 overflow-auto border-l border-zinc-200 dark:border-zinc-800">
          {selected ? (
            <BranchPanel repoId={repoId} model={model} baseName={baseName} counting={counting} now={now} jira={jira} entry={selected} />
          ) : (
            <Summary entries={entries} model={model} counting={counting} baseName={baseName} />
          )}
        </aside>
      </div>
    </div>
  );
}

/** With no branch selected: how many are active, aging, stale, merged and gone. */
function Summary({ entries, model, counting, baseName }: { entries: readonly BranchEntry[]; model: GraphModel; counting: boolean; baseName: string | null }) {
  const others = entries.filter((entry) => !entry.info.isBase);
  const count = (test: (entry: BranchEntry) => boolean) => others.filter(test).length;
  const lines: Array<[string, number | string, string]> = [
    ['Active', count((e) => e.status.age === 'active'), 'text-emerald-700 dark:text-emerald-400'],
    ['Aging', count((e) => e.status.age === 'aging'), 'text-amber-700 dark:text-amber-400'],
    ['Stale', count((e) => e.status.age === 'stale'), 'text-rose-700 dark:text-rose-400'],
    ['Merged', counting ? '…' : count((e) => e.status.merged), 'text-sky-700 dark:text-sky-400'],
    ['Upstream gone', count((e) => e.status.gone), 'text-violet-700 dark:text-violet-400'],
  ];
  return (
    <div className="flex flex-col gap-3 p-4 text-sm" data-branch-summary>
      <h2 className="font-semibold">
        {plural(others.length, 'branch', 'branches')} besides {baseName ?? 'the base branch'}
      </h2>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
        {lines.map(([label, value, tone]) => (
          <div key={label} className="contents">
            <dt className="text-zinc-600 dark:text-zinc-400">{label}</dt>
            <dd className={cx('text-right tabular-nums', typeof value === 'number' && value > 0 && tone)}>{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        Select a branch for its details and the commands that delete it. gittree only copies them: it never deletes branches. Click a name to
        focus the branch in History.
      </p>
      {model.payload.head.branch === null && <p className="text-xs text-zinc-500 dark:text-zinc-400">HEAD is detached.</p>}
    </div>
  );
}

/** Drops empty values so they don't linger in the URL. */
function cleanSearch(search: BranchesSearch): BranchesSearch {
  const clean: BranchesSearch = {};
  for (const [key, value] of Object.entries(search) as Array<[keyof BranchesSearch, unknown]>) {
    if (value !== undefined && value !== '') (clean as Record<string, unknown>)[key] = value;
  }
  return clean;
}
