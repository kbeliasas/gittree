import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { getRouteApi, Link } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useRef } from 'react';

import { DEFAULT_STALENESS, type RepoInfo } from '../../../shared/api.ts';
import { Segmented, Toggle } from '../../components/Controls.tsx';
import { errorMessage, ViewMessage } from '../../components/Screens.tsx';
import type { GraphModel } from '../../graph/model.ts';
import { cx } from '../../lib/cx.ts';
import { numberFormat, plural } from '../../lib/format.ts';
import { jiraMatcher } from '../../lib/jira.ts';
import { repoInfoQuery, settingsQuery } from '../../lib/queries.ts';
import { useNow } from '../../lib/useNow.ts';
import { setShownSnapshot } from '../repo/freshness.ts';
import { ageTitleOf, hintText, historySearchFor } from './BranchParts.tsx';
import { BranchPanel, PickedSection } from './BranchPanel.tsx';
import { BranchTable, isPickable, type BranchEntry } from './BranchTable.tsx';
import { rowChecks } from './hints.ts';
import { flagsOf, picksOf, type BranchesSearch } from './search.ts';
import { FLAGS, hasFlag, matchesFilter, sortRows, statusOf, type BranchFilter, type Flag, type SortKey } from './status.ts';
import type { BranchInfo } from './rows.ts';
import { useBranches, type Branches } from './useBranches.ts';

const route = getRouteApi('/r/$repoId/branches');

/** PLAN §4 Branches: which branches can go — stale, merged, upstream gone — with the commands that delete them. */
export function BranchesView() {
  const { repoId } = route.useParams();
  const { data: repo } = useSuspenseQuery(repoInfoQuery(repoId));
  const base = route.useSearch({ select: (search) => search.base });
  const { data, error } = useBranches(repoId, repo.remotes, base);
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
  return <BranchesPage repoId={repoId} repo={repo} branches={data} />;
}

const FLAG_LABEL: Record<Flag, { label: string; title: string }> = {
  stale: { label: 'Stale', title: 'Branches without commits for longer than the stale threshold' },
  merged: { label: 'Merged', title: 'Branches whose every commit is in the base branch' },
  maybe: { label: 'Maybe merged', title: 'Branches whose commits are in the base branch as rebased or cherry-picked copies, squash-merged ones, and ones that change nothing' },
  gone: { label: 'Gone', title: 'Local branches whose upstream was deleted on the remote' },
};

function BranchesPage({ repoId, repo, branches }: { repoId: string; repo: RepoInfo; branches: Branches }) {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const { model, rows, counting, checks } = branches;
  const settings = useQuery(settingsQuery()).data;
  const staleness = settings?.staleness ?? DEFAULT_STALENESS;
  const projectKeys = settings?.jira.projectKeys;
  const jira = useMemo(() => ({ matcher: jiraMatcher(projectKeys ?? []), baseUrl: settings?.jira.baseUrl ?? null }), [projectKeys, settings?.jira.baseUrl]);
  const now = useNow(60_000);
  const tableRef = useRef<HTMLTableElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const baseRow = rows.find((row) => row.isBase);
  const baseName = baseRow ? (baseRow.local?.name ?? baseRow.remote!.name) : null;
  const checking = checks.data === undefined && !checks.error;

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
        const rowCheck = rowChecks(info, model, checks);
        const status = statusOf(info, model, now, staleness, rowCheck);
        const last = model.commits[info.last]!;
        const hint = rowCheck.state === 'checked' ? rowCheck.hint : null;
        return {
          info,
          status,
          author: model.payload.authors[last.author]?.name ?? '',
          ageTitle: ageTitleOf(status, last.commitTime, now, staleness),
          checks: rowCheck,
          maybeTitle: hint ? `Maybe merged: ${hintText(hint, baseName ?? 'the base branch')}` : undefined,
        };
      }),
    [rows, model, now, staleness, checks, baseName],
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
  const pickKeys = useMemo(() => picksOf(search.pick), [search.pick]);
  const picked = useMemo(() => entries.filter((entry) => isPickable(entry) && pickKeys.has(entry.info.key)), [entries, pickKeys]);
  const pick = useCallback(
    (keys: readonly string[], on: boolean) => {
      const next = new Set(pickKeys);
      for (const key of keys) {
        if (on) next.add(key);
        else next.delete(key);
      }
      update({ pick: [...next].join(' ') || undefined }, true);
    },
    [pickKeys, update],
  );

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
                {(counting && flag === 'merged') || (checking && flag === 'maybe') ? '…' : candidates.filter((entry) => hasFlag(entry.status, flag)).length}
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
        <span className="ml-auto flex shrink-0 items-center gap-1 text-zinc-500 dark:text-zinc-400" data-branch-count>
          <label className="flex items-center gap-1" title="The branch the others are compared with: ahead/behind, merged, delete commands">
            vs
            <select
              aria-label="Compare with"
              className="max-w-48 rounded border border-zinc-300 bg-[var(--page-bg)] px-1 py-0.5 font-medium text-zinc-800 dark:border-zinc-700 dark:text-zinc-200"
              value={baseRow?.key ?? ''}
              onChange={(event) => update({ base: event.target.value === model.payload.defaultBranch ? undefined : event.target.value, pick: undefined })}
            >
              {baseOptions(rows, model.payload.defaultBranch).map((option) => (
                <option key={option.key} value={option.key}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          {checking && <span data-checking>· checking merges…</span>}
          <span>·</span>
          <Link to="/r/$repoId/settings" params={{ repoId }} className="hover:underline" title="Change the thresholds in Settings">
            aging after {staleness.agingAfterDays}d, stale after {staleness.staleAfterDays}d
          </Link>{' '}
          · {shownOthers < others && `${numberFormat.format(shownOthers)} of `}
          {plural(others, 'branch', 'branches')}
        </span>
      </div>
      {search.base !== undefined && baseRow?.key !== search.base && (
        <p className="border-b border-zinc-200 px-3 py-1 text-xs text-amber-700 dark:border-zinc-800 dark:text-amber-400">
          There is no branch {search.base} (any more): comparing with {baseName ?? 'the default branch'}.
        </p>
      )}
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
          picks={pickKeys}
          sort={sort}
          reverse={reverse}
          counting={counting}
          now={now}
          jira={jira}
          tableRef={tableRef}
          onSort={(key) => update(key === sort ? { rev: reverse ? undefined : true } : { sort: key === 'last' ? undefined : key, rev: undefined })}
          onSelect={select}
          onPick={pick}
          onOpen={openInHistory}
          onFind={() => filterRef.current?.focus()}
        />
        <aside aria-label="Branch details" className="w-[clamp(16rem,30%,22rem)] shrink-0 overflow-auto border-l border-zinc-200 dark:border-zinc-800">
          {picked.length > 0 && !counting && (
            <PickedSection entries={picked} base={baseName ?? 'the base branch'} onClear={() => update({ pick: undefined }, true)} />
          )}
          {selected ? (
            <BranchPanel repoId={repoId} model={model} baseName={baseName} counting={counting} now={now} jira={jira} web={repo.web} entry={selected} />
          ) : (
            <Summary entries={entries} model={model} counting={counting} checking={checking} baseName={baseName} />
          )}
        </aside>
      </div>
    </div>
  );
}

/** With no branch selected: how many are active, aging, stale, merged, maybe merged and gone. */
function Summary(props: { entries: readonly BranchEntry[]; model: GraphModel; counting: boolean; checking: boolean; baseName: string | null }) {
  const { entries, model, counting, checking, baseName } = props;
  const others = entries.filter((entry) => !entry.info.isBase);
  const count = (test: (entry: BranchEntry) => boolean) => others.filter(test).length;
  const lines: Array<[string, number | string, string]> = [
    ['Active', count((e) => e.status.age === 'active'), 'text-emerald-700 dark:text-emerald-400'],
    ['Aging', count((e) => e.status.age === 'aging'), 'text-amber-700 dark:text-amber-400'],
    ['Stale', count((e) => e.status.age === 'stale'), 'text-rose-700 dark:text-rose-400'],
    ['Merged', counting ? '…' : count((e) => e.status.merged), 'text-sky-700 dark:text-sky-400'],
    ['Maybe merged', counting || checking ? '…' : count((e) => e.status.maybe), 'text-sky-700 dark:text-sky-400'],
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
        Select a branch for its details and the commands that delete it, or pick several (Space, or their boxes) to delete them together.
        gittree only copies the commands: it never deletes branches. Click a name to focus the branch in History.
      </p>
      {model.payload.head.branch === null && <p className="text-xs text-zinc-500 dark:text-zinc-400">HEAD is detached.</p>}
    </div>
  );
}

/** The branches to compare with: the default branch first, then local branches, then remote ones. */
function baseOptions(rows: readonly BranchInfo[], defaultBranch: string | null): Array<{ key: string; label: string }> {
  const rank = (row: BranchInfo) => (row.isDefault ? 0 : row.local ? 1 : 2);
  return [...rows]
    .sort((a, b) => rank(a) - rank(b) || a.key.localeCompare(b.key))
    .map((row) => ({ key: row.key, label: row.isDefault && defaultBranch !== null ? `${row.key} (default)` : row.key }));
}

/** Drops empty values so they don't linger in the URL. */
function cleanSearch(search: BranchesSearch): BranchesSearch {
  const clean: BranchesSearch = {};
  for (const [key, value] of Object.entries(search) as Array<[keyof BranchesSearch, unknown]>) {
    if (value !== undefined && value !== '') (clean as Record<string, unknown>)[key] = value;
  }
  return clean;
}
