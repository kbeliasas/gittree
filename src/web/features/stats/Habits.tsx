import { Link } from '@tanstack/react-router';
import { useId, useMemo, useState } from 'react';

import type { Habits, LandingKind, StatsPayload } from '../../../shared/api.ts';
import { duration, numberFormat, plural } from '../../lib/format.ts';
import { axisLabels, bucketLabel, CARD, CardHeader, ColumnChart, TableToggle, TipLines, useTip, useWidth, type ColumnInfo } from './charts.tsx';
import { kindCounts, landings, LIFETIME_GROUPS, lifetimeGroups, lifetimes, spread, type Landings, type Merge } from './habits.ts';
import { lineHistoryFor } from './links.ts';
import type { Granularity, Span } from './range.ts';

const KIND: Record<LandingKind, { label: string; one: string; color: string }> = {
  merge: { label: 'Merges', one: 'merge', color: 'var(--chart-merge)' },
  squash: { label: 'Squash merges', one: 'squash merge', color: 'var(--chart-squash)' },
  direct: { label: 'Direct commits', one: 'direct commit', color: 'var(--chart-direct)' },
};
const ORDER: readonly LandingKind[] = ['merge', 'squash', 'direct'];
/** Longest-lived branches listed. */
const LONGEST = 5;
const INSET = 40;

const mergedDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

/**
 * PLAN §8 "Branch & merge habits": how commits land on the branch's first-parent line (merges,
 * squash merges estimated from their subjects, direct commits) per week or month, and how long merged
 * branches lived (their oldest commit to the merge): the median, the middle half, a histogram and the
 * longest ones. A column opens that week's landings in History (First-parent); a branch selects its
 * merge there, with what it brought in marked.
 */
export function HabitsCard({ repoId, stats, span, by }: { repoId: string; stats: StatsPayload; span: Span; by: Granularity }) {
  const id = useId();
  const { habits } = stats;
  if (!habits) {
    return (
      <section aria-labelledby={id} className={CARD} data-stats-card="habits">
        <CardHeader id={id} title="Branch & merge habits" />
        <p className="text-sm text-zinc-500 dark:text-zinc-400">There is no branch to follow.</p>
      </section>
    );
  }
  return <HabitsBody id={id} repoId={repoId} stats={stats} habits={habits} span={span} by={by} />;
}

function HabitsBody(props: { id: string; repoId: string; stats: StatsPayload; habits: Habits; span: Span; by: Granularity }) {
  const { id, repoId, stats, habits, span, by } = props;
  const tip = useTip();
  const [chartRef, width] = useWidth<HTMLDivElement>();
  const [table, setTable] = useState(false);
  const data = useMemo(() => landings(habits, by, span), [habits, by, span]);
  const counts = useMemo(() => kindCounts(habits), [habits]);
  const lives = useMemo(() => lifetimes(habits), [habits]);
  const middle = useMemo(() => spread(lives.map((life) => life.seconds)), [lives]);
  const xLabels = useMemo(() => axisLabels(by, data.starts, width - INSET), [by, data.starts, width]);
  const next = (i: number) => (i + 1 < data.starts.length ? data.starts[i + 1]! : data.end);

  const info = (i: number): ColumnInfo | null => {
    if ((data.total[i] ?? 0) === 0) return null;
    const when = bucketLabel(by, data.starts[i]!, next(i));
    const kinds = ORDER.filter((kind) => (data[kind][i] ?? 0) > 0);
    const lines = kinds.map((kind) => ({
      value: numberFormat.format(data[kind][i]!),
      text: data[kind][i] === 1 ? KIND[kind].one : KIND[kind].label.toLowerCase(),
      color: KIND[kind].color,
    }));
    return {
      search: lineHistoryFor(stats, habits.branch, { from: Math.max(data.starts[i]!, span.from), to: Math.min(next(i), span.to) }),
      label: `${when}: ${kinds.map((kind) => plural(data[kind][i]!, KIND[kind].one)).join(', ')}. Show in History.`,
      tip: <TipLines title={`${when} · on ${habits.branch}`} lines={lines} />,
    };
  };

  return (
    <section aria-labelledby={id} className={CARD} data-stats-card="habits">
      <CardHeader id={id} title="Branch & merge habits" detail={`how commits landed on ${habits.branch} (its first-parent line)`}>
        <TableToggle table={table} onChange={setTable} />
      </CardHeader>
      <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4" data-habit-tiles>
        {ORDER.map((kind) => (
          <div key={kind}>
            <dt className="flex items-center gap-1.5 text-zinc-500 dark:text-zinc-400">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: KIND[kind].color }} />
              {KIND[kind].label}
              {kind === 'squash' && <span title="Commits whose subject ends with a pull request number, as hosting services write them: an estimate">(estimated)</span>}
            </dt>
            <dd className="mt-0.5 text-lg font-semibold" data-habit={kind}>
              {numberFormat.format(counts[kind])}
            </dd>
          </div>
        ))}
        <div>
          <dt className="text-zinc-500 dark:text-zinc-400">Branches lived</dt>
          <dd className="mt-0.5 text-lg font-semibold" data-habit="lifetime">
            {middle ? duration(middle.median) : '—'}
          </dd>
          {middle && (
            <dd className="text-zinc-500 dark:text-zinc-400">
              median; middle half {duration(middle.lower)} to {duration(middle.upper)}
            </dd>
          )}
        </div>
      </dl>
      {table ? (
        <HabitsTables repoId={repoId} stats={stats} habits={habits} data={data} by={by} />
      ) : (
        <div ref={tip.container} className="relative flex flex-col gap-4">
          <div ref={chartRef} className="min-w-0">
            {width > 0 && (
              <ColumnChart
                repoId={repoId}
                width={width}
                height={150}
                up={data.total}
                stacks={ORDER.map((kind) => ({ values: data[kind], color: KIND[kind].color }))}
                scale={{ up: Math.max(0, ...data.total), down: 0 }}
                inset={INSET}
                axis
                xLabels={xLabels}
                info={info}
                tip={tip}
                label={`Commits landed on ${habits.branch} per ${by}`}
              />
            )}
          </div>
          <div className="grid gap-6 md:grid-cols-2">
            <LifetimeBars seconds={lives.map((life) => life.seconds)} />
            <Longest repoId={repoId} stats={stats} habits={habits} lives={lives} />
          </div>
          {tip.node}
        </div>
      )}
    </section>
  );
}

/** How many merged branches lived how long: one bar per group, its count at the tip. */
function LifetimeBars({ seconds }: { seconds: readonly number[] }) {
  const groups = lifetimeGroups(seconds);
  const max = Math.max(1, ...groups);
  return (
    <div className="flex flex-col gap-1 text-xs">
      <div className="text-zinc-600 dark:text-zinc-300">How long merged branches lived</div>
      {seconds.length === 0 ? (
        <p className="text-zinc-500 dark:text-zinc-400">No merges brought commits in.</p>
      ) : (
        <dl className="grid grid-cols-[5.5rem_1fr] items-center gap-x-2 gap-y-1" data-lifetimes>
          {LIFETIME_GROUPS.map((group, i) => (
            <div key={group.label} className="contents">
              <dt className="text-zinc-500 dark:text-zinc-400">{group.label}</dt>
              <dd className="flex items-center gap-1.5" data-lifetime={group.label}>
                {groups[i]! > 0 && <span className="h-2 rounded-full" style={{ width: `${(groups[i]! / max) * 80}%`, background: 'var(--chart-merge)' }} />}
                <span className="tabular-nums text-zinc-600 dark:text-zinc-300">{groups[i]}</span>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

/** The longest-lived merged branches, each selecting its merge in History. */
function Longest({ repoId, stats, habits, lives }: { repoId: string; stats: StatsPayload; habits: Habits; lives: ReadonlyArray<{ merge: Merge; seconds: number }> }) {
  const longest = [...lives].sort((a, b) => b.seconds - a.seconds || b.merge.time - a.merge.time).slice(0, LONGEST);
  if (longest.length === 0) return null;
  return (
    <div className="flex min-w-0 flex-col gap-1 text-xs">
      <div className="text-zinc-600 dark:text-zinc-300">Longest-lived</div>
      <ol className="flex flex-col gap-1" data-longest>
        {longest.map(({ merge, seconds }) => (
          <li key={merge.sha} className="min-w-0">
            <Link
              to="/r/$repoId/history"
              params={{ repoId }}
              search={lineHistoryFor(stats, habits.branch, { merge: merge.sha })}
              className="block truncate font-medium text-zinc-900 hover:underline dark:text-zinc-100"
              title={`${merge.subject}: the merge in History, with what it brought in marked`}
            >
              {merge.branch ?? merge.subject}
            </Link>
            <span className="text-zinc-500 dark:text-zinc-400">
              {duration(seconds)} · {plural(merge.commits, 'commit')} · merged {mergedDate.format(merge.time * 1000)}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The chart's numbers per week or month, and every merge. */
function HabitsTables(props: { repoId: string; stats: StatsPayload; habits: Habits; data: Landings; by: Granularity }) {
  const { repoId, stats, habits, data, by } = props;
  const rows = data.starts.map((start, i) => ({ start, i })).filter(({ i }) => (data.total[i] ?? 0) > 0).reverse();
  return (
    <div className="flex flex-col gap-4 text-xs tabular-nums">
      <div className="max-h-80 overflow-auto">
        <table className="text-left">
          <caption className="text-left font-medium">Commits landed on {habits.branch}</caption>
          <thead className="text-zinc-500 dark:text-zinc-400">
            <tr>
              <th className="py-1 pr-6 font-medium">{by === 'week' ? 'Week' : 'Month'}</th>
              {ORDER.map((kind) => (
                <th key={kind} className="py-1 pr-6 text-right font-medium">
                  {KIND[kind].label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ start, i }) => (
              <tr key={start} className="border-t border-zinc-100 dark:border-zinc-900">
                <td className="py-0.5 pr-6">{bucketLabel(by, start, i + 1 < data.starts.length ? data.starts[i + 1]! : data.end)}</td>
                {ORDER.map((kind) => (
                  <td key={kind} className="py-0.5 pr-6 text-right">
                    {data[kind][i]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="max-h-80 overflow-auto">
        <table className="text-left">
          <caption className="text-left font-medium">Merges</caption>
          <thead className="text-zinc-500 dark:text-zinc-400">
            <tr>
              <th className="py-1 pr-6 font-medium">Merged</th>
              <th className="py-1 pr-6 font-medium">Branch</th>
              <th className="py-1 pr-6 text-right font-medium">Commits</th>
              <th className="py-1 font-medium">Lived</th>
            </tr>
          </thead>
          <tbody>
            {habits.merges.map((merge) => (
              <tr key={merge.sha} className="border-t border-zinc-100 dark:border-zinc-900">
                <td className="py-0.5 pr-6 whitespace-nowrap">{mergedDate.format(merge.time * 1000)}</td>
                <td className="py-0.5 pr-6">
                  <Link to="/r/$repoId/history" params={{ repoId }} search={lineHistoryFor(stats, habits.branch, { merge: merge.sha })} className="hover:underline">
                    {merge.branch ?? merge.subject}
                  </Link>
                </td>
                <td className="py-0.5 pr-6 text-right">{merge.commits}</td>
                <td className="py-0.5">{merge.first === null ? '—' : duration(merge.time - merge.first)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
