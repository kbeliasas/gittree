import { Link } from '@tanstack/react-router';
import { useId, useMemo, useState } from 'react';

import type { HotspotNode, StatsPayload } from '../../../shared/api.ts';
import { Segmented } from '../../components/Controls.tsx';
import { cx } from '../../lib/cx.ts';
import { numberFormat, plural } from '../../lib/format.ts';
import { CARD, CardHeader } from './charts.tsx';
import { childrenOf, fileList, measureOf, ownersOf, treeRows, type HotspotSort, type TreeRow } from './hotspots.ts';
import { historyFor } from './links.ts';
import type { Span } from './range.ts';

/** Files listed at first, and added by "Show more". */
const PAGE = 25;

interface HotspotsProps {
  repoId: string;
  stats: StatsPayload;
  span: Span;
  view: 'list' | 'tree';
  sort: HotspotSort;
  onView(view: 'list' | 'tree'): void;
  onSort(sort: HotspotSort): void;
}

/**
 * PLAN §8 "File hotspots" (M7 part 2, the user's picks): the busiest files as a sortable list, or a
 * folder tree where folders roll up what changed inside them; per row its commits, lines added and
 * removed, a bar, and who changed it most. Renamed files count under their name at the branch's tip;
 * files that aren't there any more aren't listed. A name opens its commits in History (`path:`, every
 * name the file had); Files opens its whole history and blame.
 */
export function HotspotsCard({ repoId, stats, span, view, sort: wanted, onView, onSort }: HotspotsProps) {
  const id = useId();
  const { hotspots } = stats;
  const lines = !stats.contentsMissing;
  const sort: HotspotSort = !lines && wanted === 'lines' ? 'commits' : wanted;
  const barSort: HotspotSort = sort === 'name' ? 'commits' : sort;
  const files = useMemo(() => fileList(hotspots, sort), [hotspots, sort]);
  const children = useMemo(() => childrenOf(hotspots, sort), [hotspots, sort]);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [limit, setLimit] = useState(PAGE);
  const rows: TreeRow[] = view === 'tree' ? treeRows(children, open) : files.slice(0, limit).map((node) => ({ node, depth: 0, open: false }));
  // One scale per view: the busiest file, or the busiest of the top folder's entries.
  const max = Math.max(1, ...(view === 'tree' ? (children.get('') ?? []) : files).map((node) => measureOf(node, barSort)));
  const range = stats.since !== null && stats.until !== null ? { from: span.from, to: span.to } : {};
  const folders = hotspots.nodes.filter((node) => node.folder && node.path !== '').length;
  const toggle = (path: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  return (
    <section aria-labelledby={id} className={CARD} data-stats-card="hotspots">
      <CardHeader id={id} title="File hotspots" detail={`${plural(files.length, 'file')} changed${folders > 0 ? ` in ${plural(folders, 'folder')}` : ''}, as named on ${hotspotsBase(stats)}`}>
        <Segmented
          label="Show files"
          value={view}
          options={[
            { value: 'list', label: 'List', title: 'The busiest files first' },
            { value: 'tree', label: 'Folders', title: 'Folders with what changed inside them; open one for its files' },
          ]}
          onChange={onView}
        />
      </CardHeader>
      <Notes stats={stats} />
      {rows.length === 0 ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">No files to list: the commits changed only excluded paths, or files that aren’t there any more.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] table-fixed text-left text-xs" data-hotspots={view}>
            {/* The name takes what the numbers leave. */}
            <colgroup>
              <col />
              <col className="w-20" />
              <col className="w-28" />
              <col className="w-36" />
              <col className="w-[28%]" />
              <col className="w-12" />
            </colgroup>
            <thead className="text-zinc-500 dark:text-zinc-400">
              <tr>
                <SortHeader label={view === 'tree' ? 'Folder or file' : 'File'} sort="name" current={sort} onSort={onSort} />
                <SortHeader label="Commits" sort="commits" current={sort} onSort={onSort} align="right" />
                <SortHeader label="Lines changed" sort="lines" current={sort} onSort={onSort} align="right" disabled={!lines} />
                <th className="py-1 font-medium">
                  <span className="sr-only">{barSort === 'lines' ? 'Lines changed' : 'Commits'}, as a bar</span>
                </th>
                <th className="py-1 pl-3 font-medium">Changed most by</th>
                <th className="py-1 font-medium">
                  <span className="sr-only">Files view</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <HotspotRow
                  key={row.node.path}
                  repoId={repoId}
                  stats={stats}
                  row={row}
                  tree={view === 'tree'}
                  sort={sort}
                  barSort={barSort}
                  max={max}
                  lines={lines}
                  range={range}
                  onToggle={toggle}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {view === 'list' && files.length > limit && (
        <button type="button" className="self-start text-xs text-sky-700 hover:underline dark:text-sky-300" onClick={() => setLimit(limit + PAGE)}>
          Show {Math.min(PAGE, files.length - limit)} more ({numberFormat.format(files.length - limit)} not shown)
        </button>
      )}
    </section>
  );
}

function SortHeader(props: { label: string; sort: HotspotSort; current: HotspotSort; onSort(sort: HotspotSort): void; align?: 'right'; disabled?: boolean }) {
  const { label, sort, current, onSort, align, disabled } = props;
  const active = sort === current;
  return (
    <th className={cx('py-1 font-medium', align === 'right' ? 'pr-3 text-right' : 'pr-3')} aria-sort={active ? (sort === 'name' ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        disabled={disabled}
        className={cx('hover:text-zinc-900 disabled:opacity-50 dark:hover:text-zinc-100', active && 'font-semibold text-zinc-900 dark:text-zinc-100')}
        title={disabled ? 'Line counts aren’t known here' : sort === 'name' ? 'In order of their names' : `Most ${label.toLowerCase()} first`}
        onClick={() => onSort(sort)}
      >
        {label}
        {active && (sort === 'name' ? ' ↑' : ' ↓')}
      </button>
    </th>
  );
}

interface RowProps {
  repoId: string;
  stats: StatsPayload;
  row: TreeRow;
  tree: boolean;
  sort: HotspotSort;
  barSort: HotspotSort;
  max: number;
  lines: boolean;
  range: { from?: number; to?: number };
  onToggle(path: string): void;
}

function HotspotRow({ repoId, stats, row, tree, sort, barSort, max, lines, range, onToggle }: RowProps) {
  const { node, depth, open } = row;
  const slash = node.path.lastIndexOf('/');
  const name = node.path.slice(slash + 1);
  const { owners, more } = ownersOf(node, sort);
  const people = owners.map((owner) => `${stats.authors[owner.author]?.name ?? '?'} ${percent(owner.share)}`);
  const history = historyFor(stats, { paths: [node.path, ...(node.names ?? [])], ...range });
  return (
    <tr className="border-t border-zinc-100 dark:border-zinc-900" data-hotspot={node.path} aria-level={tree ? depth + 1 : undefined}>
      <td className="py-1 pr-3" style={tree ? { paddingLeft: depth * 16 } : undefined}>
        <div className="flex min-w-0 items-center gap-1">
          {tree && (
            <span className="w-4 shrink-0 text-center">
              {node.folder && (
                <button
                  type="button"
                  aria-expanded={open}
                  aria-label={`${open ? 'Close' : 'Open'} ${node.path}`}
                  className="text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
                  onClick={() => onToggle(node.path)}
                >
                  {open ? '▾' : '▸'}
                </button>
              )}
            </span>
          )}
          <Link
            to="/r/$repoId/history"
            params={{ repoId }}
            search={history}
            className="min-w-0 truncate hover:underline"
            title={`${node.path}${node.folder ? '/' : ''}: its commits in History${node.names ? ` (also as ${node.names.join(', ')})` : ''}`}
          >
            {tree ? (
              <>
                {name}
                {node.folder && '/'}
              </>
            ) : (
              <>
                {slash !== -1 && <span className="text-zinc-500 dark:text-zinc-400">{node.path.slice(0, slash + 1)}</span>}
                {name}
              </>
            )}
          </Link>
        </div>
      </td>
      <td className="py-1 pr-3 text-right tabular-nums" data-commits>
        {numberFormat.format(node.commits)}
      </td>
      <td className="py-1 pr-3 text-right whitespace-nowrap tabular-nums" data-lines>
        {lines ? (
          <>
            <span className="text-emerald-700 dark:text-emerald-400">+{numberFormat.format(node.additions)}</span>{' '}
            <span className="text-red-700 dark:text-red-400">−{numberFormat.format(node.deletions)}</span>
          </>
        ) : (
          '—'
        )}
      </td>
      <td className="py-1" aria-hidden="true">
        <Bar node={node} sort={barSort} max={max} />
      </td>
      <td className="py-1 pl-3 text-zinc-600 dark:text-zinc-300" data-owners title={people.join(', ')}>
        <div className="truncate">
          {people.join(' · ')}
          {more > 0 && <span className="text-zinc-500 dark:text-zinc-400"> · {plural(more, 'other')}</span>}
        </div>
      </td>
      <td className="py-1 pl-3 text-right">
        <Link
          to="/r/$repoId/files"
          params={{ repoId }}
          search={{ path: node.path, ...(stats.hotspots.at ? { at: stats.hotspots.at } : {}) }}
          className="text-sky-700 hover:underline dark:text-sky-300"
          title={`${node.path}: its whole history${node.folder ? '' : ' and blame'} in the Files view`}
        >
          Files
        </Link>
      </td>
    </tr>
  );
}

/** A thin bar: commits in one hue, or lines added and removed side by side. */
function Bar({ node, sort, max }: { node: HotspotNode; sort: HotspotSort; max: number }) {
  const width = (value: number) => `${(value / max) * 100}%`;
  return (
    <div className="flex h-2 w-32 gap-0.5">
      {sort === 'lines' ? (
        <>
          {node.additions > 0 && <span className="rounded-full" style={{ width: width(node.additions), background: 'var(--chart-added)' }} />}
          {node.deletions > 0 && <span className="rounded-full" style={{ width: width(node.deletions), background: 'var(--chart-removed)' }} />}
        </>
      ) : (
        <span className="rounded-full" style={{ width: width(node.commits), background: 'var(--chart-commits)' }} />
      )}
    </div>
  );
}

/** What the list leaves out, and why. */
function Notes({ stats }: { stats: StatsPayload }) {
  const { deleted, truncated } = stats.hotspots;
  const notes: string[] = [];
  if (deleted.files > 0) {
    notes.push(
      `${plural(deleted.files, 'file')} that ${deleted.files === 1 ? 'isn’t' : 'aren’t'} on ${hotspotsBase(stats)} any more ${deleted.files === 1 ? 'is' : 'are'} left out (${plural(deleted.commits, 'commit')}${stats.contentsMissing ? '' : `, +${numberFormat.format(deleted.additions)} −${numberFormat.format(deleted.deletions)} lines`}).`,
    );
  }
  if (truncated) notes.push('Only the busiest files are listed; folders count them all.');
  if (stats.contentsMissing) notes.push('Line counts aren’t known: renames aren’t followed either.');
  if (notes.length === 0) return null;
  return (
    <div className="text-xs text-zinc-500 dark:text-zinc-400" data-hotspot-notes>
      {notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
    </div>
  );
}

/** The branch whose files are listed: the stats' ref, or with every ref the default branch. */
function hotspotsBase(stats: StatsPayload): string {
  return stats.ref ?? stats.habits?.branch ?? stats.defaultBranch ?? 'HEAD';
}

function percent(share: number): string {
  return `${Math.round(share * 100)}%`;
}
