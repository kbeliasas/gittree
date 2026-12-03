import { Link } from '@tanstack/react-router';
import { useId, useMemo, useState } from 'react';

import type { StatsPayload } from '../../../shared/api.ts';
import { cx } from '../../lib/cx.ts';
import { numberFormat, plural } from '../../lib/format.ts';
import { commitsPerDay, punchCard, shadeScale } from './aggregate.ts';
import { CARD, CardHeader, TableToggle, TipLines, useRoving, useTip, type Tip } from './charts.tsx';
import { historyFor } from './links.ts';
import { addDays, dayKey, startOfDay, startOfWeek, type Span } from './range.ts';

/** A day's square and the gap between squares, in px. */
const CELL = 11;
const GAP = 2;
/** Up to this many days are one calendar; longer spans get one per year, newest first. */
const ONE_CALENDAR_DAYS = 371;

const fullDay = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const monthShort = new Intl.DateTimeFormat(undefined, { month: 'short' });
const weekdayShort = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
/** Monday first: 2024-01-01 was a Monday. */
const WEEKDAYS = Array.from({ length: 7 }, (_, i) => weekdayShort.format(new Date(2024, 0, 1 + i)));

/**
 * PLAN §8 "Activity": a calendar with a square per day (a darker blue for more commits, by
 * quartile; each day links to its commits in History), and a punch card of weekdays and hours on
 * each author's own clock, from their commits' time zones.
 */
export function ActivityCard({ repoId, stats, span }: { repoId: string; stats: StatsPayload; span: Span }) {
  const id = useId();
  const tip = useTip();
  const [table, setTable] = useState(false);
  const days = useMemo(() => commitsPerDay(stats, span), [stats, span]);
  const shade = useMemo(() => shadeScale(days.values()), [days]);
  const cells = useMemo(() => punchCard(stats), [stats]);
  const busiest = useMemo(() => [...days].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0], [days]);

  return (
    <section aria-labelledby={id} className={CARD} data-stats-card="activity">
      <CardHeader
        id={id}
        title="Activity"
        detail={
          days.size > 0
            ? `${plural(days.size, 'day')} with commits${busiest ? ` · busiest: ${fullDay.format(dayStart(busiest[0]) * 1000)} (${plural(busiest[1], 'commit')})` : ''}`
            : 'no commits'
        }
      >
        <TableToggle table={table} onChange={setTable} />
      </CardHeader>
      {table ? (
        <ActivityTables days={days} cells={cells} />
      ) : (
        <div ref={tip.container} className="relative flex flex-wrap items-start gap-x-10 gap-y-5">
          <div className="flex max-w-full flex-col gap-3 overflow-x-auto pb-1">
            {calendarBlocks(span).map((block) => (
              <Calendar key={block.from} repoId={repoId} stats={stats} block={block} days={days} shade={shade} tip={tip} />
            ))}
            <Legend />
          </div>
          <PunchCard cells={cells} tip={tip} />
          {tip.node}
        </div>
      )}
    </section>
  );
}

interface Block {
  /** The first and the last day shown (local midnights), and a title for blocks by year. */
  from: number;
  to: number;
  title: string | null;
}

/** The span as one calendar, or by calendar year (newest first) when it is longer than a year or so. */
function calendarBlocks(span: Span): Block[] {
  const last = addDays(span.to, -1);
  if ((span.to - span.from) / 86_400 <= ONE_CALENDAR_DAYS) return [{ from: startOfDay(span.from), to: last, title: null }];
  const blocks: Block[] = [];
  for (let year = new Date(last * 1000).getFullYear(); year >= new Date(span.from * 1000).getFullYear(); year--) {
    const from = Math.max(span.from, new Date(year, 0, 1).getTime() / 1000);
    const to = Math.min(last, new Date(year, 11, 31).getTime() / 1000);
    blocks.push({ from: startOfDay(from), to: startOfDay(to), title: String(year) });
  }
  return blocks;
}

function Calendar(props: { repoId: string; stats: StatsPayload; block: Block; days: ReadonlyMap<string, number>; shade(count: number): number; tip: Tip }) {
  const { repoId, stats, block, days, shade, tip } = props;
  const first = startOfWeek(block.from);
  // Every day from the first Monday, so the grid's rows are weekdays; days outside the block stay blank.
  const slots = useMemo(() => {
    const list: Array<{ day: number; key: string; index: number }> = [];
    let index = 0;
    // index: the day's place among the block's days (-1 before the block starts), for the arrow keys.
    for (let day = first; day <= block.to; day = addDays(day, 1)) list.push({ day, key: dayKey(day), index: day >= block.from ? index++ : -1 });
    return list;
  }, [first, block.from, block.to]);
  const roving = useRoving(slots.filter((slot) => slot.index !== -1).length, { step: 7, stride: 1 });
  const weeks = Math.ceil(slots.length / 7);
  // A month's name above the week its 1st falls in.
  const months: Array<{ week: number; text: string }> = [];
  slots.forEach((slot, i) => {
    const date = new Date(slot.day * 1000);
    if (slot.index !== -1 && (date.getDate() === 1 || months.length === 0)) {
      const week = Math.floor(i / 7);
      if (months.length === 0 || week - months.at(-1)!.week >= 3) months.push({ week, text: monthShort.format(date) });
    }
  });

  return (
    <div className="flex w-max flex-col gap-1" data-calendar={block.title ?? 'range'}>
      {block.title && <div className="text-xs font-medium text-zinc-600 dark:text-zinc-300">{block.title}</div>}
      <div className="relative ml-8 h-3 text-[10px] text-zinc-500 dark:text-zinc-400" style={{ width: weeks * (CELL + GAP) }} aria-hidden="true">
        {months.map((month) => (
          <span key={month.week} className="absolute" style={{ left: month.week * (CELL + GAP) }}>
            {month.text}
          </span>
        ))}
      </div>
      <div className="flex gap-1">
        <div className="grid w-7 text-[10px] leading-none text-zinc-500 dark:text-zinc-400" style={{ gridTemplateRows: `repeat(7, ${CELL}px)`, rowGap: GAP }} aria-hidden="true">
          {WEEKDAYS.map((name, i) => (
            <span key={name} className="flex items-center">
              {i % 2 === 0 ? name : ''}
            </span>
          ))}
        </div>
        <div
          ref={roving.container}
          role="group"
          aria-label={`Commits per day${block.title ? ` in ${block.title}` : ''}`}
          className="grid grid-flow-col"
          style={{ gridTemplateRows: `repeat(7, ${CELL}px)`, gridAutoColumns: `${CELL}px`, gap: GAP }}
          onKeyDown={roving.onKeyDown}
        >
          {slots.map((slot) => {
            const { index } = slot;
            if (index === -1) return <span key={slot.key} />;
            const count = days.get(slot.key) ?? 0;
            const when = fullDay.format(slot.day * 1000);
            const words = count === 0 ? `No commits on ${when}` : `${plural(count, 'commit')} on ${when}`;
            const content = <TipLines title={when} lines={[{ value: numberFormat.format(count), text: count === 1 ? 'commit' : 'commits' }]} />;
            const common = {
              'data-cell': index,
              'data-day': slot.key,
              'data-count': count,
              tabIndex: roving.tabIndex(index),
              'aria-label': count === 0 ? words : `${words}. Show in History.`,
              className: 'block rounded-[2px] outline-offset-1 focus-visible:outline-2 focus-visible:outline-sky-500',
              style: { background: `var(--heat-${shade(count)})` },
              onPointerEnter: (event: { currentTarget: Element }) => tip.show(event.currentTarget, content),
              onPointerLeave: tip.hide,
              onFocus: (event: { currentTarget: Element }) => {
                roving.focused(index);
                tip.show(event.currentTarget, content);
              },
              onBlur: tip.hide,
            };
            return count === 0 ? (
              <span key={slot.key} role="img" {...common} />
            ) : (
              <Link key={slot.key} to="/r/$repoId/history" params={{ repoId }} search={historyFor(stats, { from: slot.day, to: addDays(slot.day, 1) })} {...common} />
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Legend() {
  return (
    <div className="ml-8 flex items-center gap-1 text-[10px] text-zinc-500 dark:text-zinc-400" aria-hidden="true">
      Fewer
      {[0, 1, 2, 3, 4].map((level) => (
        <span key={level} className="inline-block rounded-[2px]" style={{ width: CELL, height: CELL, background: `var(--heat-${level})` }} />
      ))}
      More commits
    </div>
  );
}

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const hourText = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

/** Weekday × hour; a dot's area is its number of commits. On each author's own clock. */
function PunchCard({ cells, tip }: { cells: number[][]; tip: Tip }) {
  const max = Math.max(1, ...cells.flat());
  const roving = useRoving(7 * 24, { step: 1, stride: 24 });
  const size = 18;
  return (
    <div className="flex max-w-full flex-col gap-1">
      <div className="text-xs text-zinc-600 dark:text-zinc-300">
        By weekday and hour <span className="text-zinc-500 dark:text-zinc-400">· on each author’s own clock</span>
      </div>
      <div className="overflow-x-auto pb-1">
        <div className="grid w-max text-[10px] text-zinc-500 dark:text-zinc-400" style={{ gridTemplateColumns: `2rem repeat(24, ${size}px)` }}>
          <span />
          {HOURS.map((hour) => (
            <span key={hour} className="text-center" aria-hidden="true">
              {hour % 3 === 0 ? hour : ''}
            </span>
          ))}
        </div>
        <div ref={roving.container} role="group" aria-label="Commits by weekday and hour, on each author’s clock" onKeyDown={roving.onKeyDown}>
          {cells.map((row, day) => (
            <div key={WEEKDAYS[day]} className="grid w-max items-center" style={{ gridTemplateColumns: `2rem repeat(24, ${size}px)`, height: size }}>
              <span className="text-[10px] text-zinc-500 dark:text-zinc-400" aria-hidden="true">
                {WEEKDAYS[day]}
              </span>
              {row.map((count, hour) => {
                const index = day * 24 + hour;
                const diameter = count === 0 ? 0 : Math.max(3, Math.sqrt(count / max) * (size - 4));
                const when = `${WEEKDAYS[day]} ${hourText(hour)}–${hourText((hour + 1) % 24)}`;
                const content = <TipLines title={`${when} (author’s clock)`} lines={[{ value: numberFormat.format(count), text: count === 1 ? 'commit' : 'commits' }]} />;
                return (
                  <span
                    key={hour}
                    role="img"
                    data-cell={index}
                    data-punch={`${day}:${hour}`}
                    data-count={count}
                    tabIndex={roving.tabIndex(index)}
                    aria-label={`${plural(count, 'commit')}, ${when}`}
                    className="grid h-full place-items-center rounded-sm outline-offset-0 focus-visible:outline-2 focus-visible:outline-sky-500"
                    onPointerEnter={(event) => tip.show(event.currentTarget, content)}
                    onPointerLeave={tip.hide}
                    onFocus={(event) => {
                      roving.focused(index);
                      tip.show(event.currentTarget, content);
                    }}
                    onBlur={tip.hide}
                  >
                    <span className={cx('block rounded-full', count === 0 && 'h-0.5 w-0.5 bg-zinc-300 dark:bg-zinc-700')} style={count > 0 ? { width: diameter, height: diameter, background: 'var(--chart-commits)' } : undefined} />
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The calendar's and the punch card's numbers as tables. */
function ActivityTables({ days, cells }: { days: ReadonlyMap<string, number>; cells: number[][] }) {
  const sorted = [...days].sort((a, b) => b[0].localeCompare(a[0]));
  return (
    <div className="flex flex-col gap-4 text-xs tabular-nums">
      <div className="max-h-80 overflow-auto">
        <table className="text-left">
          <caption className="text-left font-medium">Days with commits</caption>
          <thead className="text-zinc-500 dark:text-zinc-400">
            <tr>
              <th className="py-1 pr-6 font-medium">Day</th>
              <th className="py-1 text-right font-medium">Commits</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map(([key, count]) => (
              <tr key={key} className="border-t border-zinc-100 dark:border-zinc-900">
                <td className="py-0.5 pr-6">{fullDay.format(dayStart(key) * 1000)}</td>
                <td className="py-0.5 text-right">{numberFormat.format(count)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="overflow-auto">
        <table className="text-right">
          <caption className="text-left font-medium">Commits by weekday and hour (each author’s clock)</caption>
          <thead className="text-zinc-500 dark:text-zinc-400">
            <tr>
              <th />
              {HOURS.map((hour) => (
                <th key={hour} className="px-1 font-medium">
                  {hour}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {cells.map((row, day) => (
              <tr key={WEEKDAYS[day]} className="border-t border-zinc-100 dark:border-zinc-900">
                <th className="pr-2 text-left font-medium">{WEEKDAYS[day]}</th>
                {row.map((count, hour) => (
                  <td key={hour} className={cx('px-1', count === 0 && 'text-zinc-300 dark:text-zinc-700')}>
                    {count}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** "2025-03-04" → that day's local midnight. */
function dayStart(key: string): number {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year!, month! - 1, day!).getTime() / 1000;
}
