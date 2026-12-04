import { Link } from '@tanstack/react-router';
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { cx } from '../../lib/cx.ts';
import { numberFormat } from '../../lib/format.ts';
import type { HistorySearch } from '../../lib/search.ts';
import type { Granularity } from './range.ts';

/**
 * gittree's own SVG charts (the user's pick at M7 over Apache ECharts): marks in SVG, links and
 * focus in HTML on top, so every column is a real link (Cmd+click opens a tab), reachable with the
 * arrow keys, with the same tooltip on hover and on focus. Colors are CSS variables (styles.css),
 * picked for light and dark and checked for color vision deficiencies.
 */

/** The width of an element, kept up to date. */
export function useWidth<T extends HTMLElement>(): [(element: T | null) => void, number] {
  const [width, setWidth] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((element: T | null) => {
    observer.current?.disconnect();
    if (!element) return;
    setWidth(element.clientWidth);
    observer.current = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width ?? 0));
    observer.current.observe(element);
  }, []);
  return [ref, width];
}

/** A round top for an axis from 0 to at least `max`, and its ticks: 1, 2 or 5 times a power of ten apart. */
export function niceScale(max: number, ticks = 4): { top: number; ticks: number[] } {
  if (max <= 0) return { top: 1, ticks: [0, 1] };
  const raw = max / ticks;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((f) => f * power).find((s) => s >= raw) ?? 10 * power;
  // Whole numbers only: there are no half commits.
  const whole = Math.max(1, Math.round(step));
  const top = Math.ceil(max / whole) * whole;
  return { top, ticks: Array.from({ length: Math.round(top / whole) + 1 }, (_, i) => i * whole) };
}

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

/** Axis labels: in full under 10,000, compact on an axis that reaches it. */
export function axisNumber(value: number, top: number): string {
  return top >= 10_000 ? compact.format(value) : numberFormat.format(value);
}

/** Where a tooltip goes: above a small mark (below it near the top), or beside a tall one (a column's full-height hit area). */
export type TipPlacement = 'above' | 'beside';

/** Room a tooltip is assumed to need, to keep it inside its container. */
const TIP_WIDTH = 190;

interface TipState {
  left: number;
  top: number;
  transform: string;
  content: ReactNode;
}

/**
 * A tooltip inside a `relative` container, next to whatever has the pointer or the focus. Its state
 * lives in the tooltip layer itself, so moving the pointer over a chart redraws the tooltip only.
 */
export function useTip() {
  const container = useRef<HTMLDivElement>(null);
  const setTip = useRef<((tip: TipState | null) => void) | null>(null);
  const show = useCallback((target: Element, content: ReactNode, placement: TipPlacement = 'above') => {
    const box = container.current?.getBoundingClientRect();
    if (!box) return;
    const rect = target.getBoundingClientRect();
    if (placement === 'beside') {
      const right = rect.right - box.left + 6 + TIP_WIDTH <= box.width;
      setTip.current?.({
        left: right ? rect.right - box.left + 6 : rect.left - box.left - 6,
        top: rect.top - box.top + rect.height / 2,
        transform: `translate(${right ? '0' : '-100%'}, -50%)`,
        content,
      });
      return;
    }
    const below = rect.top - box.top < 56;
    const x = rect.left + rect.width / 2 - box.left;
    setTip.current?.({
      left: Math.min(Math.max(x, TIP_WIDTH / 2), Math.max(TIP_WIDTH / 2, box.width - TIP_WIDTH / 2)),
      top: below ? rect.bottom - box.top + 6 : rect.top - box.top - 6,
      transform: `translate(-50%, ${below ? '0' : '-100%'})`,
      content,
    });
  }, []);
  const hide = useCallback(() => setTip.current?.(null), []);
  const node = useMemo(() => <TipLayer setter={setTip} />, []);
  return { container, show, hide, node };
}

function TipLayer({ setter }: { setter: { current: ((tip: TipState | null) => void) | null } }) {
  const [tip, setTip] = useState<TipState | null>(null);
  useLayoutEffect(() => {
    setter.current = setTip;
    return () => {
      setter.current = null;
    };
  }, [setter]);
  if (!tip) return null;
  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute z-10 w-max max-w-64 rounded border border-zinc-200 bg-[var(--page-bg)] px-2 py-1 text-xs shadow-sm dark:border-zinc-700"
      style={{ left: tip.left, top: tip.top, transform: tip.transform }}
      data-stats-tip
    >
      {tip.content}
    </div>
  );
}

export type Tip = ReturnType<typeof useTip>;

/**
 * Arrow keys between the cells of a chart (data-cell="<index>" on each focusable cell): one cell is
 * in the tab order, the arrows move the focus by `step` (left/right) and `stride` (up/down).
 */
export function useRoving(count: number, { step = 1, stride = 0 }: { step?: number; stride?: number } = {}) {
  const [current, setCurrent] = useState(0);
  const at = Math.min(current, Math.max(0, count - 1));
  const container = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: KeyboardEvent) => {
    const moves: Record<string, number> = { ArrowLeft: -step, ArrowRight: step, ...(stride ? { ArrowUp: -stride, ArrowDown: stride } : {}) };
    let next: number | undefined;
    if (event.key in moves) next = at + moves[event.key]!;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = count - 1;
    if (next === undefined) return;
    event.preventDefault();
    if (next < 0 || next >= count) return;
    setCurrent(next);
    container.current?.querySelector<HTMLElement>(`[data-cell="${next}"]`)?.focus();
  };
  return { container, onKeyDown, tabIndex: (index: number) => (index === at ? 0 : -1), focused: (index: number) => setCurrent(index) };
}

export interface ColumnScale {
  /** Commits, or lines added: above the baseline. */
  up: number;
  /** Lines removed: below it (0 for commits). */
  down: number;
}

/** A column's link and words; null for a column without commits. */
export interface ColumnInfo {
  search: HistorySearch;
  label: string;
  tip: ReactNode;
}

interface ColumnChartProps {
  repoId: string;
  width: number;
  height: number;
  /** Per column: commits (or lines added), and lines removed. */
  up: readonly number[];
  down?: readonly number[];
  /** `up` split into parts, stacked from the baseline in this order (`up` is then their sum). */
  stacks?: ReadonlyArray<{ values: readonly number[]; color: string }>;
  /** Shared by the charts that are compared (the people's strips). */
  scale: ColumnScale;
  /** Room on the left for the axis labels (the same in every chart that lines up). */
  inset: number;
  /** Y ticks and gridlines; x labels go under the chart (`xLabels`). */
  axis?: boolean;
  xLabels?: ReadonlyArray<{ index: number; text: string }>;
  info(index: number): ColumnInfo | null;
  tip: Tip;
  /** What the columns are, for screen readers: "Commits per week". */
  label: string;
}

const X_LABELS_HEIGHT = 18;
const GAP = 2;

/** Columns over time: up from a baseline, lines removed down from it; ≤ 24 px wide with a 2 px gap, round ends. */
export function ColumnChart(props: ColumnChartProps) {
  const { repoId, width, height, up, down, stacks, scale, inset, axis, xLabels, info, tip, label } = props;
  const n = up.length;
  const plot = { left: inset, top: axis ? 6 : 2, width: Math.max(0, width - inset), height: height - (axis ? 6 : 2) - (xLabels ? X_LABELS_HEIGHT : 0) };
  const band = n > 0 ? plot.width / n : 0;
  const column = Math.max(1, Math.min(24, band - GAP));
  const upScale = useMemo(() => niceScale(scale.up), [scale.up]);
  const downScale = useMemo(() => (scale.down > 0 ? niceScale(scale.down, 2) : null), [scale.down]);
  const unit = plot.height / (upScale.top + (downScale?.top ?? 0));
  const baseline = plot.top + upScale.top * unit;
  const linked = useMemo(() => up.map((_, i) => i).filter((i) => (up[i] ?? 0) > 0 || (down?.[i] ?? 0) > 0), [up, down]);
  const roving = useRoving(linked.length);

  const bar = (i: number, value: number, direction: 1 | -1) => {
    if (value <= 0) return null;
    const h = Math.max(1, value * unit);
    const x = plot.left + i * band + (band - column) / 2;
    const r = Math.min(4, column / 2, h);
    // Round at the data end, square at the baseline.
    const y0 = baseline;
    const y1 = baseline - direction * h;
    const d =
      direction === 1
        ? `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + column - r}Q${x + column},${y1} ${x + column},${y1 + r}V${y0}Z`
        : `M${x},${y0}V${y1 - r}Q${x},${y1} ${x + r},${y1}H${x + column - r}Q${x + column},${y1} ${x + column},${y1 - r}V${y0}Z`;
    return <path key={`${direction}:${i}`} d={d} fill={direction === 1 ? (down ? 'var(--chart-added)' : 'var(--chart-commits)') : 'var(--chart-removed)'} />;
  };

  // Parts of a column, bottom up, a 2 px gap between them; the top one gets the round end.
  const stacked = (i: number) => {
    const parts = (stacks ?? []).map((stack) => ({ value: stack.values[i] ?? 0, color: stack.color })).filter((part) => part.value > 0);
    const x = plot.left + i * band + (band - column) / 2;
    let bottom = baseline;
    return parts.map((part, k) => {
      const top = bottom - Math.max(1, part.value * unit);
      const y0 = k === 0 ? bottom : Math.min(bottom - GAP, Math.max(top + 1, bottom - GAP));
      const r = k === parts.length - 1 ? Math.min(4, column / 2, y0 - top) : 0;
      const d = `M${x},${y0}V${top + r}Q${x},${top} ${x + r},${top}H${x + column - r}Q${x + column},${top} ${x + column},${top + r}V${y0}Z`;
      bottom = top;
      return <path key={`s${i}:${k}`} d={d} fill={part.color} />;
    });
  };

  return (
    <div className="relative" style={{ height }}>
      <svg width={width} height={height} className="absolute inset-0 overflow-visible" aria-hidden="true">
        {axis &&
          upScale.ticks.map((tick) => (
            <g key={`u${tick}`}>
              <line x1={plot.left} x2={plot.left + plot.width} y1={baseline - tick * unit} y2={baseline - tick * unit} stroke={tick === 0 ? 'var(--chart-axis)' : 'var(--chart-grid)'} />
              <text x={plot.left - 6} y={baseline - tick * unit} dy="0.32em" textAnchor="end" className="fill-zinc-500 text-[10px] tabular-nums dark:fill-zinc-400">
                {axisNumber(tick, upScale.top)}
              </text>
            </g>
          ))}
        {axis &&
          downScale?.ticks.slice(1).map((tick) => (
            <g key={`d${tick}`}>
              <line x1={plot.left} x2={plot.left + plot.width} y1={baseline + tick * unit} y2={baseline + tick * unit} stroke="var(--chart-grid)" />
              <text x={plot.left - 6} y={baseline + tick * unit} dy="0.32em" textAnchor="end" className="fill-zinc-500 text-[10px] tabular-nums dark:fill-zinc-400">
                −{axisNumber(tick, downScale.top)}
              </text>
            </g>
          ))}
        {!axis && <line x1={plot.left} x2={plot.left + plot.width} y1={baseline} y2={baseline} stroke="var(--chart-grid)" />}
        {stacks ? up.map((_, i) => stacked(i)) : up.map((value, i) => bar(i, value, 1))}
        {down?.map((value, i) => bar(i, value, -1))}
        {xLabels?.map(({ index, text }) => (
          <text key={index} x={plot.left + index * band} y={height - 4} className="fill-zinc-500 text-[10px] dark:fill-zinc-400">
            {text}
          </text>
        ))}
      </svg>
      <div ref={roving.container} role="group" aria-label={label} className="absolute inset-0" onKeyDown={roving.onKeyDown}>
        {linked.map((i, cell) => {
          const column = info(i);
          if (!column) return null;
          return (
            <Link
              key={i}
              to="/r/$repoId/history"
              params={{ repoId }}
              search={column.search}
              data-cell={cell}
              data-column={i}
              tabIndex={roving.tabIndex(cell)}
              aria-label={column.label}
              className="absolute rounded-sm outline-offset-0 hover:bg-zinc-500/10 focus-visible:outline-2 focus-visible:outline-sky-500"
              style={{ left: plot.left + i * band, width: band, top: plot.top, height: plot.height }}
              onPointerEnter={(event) => tip.show(event.currentTarget, column.tip, 'beside')}
              onPointerLeave={tip.hide}
              onFocus={(event) => {
                roving.focused(cell);
                tip.show(event.currentTarget, column.tip, 'beside');
              }}
              onBlur={tip.hide}
            />
          );
        })}
      </div>
    </div>
  );
}

/** A tooltip's lines: the value strong, what it is muted. */
export function TipLines({ title, lines }: { title: string; lines: ReadonlyArray<{ value: string; text: string; color?: string }> }) {
  return (
    <div className="flex flex-col gap-0.5">
      {lines.map((line) => (
        <div key={line.text} className="flex items-center gap-1.5">
          {line.color && <span className="inline-block h-0.5 w-3 rounded-full" style={{ background: line.color }} />}
          <strong className="font-semibold tabular-nums">{line.value}</strong>
          <span className="text-zinc-500 dark:text-zinc-400">{line.text}</span>
        </div>
      ))}
      <div className="text-zinc-500 dark:text-zinc-400">{title}</div>
    </div>
  );
}

/** A card's heading row: the title, and its own controls on the right. */
export function CardHeader({ id, title, detail, children }: { id: string; title: string; detail?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h2 id={id} className="font-semibold">
        {title}
      </h2>
      {detail && <span className="text-xs text-zinc-500 dark:text-zinc-400">{detail}</span>}
      <div className="ml-auto flex items-center gap-2 text-xs">{children}</div>
    </div>
  );
}

export const CARD = 'relative flex flex-col gap-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800';

/** Shown instead of a chart: the same numbers as a table (the charts' accessible twin). */
export function TableToggle({ table, onChange }: { table: boolean; onChange(table: boolean): void }) {
  return (
    <button
      type="button"
      aria-pressed={table}
      className={cx('rounded border px-2 py-0.5', table ? 'border-zinc-800 bg-zinc-800 text-white dark:border-zinc-200 dark:bg-zinc-200 dark:text-zinc-900' : 'border-zinc-300 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800')}
      onClick={() => onChange(!table)}
      title="Show the numbers as a table"
    >
      Table
    </button>
  );
}

const monthYear = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const days = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const monthShort = new Intl.DateTimeFormat(undefined, { month: 'short' });
const monthShortYear = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' });

/** "Jan 6 – 12, 2025", "Jan 27 – Feb 2, 2025", "January 2025" (in the browser's language). */
export function bucketLabel(by: Granularity, start: number, next: number): string {
  if (by === 'month') return monthYear.format(start * 1000);
  // The week's Sunday: noon before the next week starts.
  return days.formatRange(new Date(start * 1000), new Date(next * 1000 - 12 * 3600 * 1000));
}

/** Month names under the columns, with the year at January and at the first label, never crowded. */
export function axisLabels(by: Granularity, starts: readonly number[], width: number): Array<{ index: number; text: string }> {
  if (starts.length === 0 || width <= 0) return [];
  const band = width / starts.length;
  const labels: Array<{ index: number; text: string; x: number }> = [];
  let previous = -1;
  starts.forEach((start, index) => {
    // A week belongs to the month of its Sunday: a month's label sits on the week it begins in.
    const date = new Date((by === 'week' ? start + 6 * 86_400 : start) * 1000);
    const month = date.getFullYear() * 12 + date.getMonth();
    if (month === previous) return;
    previous = month;
    const x = index * band;
    const text = date.getMonth() === 0 || labels.length === 0 ? monthShortYear.format(date) : monthShort.format(date);
    const last = labels.at(-1);
    if (last && x - last.x < last.text.length * 6 + 8) return;
    labels.push({ index, text, x });
  });
  return labels.map(({ index, text }) => ({ index, text }));
}
