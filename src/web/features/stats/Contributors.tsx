import { Link } from '@tanstack/react-router';
import { useId, useMemo, useState } from 'react';

import type { StatsPayload } from '../../../shared/api.ts';
import { Segmented } from '../../components/Controls.tsx';
import { numberFormat, plural } from '../../lib/format.ts';
import { contributors, type Measure, type Person } from './aggregate.ts';
import { CARD, CardHeader, ColumnChart, TableToggle, TipLines, useTip, useWidth, type ColumnInfo, type ColumnScale } from './charts.tsx';
import { historyFor } from './links.ts';
import { nextBucket, type Granularity, type Span } from './range.ts';

/** People listed before "Show everyone". */
const SHOWN = 8;
/** Room for the axis labels left of every chart, so the people's columns line up with the total's. */
const INSET = 40;

interface ContributorsProps {
  repoId: string;
  stats: StatsPayload;
  span: Span;
  by: Granularity;
  measure: Measure;
  onBy(by: Granularity): void;
  onMeasure(measure: Measure): void;
}

/**
 * PLAN §8 "Contributors over time": everyone's commits (or lines) per week or month, then one row
 * per person on a shared scale, busiest first. One hue for commits; lines added go up (green) and
 * lines removed down (red). Every column links to History: that week, and that person.
 */
export function ContributorsCard({ repoId, stats, span, by, measure, onBy, onMeasure }: ContributorsProps) {
  const id = useId();
  const tip = useTip();
  const [chartRef, width] = useWidth<HTMLDivElement>();
  const [everyone, setEveryone] = useState(false);
  const [table, setTable] = useState(false);
  const data = useMemo(() => contributors(stats, by, span, measure), [stats, by, span, measure]);
  const lines = measure === 'lines';
  const shown = everyone ? data.people : data.people.slice(0, SHOWN);

  const totalScale: ColumnScale = useMemo(
    () => (lines ? { up: Math.max(0, ...data.total.additions), down: Math.max(0, ...data.total.deletions) } : { up: Math.max(0, ...data.total.commits), down: 0 }),
    [data, lines],
  );
  // One scale for every person, so their rows compare.
  const peopleScale: ColumnScale = useMemo(() => {
    let up = 0;
    let down = 0;
    for (const person of data.people) {
      up = Math.max(up, ...(lines ? person.series.additions : person.series.commits));
      if (lines) down = Math.max(down, ...person.series.deletions);
    }
    return { up, down };
  }, [data, lines]);

  const bucketText = (i: number) => bucketLabel(by, data.starts[i]!, i + 1 < data.starts.length ? data.starts[i + 1]! : nextBucket(by, data.starts[i]!));
  const sliceOf = (i: number) => ({ from: Math.max(data.starts[i]!, span.from), to: Math.min(i + 1 < data.starts.length ? data.starts[i + 1]! : data.end, span.to) });
  const columnInfo = (series: { commits: number[]; additions: number[]; deletions: number[] }, person: Person | null, i: number): ColumnInfo | null => {
    const commits = series.commits[i] ?? 0;
    if (commits === 0) return null;
    const when = bucketText(i);
    const values = lines
      ? [
          { value: `+${numberFormat.format(series.additions[i] ?? 0)}`, text: 'lines added', color: 'var(--chart-added)' },
          { value: `−${numberFormat.format(series.deletions[i] ?? 0)}`, text: 'lines removed', color: 'var(--chart-removed)' },
          { value: numberFormat.format(commits), text: commits === 1 ? 'commit' : 'commits' },
        ]
      : [{ value: numberFormat.format(commits), text: commits === 1 ? 'commit' : 'commits', color: 'var(--chart-commits)' }];
    if (!person) values.push({ value: numberFormat.format(data.total.people[i] ?? 0), text: (data.total.people[i] ?? 0) === 1 ? 'person' : 'people' });
    const who = person ? `${person.name}, ` : '';
    return {
      search: historyFor(stats, { ...(person ? { author: person.name } : {}), ...sliceOf(i) }),
      label: `${who}${when}: ${plural(commits, 'commit')}${lines ? `, ${numberFormat.format(series.additions[i] ?? 0)} lines added, ${numberFormat.format(series.deletions[i] ?? 0)} removed` : ''}. Show in History.`,
      tip: <TipLines title={person ? `${person.name} · ${when}` : when} lines={values} />,
    };
  };
  const xLabels = useMemo(() => axisLabels(by, data.starts, width - INSET), [by, data.starts, width]);
  const rangeSlice = stats.since !== null && stats.until !== null ? { from: span.from, to: span.to } : {};

  return (
    <section aria-labelledby={id} className={CARD} data-stats-card="contributors">
        <CardHeader id={id} title="Contributors over time" detail={`${plural(data.people.length, 'person', 'people')}, merges left out`}>
          <Segmented
            label="Count"
            value={measure}
            options={[
              { value: 'commits', label: 'Commits', title: 'Commits per week or month' },
              { value: 'lines', label: 'Lines', title: 'Lines added (up) and removed (down)' },
            ]}
            onChange={onMeasure}
          />
          <Segmented
            label="Columns per"
            value={by}
            options={[
              { value: 'week', label: 'Weeks', title: 'A column per week (Monday to Sunday)' },
              { value: 'month', label: 'Months', title: 'A column per month' },
            ]}
            onChange={onBy}
          />
          <TableToggle table={table} onChange={setTable} />
        </CardHeader>
        {table ? (
          <ContributorsTable repoId={repoId} stats={stats} people={data.people} range={rangeSlice} />
        ) : (
          <div className="relative flex flex-col" ref={tip.container}>
            <div className="grid grid-cols-[minmax(9rem,13rem)_1fr] items-end gap-x-3">
              <div className="pb-5 text-xs text-zinc-500 dark:text-zinc-400">
                <div className="text-sm font-medium text-zinc-900 dark:text-zinc-100">Everyone</div>
                {lines ? <LineTotals additions={sum(data.total.additions)} deletions={sum(data.total.deletions)} /> : plural(sum(data.total.commits), 'commit')}
              </div>
              <div ref={chartRef} className="min-w-0">
                {width > 0 && (
                  <ColumnChart
                    repoId={repoId}
                    width={width}
                    height={150}
                    up={lines ? data.total.additions : data.total.commits}
                    down={lines ? data.total.deletions : undefined}
                    scale={totalScale}
                    inset={INSET}
                    axis
                    xLabels={xLabels}
                    info={(i) => columnInfo(data.total, null, i)}
                    tip={tip}
                    label={`${lines ? 'Lines' : 'Commits'} per ${by}, everyone`}
                  />
                )}
              </div>
            </div>
            <ul aria-label="People" className="flex flex-col">
              {shown.map((person) => (
                <li key={person.author} className="grid grid-cols-[minmax(9rem,13rem)_1fr] items-center gap-x-3 border-t border-zinc-100 py-1 dark:border-zinc-900" data-person={person.name}>
                  <div className="min-w-0 text-xs">
                    <Link
                      to="/r/$repoId/history"
                      params={{ repoId }}
                      search={historyFor(stats, { author: person.name, ...rangeSlice })}
                      className="block truncate text-sm text-zinc-900 hover:underline dark:text-zinc-100"
                      title={`${person.name} <${person.email}>: their commits in History`}
                    >
                      {person.name}
                    </Link>
                    <span className="text-zinc-500 tabular-nums dark:text-zinc-400">
                      {lines ? <LineTotals additions={person.additions} deletions={person.deletions} /> : plural(person.commits, 'commit')}
                    </span>
                  </div>
                  <div className="min-w-0">
                    {width > 0 && (
                      <ColumnChart
                        repoId={repoId}
                        width={width}
                        height={lines ? 48 : 36}
                        up={lines ? person.series.additions : person.series.commits}
                        down={lines ? person.series.deletions : undefined}
                        scale={peopleScale}
                        inset={INSET}
                        info={(i) => columnInfo(person.series, person, i)}
                        tip={tip}
                        label={`${lines ? 'Lines' : 'Commits'} per ${by}, ${person.name}`}
                      />
                    )}
                  </div>
                </li>
              ))}
            </ul>
            {data.people.length > SHOWN && (
              <button type="button" className="self-start text-xs text-sky-700 hover:underline dark:text-sky-300" onClick={() => setEveryone(!everyone)}>
                {everyone ? `Show the busiest ${SHOWN} only` : `Show everyone (${data.people.length - SHOWN} more)`}
              </button>
            )}
            {tip.node}
          </div>
        )}
    </section>
  );
}

function LineTotals({ additions, deletions }: { additions: number; deletions: number }) {
  return (
    <>
      <span className="text-emerald-700 dark:text-emerald-400">+{numberFormat.format(additions)}</span>{' '}
      <span className="text-red-700 dark:text-red-400">−{numberFormat.format(deletions)}</span>
    </>
  );
}

/** Everyone in a table: the chart's numbers, sortable by reading. */
function ContributorsTable({ repoId, stats, people, range }: { repoId: string; stats: StatsPayload; people: readonly Person[]; range: { from?: number; to?: number } }) {
  return (
    <div className="overflow-auto">
      <table className="w-full text-left text-xs tabular-nums">
        <thead className="text-zinc-500 dark:text-zinc-400">
          <tr>
            <th className="py-1 pr-3 font-medium">Person</th>
            <th className="py-1 pr-3 text-right font-medium">Commits</th>
            <th className="py-1 pr-3 text-right font-medium">Lines added</th>
            <th className="py-1 pr-3 text-right font-medium">Lines removed</th>
            <th className="py-1 pr-3 font-medium">First</th>
            <th className="py-1 font-medium">Last</th>
          </tr>
        </thead>
        <tbody>
          {people.map((person) => (
            <tr key={person.author} className="border-t border-zinc-100 dark:border-zinc-900">
              <td className="py-1 pr-3">
                <Link to="/r/$repoId/history" params={{ repoId }} search={historyFor(stats, { author: person.name, ...range })} className="hover:underline">
                  {person.name}
                </Link>{' '}
                <span className="text-zinc-500 dark:text-zinc-400">{person.email}</span>
              </td>
              <td className="py-1 pr-3 text-right">{numberFormat.format(person.commits)}</td>
              <td className="py-1 pr-3 text-right">{numberFormat.format(person.additions)}</td>
              <td className="py-1 pr-3 text-right">{numberFormat.format(person.deletions)}</td>
              <td className="py-1 pr-3">{shortDate.format(person.first * 1000)}</td>
              <td className="py-1">{shortDate.format(person.last * 1000)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const shortDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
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
function axisLabels(by: Granularity, starts: readonly number[], width: number): Array<{ index: number; text: string }> {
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

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}
