import { Link } from '@tanstack/react-router';
import { memo, useEffect, type KeyboardEvent, type RefObject } from 'react';

import type { GraphModel } from '../../graph/model.ts';
import { cx } from '../../lib/cx.ts';
import { dateTime, plural, shortAge, shortSha } from '../../lib/format.ts';
import type { JiraMatcher } from '../../lib/jira.ts';
import { historySearchFor, JiraKeys, StatusChips, upstreamLabel } from './BranchParts.tsx';
import type { Sortable, SortKey } from './status.ts';

export interface BranchEntry extends Sortable {
  /** Whether the age chip's title can say what the thresholds are. */
  ageTitle: string;
}

interface Column {
  key: SortKey;
  label: string;
  title: string;
  /** The column's natural order, as `aria-sort` names it. */
  natural: 'ascending' | 'descending' | 'other';
  className: string;
}

interface BranchTableProps {
  repoId: string;
  model: GraphModel;
  entries: readonly BranchEntry[];
  /** The base branch's name, for the "vs main" column. */
  baseName: string | null;
  selected: string | null;
  sort: SortKey;
  reverse: boolean;
  counting: boolean;
  now: number;
  jira: { matcher: JiraMatcher; baseUrl: string | null };
  tableRef: RefObject<HTMLTableElement | null>;
  onSort(key: SortKey): void;
  /** Clicks add a Back entry; stepping with the keys replaces it. */
  onSelect(key: string | null, replace: boolean): void;
  /** Enter: the selected branch in History. */
  onOpen(entry: BranchEntry): void;
  /** `/`: the filter field. */
  onFind(): void;
}

/** PLAN §4 Branches: one row per branch, sortable columns; ↑/↓ (j/k) select, Enter shows it in History. */
export function BranchTable(props: BranchTableProps) {
  const { repoId, model, entries, baseName, selected, sort, reverse, counting, now, jira, tableRef, onSort, onSelect, onOpen, onFind } = props;
  const index = entries.findIndex((entry) => entry.info.key === selected);

  useEffect(() => {
    if (index >= 0) document.getElementById(`branch-row-${index}`)?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  const columns: Column[] = [
    { key: 'name', label: 'Branch', title: 'Sort by name', natural: 'ascending', className: '' },
    { key: 'last', label: 'Last', title: 'Sort by the last commit, newest first', natural: 'descending', className: 'w-14' },
    { key: 'author', label: 'By', title: 'Sort by who made the last commit', natural: 'ascending', className: 'hidden w-32 @4xl:table-cell' },
    {
      key: 'ahead',
      label: `vs ${baseName ?? 'base'}`,
      title: `Commits ahead of ${baseName ?? 'the base branch'} / behind it; sort by ahead, most first`,
      natural: 'descending',
      className: 'w-24',
    },
    { key: 'merged', label: 'Merged', title: 'Sort merged branches first, most recently merged first', natural: 'other', className: 'w-16' },
    { key: 'upstream', label: 'Upstream', title: 'Sort by upstream state: gone and out of sync first', natural: 'other', className: 'w-20' },
    { key: 'forked', label: 'Forked', title: 'Sort by fork point, newest first', natural: 'descending', className: 'hidden w-14 @3xl:table-cell' },
    { key: 'status', label: 'Status', title: 'Sort cleanup candidates first: merged, gone, stale, aging, active', natural: 'other', className: 'w-36' },
  ];

  const onKeyDown = (event: KeyboardEvent<HTMLTableElement>) => {
    // A focused link or header button handles its own keys.
    if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey) return;
    const move = (to: number) => {
      event.preventDefault();
      const entry = entries[Math.max(0, Math.min(entries.length - 1, to))];
      if (entry) onSelect(entry.info.key, true);
    };
    switch (event.key) {
      case 'ArrowDown':
      case 'j':
        move(index + 1);
        break;
      case 'ArrowUp':
      case 'k':
        move(index < 0 ? 0 : index - 1);
        break;
      case 'Home':
        move(0);
        break;
      case 'End':
        move(entries.length - 1);
        break;
      case 'Enter':
        if (index >= 0) {
          event.preventDefault();
          onOpen(entries[index]!);
        }
        break;
      case 'Escape':
        if (selected !== null) {
          event.preventDefault();
          onSelect(null, true);
        }
        break;
      case '/':
        event.preventDefault();
        onFind();
        break;
    }
  };

  return (
    <div className="@container min-h-0 min-w-0 flex-1 overflow-auto">
      <table
        ref={tableRef}
        role="grid"
        aria-label="Branches"
        aria-rowcount={entries.length + 1}
        aria-activedescendant={index >= 0 ? `branch-row-${index}` : undefined}
        tabIndex={0}
        className="w-full min-w-[40rem] table-fixed border-separate border-spacing-0 text-sm outline-none"
        onKeyDown={onKeyDown}
        data-branch-table
      >
        <thead className="sticky top-0 z-10 bg-[var(--page-bg)] text-left text-xs text-zinc-500 dark:text-zinc-400">
          <tr>
            {columns.map((column) => {
              const active = column.key === sort;
              const direction = column.natural === 'other' ? 'other' : reverse === (column.natural === 'ascending') ? 'descending' : 'ascending';
              const arrow = direction === 'ascending' || (direction === 'other' && reverse) ? '↑' : '↓';
              return (
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={active ? direction : 'none'}
                  className={cx('border-b border-zinc-200 px-2 py-1 font-medium first:pl-3 dark:border-zinc-800', column.className)}
                >
                  <button
                    type="button"
                    className={cx('flex items-center gap-1 hover:text-zinc-900 dark:hover:text-zinc-100', active && 'text-zinc-900 dark:text-zinc-100')}
                    title={active ? `${column.title} (click again to reverse)` : column.title}
                    onClick={() => onSort(column.key)}
                  >
                    {column.label}
                    {active && <span aria-hidden="true">{arrow}</span>}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {entries.map((entry, i) => (
            <BranchRowView
              key={entry.info.key}
              index={i}
              repoId={repoId}
              model={model}
              entry={entry}
              selected={i === index}
              counting={counting}
              now={now}
              jira={jira}
              onSelect={onSelect}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface RowProps {
  index: number;
  repoId: string;
  model: GraphModel;
  entry: BranchEntry;
  selected: boolean;
  counting: boolean;
  now: number;
  jira: BranchTableProps['jira'];
  onSelect(key: string, replace: boolean): void;
}

const CELL = 'truncate border-b border-zinc-100 px-2 first:pl-3 dark:border-zinc-900';
const MUTED = 'text-zinc-400 dark:text-zinc-500';

const BranchRowView = memo(function BranchRowView({ index, repoId, model, entry, selected, counting, now, jira, onSelect }: RowProps) {
  const { info, status, author, ageTitle } = entry;
  const last = model.commits[info.last]!;
  const { vs } = info;
  const pending = counting && !info.isBase;
  const upstream = upstreamLabel(info, counting);
  const mergedAt = vs && vs.merge >= 0 ? model.commits[vs.merge] : undefined;
  const forkedAt = vs && vs.fork >= 0 ? model.commits[vs.fork] : undefined;
  const remoteOnly = info.local === null && info.remote !== null;

  return (
    <tr
      id={`branch-row-${index}`}
      aria-selected={selected}
      data-branch={info.key}
      className={cx('h-8 cursor-default', selected ? 'bg-[var(--selected-bg)]' : 'hover:bg-zinc-50 dark:hover:bg-zinc-900/70')}
      onClick={() => onSelect(info.key, false)}
    >
      <td className={CELL}>
        <div className="flex min-w-0 items-center gap-1.5">
          <Link
            to="/r/$repoId/history"
            params={{ repoId }}
            search={historySearchFor(info, model)}
            className="min-w-12 truncate font-medium hover:underline"
            title={info.isBase ? 'Show its last commit in History' : 'Focus it in History'}
            onClick={(event) => event.stopPropagation()}
            data-branch-link
          >
            {remoteOnly ? (
              <>
                <span className="font-normal text-zinc-500 dark:text-zinc-400">{info.remote!.remote}/</span>
                {info.remote!.branch}
              </>
            ) : (
              info.key
            )}
          </Link>
          {info.local && info.remote && (
            <span className={cx('shrink-0 text-xs', MUTED)} title={`Also ${info.remote.name}`}>
              ⇅ {info.remote.remote}
            </span>
          )}
          {info.isHead && (
            <span className="shrink-0 rounded-full bg-sky-100 px-1.5 text-[11px] leading-[18px] text-sky-900 dark:bg-sky-950 dark:text-sky-200" title="Checked out">
              HEAD
            </span>
          )}
          {info.isBase && (
            <span className="shrink-0 rounded bg-zinc-100 px-1.5 text-[11px] leading-[18px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300" title="The default branch: the others are compared with it">
              default
            </span>
          )}
          <JiraKeys info={info} matcher={jira.matcher} baseUrl={jira.baseUrl} />
        </div>
      </td>
      <td className={cx(CELL, 'tabular-nums text-zinc-600 dark:text-zinc-400')} title={`${dateTime(last.commitTime)} · ${shortSha(last.sha)} ${last.subject}`}>
        {shortAge(last.commitTime, now)}
      </td>
      <td className={cx(CELL, 'hidden text-zinc-600 @4xl:table-cell dark:text-zinc-400')} title={author}>
        {author}
      </td>
      <td className={cx(CELL, 'tabular-nums')} data-vs>
        {info.isBase ? (
          <span className={MUTED}>—</span>
        ) : pending ? (
          <span className={MUTED}>…</span>
        ) : !vs ? (
          <span className={MUTED} title="The default branch isn’t in the loaded history">
            —
          </span>
        ) : (
          <span title={`${plural(vs.ahead, 'commit')} not in the base branch · ${plural(vs.behind, 'commit')} of it not in this branch`}>
            <span className={vs.ahead > 0 ? 'text-emerald-700 dark:text-emerald-400' : MUTED}>+{vs.ahead}</span>
            <span className={MUTED}> / </span>
            <span className={vs.behind > 0 ? 'text-zinc-700 dark:text-zinc-300' : MUTED}>−{vs.behind}</span>
          </span>
        )}
      </td>
      <td className={cx(CELL, 'tabular-nums')} data-merged-cell>
        {info.isBase || pending || !vs ? (
          <span className={MUTED}>{pending ? '…' : '—'}</span>
        ) : !status.merged ? (
          <span className={MUTED}>no</span>
        ) : mergedAt ? (
          <span title={`Merged in ${shortSha(mergedAt.sha)} (${mergedAt.subject}), ${dateTime(mergedAt.commitTime)}`}>{shortAge(mergedAt.commitTime, now)}</span>
        ) : (
          <span title="Its commits are on the base branch’s own line">yes</span>
        )}
      </td>
      <td className={cx(CELL, upstream.text === 'gone' && 'text-violet-700 dark:text-violet-400', /^(none|—|in sync)$/.test(upstream.text) && MUTED)} title={upstream.title} data-upstream>
        {upstream.text}
      </td>
      <td
        className={cx(CELL, 'hidden tabular-nums text-zinc-600 @3xl:table-cell dark:text-zinc-400')}
        title={forkedAt ? `Forked from ${shortSha(forkedAt.sha)} (${forkedAt.subject}), ${dateTime(forkedAt.commitTime)}` : undefined}
      >
        {forkedAt ? shortAge(forkedAt.commitTime, now) : <span className={MUTED}>—</span>}
      </td>
      <td className={CELL}>{!info.isBase && <StatusChips status={status} ageTitle={ageTitle} />}</td>
    </tr>
  );
});
