import { useVirtualizer } from '@tanstack/react-virtual';
import { memo, useLayoutEffect, useMemo, useRef, type CSSProperties } from 'react';

import type { GraphRef, WorkOperation } from '../../../shared/api.ts';
import { parentCount } from '../../graph/dag.ts';
import { cx } from '../../lib/cx.ts';
import { dateTime, plural, shortAge, shortSha } from '../../lib/format.ts';
import { operationTitle } from '../changes/selection.ts';
import { GraphCell, graphWidth, ROW_HEIGHT, UncommittedCell } from './GraphCell.tsx';
import { badgesFor, RefBadges, type Badge } from './RefBadges.tsx';
import { isRowLit, useHover, type Emphasis, type LoadedGraph, type ShownGraph } from './state.ts';
import { listIndexOf, uncommittedLane, viewRowAt } from './uncommitted.ts';

/** PLAN §8: the "Uncommitted changes" row, right above HEAD's commit. */
export interface UncommittedRow {
  /** HEAD's view row: the row goes right above it. */
  at: number;
  selected: boolean;
  /** Files with something uncommitted, each once. */
  files: number;
  conflicts: number;
  operation: WorkOperation | null;
  onSelect(): void;
}

interface CommitListProps {
  graph: LoadedGraph;
  /** The rows to list: all commits, or the ones a search kept. Everything else below is in view rows. */
  shown: ShownGraph;
  /** The selected commit's view row, or -1 when it isn't shown. */
  selected: number;
  emphasis: Emphasis | null;
  /** Rows marked at their left edge: the commits a selected merge brought in. */
  marked: Uint8Array | null;
  /** Graph rows the search matches (`data-match`). */
  matched: Uint8Array | null;
  /** Topology only: commits folded away below each graph row ("+N"). */
  folded: Int32Array | null;
  /** Whether a ref's badge shows (branch picks). */
  refShown(ref: GraphRef): boolean;
  focused: string | null;
  /** Called with the graph row. */
  onSelect(row: number): void;
  onFocusRef(ref: GraphRef): void;
  onBadgeMenu(badge: Badge, x: number, y: number): void;
  /** The "Uncommitted changes" row; null when it isn't shown. */
  uncommitted: UncommittedRow | null;
}

/** The virtualized commit list with the graph column (PLAN §7: ~28 px rows, only visible rows drawn). */
export function CommitList(props: CommitListProps) {
  const { graph, shown, selected, emphasis, marked, matched, folded, refShown, focused, onSelect, onFocusRef, onBadgeMenu, uncommitted } = props;
  const { model, analysis } = graph;
  const { view } = shown;
  const scrollRef = useRef<HTMLDivElement>(null);
  // List places: the view's rows, and the "Uncommitted changes" row above HEAD's.
  const at = uncommitted?.at ?? -1;
  const size = view.dag.count + (uncommitted ? 1 : 0);
  const virtualizer = useVirtualizer({
    count: size,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
  });

  // Keep the selection in view: centered when a graph or view (re)loads, minimal scrolling when it moves.
  const shownView = useRef<unknown>(null);
  const selectedIndex = uncommitted?.selected ? at : selected >= 0 ? listIndexOf(selected, at) : -1;
  useLayoutEffect(() => {
    if (selectedIndex < 0) return;
    const fresh = shownView.current !== view;
    shownView.current = view;
    virtualizer.scrollToIndex(selectedIndex, { align: fresh ? 'center' : 'auto' });
  }, [selectedIndex, view, virtualizer]);

  const lane = useMemo(() => (at >= 0 ? uncommittedLane(view.layout, at) : -1), [view, at]);
  const width = graphWidth(Math.max(view.layout.width, lane + 1));
  const badges = useMemo(() => {
    const byRow = new Map<number, Badge[]>();
    const { head, defaultBranch } = model.payload;
    for (const [row, refs] of model.refsAt) {
      const picked = refs.filter(refShown);
      if (picked.length > 0) byRow.set(row, badgesFor(picked, analysis.lines, { headBranch: head.branch, detachedHead: false, defaultBranch }));
    }
    if (head.branch === null && model.headRow >= 0) {
      byRow.set(
        model.headRow,
        badgesFor((model.refsAt.get(model.headRow) ?? []).filter(refShown), analysis.lines, { headBranch: null, detachedHead: true, defaultBranch }),
      );
    }
    return byRow;
  }, [model, analysis, refShown]);

  const marks = emphasis?.kind === 'rows' ? emphasis.marks : undefined;

  return (
    <div
      ref={scrollRef}
      className="min-h-0 flex-1 overflow-auto outline-none"
      role="listbox"
      aria-label="Commits"
      data-commit-list
      aria-activedescendant={uncommitted?.selected ? 'commit-uncommitted' : selected >= 0 ? `commit-${selected}` : undefined}
      aria-setsize={size}
      tabIndex={0}
      onPointerLeave={() => useHover.getState().setRow(null)}
    >
      <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((item) => {
          const row = viewRowAt(item.index, at);
          if (row < 0) {
            return (
              <UncommittedListRow
                key="uncommitted"
                top={item.start}
                position={item.index + 1}
                size={size}
                head={at}
                lane={lane}
                shown={shown}
                width={width}
                emphasis={emphasis}
                row={uncommitted!}
              />
            );
          }
          return (
            <CommitRow
              key={row}
              row={row}
              position={item.index + 1}
              size={size}
              top={item.start}
              graph={graph}
              shown={shown}
              width={width}
              selected={row === selected && !uncommitted?.selected}
              emphasis={emphasis}
              marked={marked?.[row] === 1}
              matched={matched?.[view.rows[row]!] === 1}
              folded={folded?.[view.rows[row]!] ?? 0}
              mark={marks?.get(row)}
              badges={badges.get(view.rows[row]!)}
              focused={focused}
              onSelect={onSelect}
              onFocusRef={onFocusRef}
              onBadgeMenu={onBadgeMenu}
              uncommittedLane={row === at ? lane : undefined}
            />
          );
        })}
      </div>
    </div>
  );
}

/** The "Uncommitted changes" row: what the working tree has that HEAD doesn't, joined to HEAD's commit below. */
function UncommittedListRow(props: {
  top: number;
  position: number;
  size: number;
  /** HEAD's view row. */
  head: number;
  lane: number;
  shown: ShownGraph;
  width: number;
  emphasis: Emphasis | null;
  row: UncommittedRow;
}) {
  const { top, position, size, head, lane, shown, width, emphasis, row } = props;
  const { view, lines } = shown;
  const lit = emphasis === null || isRowLit(emphasis, head, lines.owner);
  const style = {
    transform: `translateY(${top}px)`,
    height: ROW_HEIGHT,
    '--row-bg': row.selected ? 'var(--selected-bg)' : 'var(--page-bg)',
  } as CSSProperties;
  return (
    <div
      role="option"
      id="commit-uncommitted"
      aria-selected={row.selected}
      aria-posinset={position}
      aria-setsize={size}
      data-uncommitted
      data-dim={lit ? undefined : 'true'}
      className={cx(
        'absolute top-0 left-0 flex w-full cursor-default items-center text-sm select-none',
        row.selected ? 'bg-[var(--selected-bg)]' : 'hover:bg-zinc-50 dark:hover:bg-zinc-900/70',
      )}
      style={style}
      onPointerEnter={() => useHover.getState().setRow(null)}
      onClick={row.onSelect}
    >
      <UncommittedCell row={head} count={view.dag.count} layout={view.layout} lines={lines} width={width} emphasis={emphasis} lane={lane} />
      <div className={cx('flex min-w-0 flex-1 items-center gap-1.5 pr-3 transition-opacity', !lit && 'opacity-35')}>
        <span className="truncate italic">Uncommitted changes</span>
        <span className="shrink-0 text-xs text-muted">· {plural(row.files, 'file')}</span>
        {row.conflicts > 0 && <span className="shrink-0 text-xs text-amber-800 dark:text-amber-400">· {plural(row.conflicts, 'conflict')}</span>}
        {row.operation && <span className="truncate text-xs text-muted">· {operationTitle(row.operation)}</span>}
      </div>
    </div>
  );
}

interface CommitRowProps {
  /** View row. */
  row: number;
  /** Its place in the list, from 1, and the list's length (the "Uncommitted changes" row counts). */
  position: number;
  size: number;
  top: number;
  graph: LoadedGraph;
  shown: ShownGraph;
  width: number;
  selected: boolean;
  emphasis: Emphasis | null;
  marked: boolean;
  matched: boolean;
  folded: number;
  mark: 'fork' | 'merge' | undefined;
  badges: Badge[] | undefined;
  focused: string | null;
  onSelect(row: number): void;
  onFocusRef(ref: GraphRef): void;
  onBadgeMenu(badge: Badge, x: number, y: number): void;
  /** HEAD's row under the "Uncommitted changes" row: the lane of its dashed line. */
  uncommittedLane: number | undefined;
}

const CommitRow = memo(function CommitRow(props: CommitRowProps) {
  const { row, position, size, top, graph, shown, width, selected, emphasis, marked, matched, folded, mark, badges, focused } = props;
  const { onSelect, onFocusRef, onBadgeMenu, uncommittedLane } = props;
  const { model } = graph;
  const { view, lines } = shown;
  const modelRow = view.rows[row]!;
  const commit = model.commits[modelRow]!;
  const author = model.payload.authors[commit.author];
  const lit = emphasis === null || isRowLit(emphasis, row, lines.owner);
  const style = {
    transform: `translateY(${top}px)`,
    height: ROW_HEIGHT,
    '--row-bg': selected ? 'var(--selected-bg)' : 'var(--page-bg)',
  } as CSSProperties;

  return (
    <div
      role="option"
      id={`commit-${row}`}
      aria-selected={selected}
      aria-posinset={position}
      aria-setsize={size}
      data-row={row}
      data-sha={commit.sha}
      data-dim={lit ? undefined : 'true'}
      data-merged={marked ? 'true' : undefined}
      data-match={matched ? 'true' : undefined}
      className={cx(
        'absolute top-0 left-0 flex w-full cursor-default items-center text-sm select-none',
        selected ? 'bg-[var(--selected-bg)]' : 'hover:bg-zinc-50 dark:hover:bg-zinc-900/70',
      )}
      style={style}
      onPointerEnter={(event) => useHover.getState().setRow(row, event.altKey)}
      onPointerMove={(event) => useHover.getState().setAlt(event.altKey)}
      onClick={() => onSelect(modelRow)}
    >
      {marked && (
        <span
          aria-hidden="true"
          title="Brought in by the selected merge"
          className="absolute top-1 bottom-1 left-0 w-[3px] rounded-r bg-sky-500 dark:bg-sky-400"
        />
      )}
      <GraphCell
        row={row}
        count={view.dag.count}
        layout={view.layout}
        lines={lines}
        width={width}
        emphasis={emphasis}
        merge={parentCount(model, modelRow) > 1}
        head={modelRow === model.headRow}
        boundary={commit.boundary === true}
        mark={mark}
        uncommittedLane={uncommittedLane}
      />
      <div className={cx('flex min-w-0 flex-1 items-center gap-1.5 pr-3 transition-opacity', !lit && 'opacity-35')}>
        {badges && <RefBadges badges={badges} focused={focused} onFocus={onFocusRef} onMenu={onBadgeMenu} />}
        {folded > 0 && (
          <span
            className="shrink-0 rounded bg-zinc-100 px-1 text-[10px] leading-4 text-zinc-600 tabular-nums dark:bg-zinc-800 dark:text-zinc-400"
            title={`${folded} ${folded === 1 ? 'commit' : 'commits'} folded away below, on this line (Topology only)`}
            data-folded={folded}
          >
            +{folded}
          </span>
        )}
        <span className="truncate">{commit.subject}</span>
      </div>
      {/* The author and hash columns give way when the list is narrow (a diff is open). */}
      <div className={cx('hidden w-40 shrink-0 truncate pr-3 text-zinc-600 transition-opacity @2xl:block dark:text-zinc-400', !lit && 'opacity-35')}>
        {author?.name}
      </div>
      <div className={cx('hidden w-16 shrink-0 font-mono text-xs text-muted transition-opacity @lg:block', !lit && 'opacity-35')}>
        {shortSha(commit.sha)}
      </div>
      <div
        className={cx('w-12 shrink-0 pr-3 text-right text-xs text-muted tabular-nums transition-opacity', !lit && 'opacity-35')}
        title={dateTime(commit.authorTime)}
      >
        {shortAge(commit.authorTime)}
      </div>
    </div>
  );
});
