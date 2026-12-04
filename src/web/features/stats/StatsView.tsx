import { getRouteApi, Link } from '@tanstack/react-router';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';

import { ALL_REFS, STATS_COMMIT_LIMIT, type StatsPayload } from '../../../shared/api.ts';
import { Segmented } from '../../components/Controls.tsx';
import { errorMessage, ViewMessage } from '../../components/Screens.tsx';
import { ApiError } from '../../lib/api.ts';
import { cx } from '../../lib/cx.ts';
import { numberFormat, plural } from '../../lib/format.ts';
import { useNow } from '../../lib/useNow.ts';
import { setShownSnapshot } from '../repo/freshness.ts';
import { ActivityCard } from './Activity.tsx';
import { totals, type Measure } from './aggregate.ts';
import { ContributorsCard } from './Contributors.tsx';
import { HabitsCard } from './Habits.tsx';
import { HotspotsCard } from './Hotspots.tsx';
import { boundsOf, defaultGranularity, spanOf, type Granularity, type Span } from './range.ts';
import { apiRef, type RangeKey, type StatsSearch } from './search.ts';
import { useStats } from './useStats.ts';

const route = getRouteApi('/r/$repoId/stats');

const SELECT = 'max-w-56 rounded border border-zinc-300 bg-[var(--page-bg)] px-1 py-0.5 text-zinc-800 dark:border-zinc-700 dark:text-zinc-200';
const RANGES: ReadonlyArray<{ value: RangeKey; label: string }> = [
  { value: '3m', label: 'Last 3 months' },
  { value: '6m', label: 'Last 6 months' },
  { value: '12m', label: 'Last 12 months' },
  { value: 'all', label: 'All time' },
];

/**
 * PLAN §4/§8 Stats: who works when, from the commits of a branch (the default one unless picked)
 * in a date range. Filters sit in one row above the charts; every chart element links to History.
 */
export function StatsView() {
  const { repoId } = route.useParams();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  // The range ends with today; it moves on at midnight (useNow ticks every minute).
  const now = useNow(60_000);
  const today = Math.floor(new Date(now * 1000).setHours(0, 0, 0, 0) / 1000);
  const range: RangeKey = search.range ?? '12m';
  const bounds = useMemo(() => boundsOf(range, today), [range, today]);
  const query = useStats(repoId, { ref: apiRef(search), ...bounds, exclude: search.excl !== '0' });
  const state = query.data;

  const error = query.error ?? (state?.failure ? new Error(state.failure) : null);
  // While other numbers load, the last ones stay on screen, dimmed (not when these failed).
  const last = useRef<{ repoId: string; stats: StatsPayload } | null>(null);
  if (state?.stats) last.current = { repoId, stats: state.stats };
  const stats = state?.stats ?? (!error && last.current?.repoId === repoId ? last.current.stats : null);
  const loading = !state?.stats || query.isFetching;

  useEffect(() => {
    if (state?.stats) setShownSnapshot(repoId, state.stats.snapshot);
  }, [repoId, state?.stats]);
  // What the charts draw: the range up to today (all of the history: its first day to its last), by week or month.
  const span = useMemo(() => (stats ? spanOf(boundsOfStats(stats), stats.history, today) : null), [stats, today]);
  const by: Granularity = search.by ?? defaultGranularity(span);

  // Each change is a step that Back retraces (PLAN §7).
  const update = useCallback((patch: StatsSearch) => void navigate({ search: (previous) => cleanSearch({ ...previous, ...patch }) }), [navigate]);

  const toolbar = (
    <Toolbar
      repoId={repoId}
      search={search}
      range={range}
      stats={stats}
      by={by}
      defaultBy={defaultGranularity(span)}
      progress={stats ? (state?.progress ?? null) : null}
      loading={loading}
      onChange={update}
    />
  );

  if (!stats) {
    return (
      <div className="flex min-h-0 flex-1 flex-col" aria-label="Stats">
        {toolbar}
        {error ? (
          <ViewMessage title="Couldn’t count the commits">
            {errorMessage(error)}
            {error instanceof ApiError && error.code === 'ref_not_found' && (
              <>
                {' '}
                <button type="button" className="text-sky-700 hover:underline dark:text-sky-300" onClick={() => update({ ref: undefined })}>
                  Show the default branch
                </button>
              </>
            )}
          </ViewMessage>
        ) : (
          <ViewMessage title={state?.progress ? 'Counting what each commit changed…' : 'Loading stats…'}>
            {state?.progress && <ProgressText progress={state.progress} />}
          </ViewMessage>
        )}
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col" aria-label="Stats">
      {toolbar}
      {error && (
        <p role="alert" className="border-b border-zinc-200 px-3 py-1 text-xs text-red-700 dark:border-zinc-800 dark:text-red-400">
          {errorMessage(error)}
        </p>
      )}
      <Notes stats={stats} />
      <StatsBody repoId={repoId} stats={stats} search={search} range={range} span={span} by={by} dimmed={loading} onChange={update} />
    </div>
  );
}

interface BodyProps {
  repoId: string;
  stats: StatsPayload;
  search: StatsSearch;
  range: RangeKey;
  span: Span | null;
  by: Granularity;
  dimmed: boolean;
  onChange(patch: StatsSearch): void;
}

function StatsBody({ repoId, stats, search, range, span, by, dimmed, onChange }: BodyProps) {
  const measure: Measure = search.measure ?? 'commits';
  const sums = useMemo(() => totals(stats), [stats]);

  if (!span || sums.commits === 0) {
    return (
      <ViewMessage title="No commits to count">
        {stats.history.commits === 0
          ? 'This branch has no commits (merges aren’t counted).'
          : `None of the ${plural(stats.history.commits, 'commit')} on ${refName(stats)} is from ${rangeWords(range)}.`}{' '}
        {range !== 'all' && (
          <button type="button" className="text-sky-700 hover:underline dark:text-sky-300" onClick={() => onChange({ range: 'all' })}>
            Show all time
          </button>
        )}
      </ViewMessage>
    );
  }
  return (
    <div className={cx('min-h-0 flex-1 overflow-auto transition-opacity', dimmed && 'opacity-60')} data-stats-body>
      <div className="mx-auto flex max-w-[110rem] flex-col gap-4 p-4">
        <Tiles stats={stats} sums={sums} />
        <div className="grid gap-4 2xl:grid-cols-2">
          <ContributorsCard
            repoId={repoId}
            stats={stats}
            span={span}
            by={by}
            measure={measure}
            onMeasure={(next) => onChange({ measure: next === 'lines' ? 'lines' : undefined })}
          />
          <ActivityCard repoId={repoId} stats={stats} span={span} />
          <HotspotsCard
            repoId={repoId}
            stats={stats}
            span={span}
            view={search.files === 'tree' ? 'tree' : 'list'}
            sort={search.sort ?? 'commits'}
            onView={(view) => onChange({ files: view === 'tree' ? 'tree' : undefined })}
            onSort={(sort) => onChange({ sort: sort === 'commits' ? undefined : sort })}
          />
          <HabitsCard repoId={repoId} stats={stats} span={span} by={by} />
        </div>
      </div>
    </div>
  );
}

/** The headline numbers. */
function Tiles({ stats, sums }: { stats: StatsPayload; sums: ReturnType<typeof totals> }) {
  const tiles: Array<{ label: string; value: string; detail?: string }> = [
    { label: 'Commits', value: numberFormat.format(sums.commits), detail: 'merges left out' },
    { label: 'People', value: numberFormat.format(sums.people) },
    stats.contentsMissing
      ? { label: 'Lines changed', value: '—', detail: 'not stored locally' }
      : { label: 'Lines changed', value: `+${numberFormat.format(sums.additions)} −${numberFormat.format(sums.deletions)}` },
    { label: 'Days with commits', value: numberFormat.format(sums.days) },
  ];
  return (
    <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4" data-stats-tiles>
      {tiles.map((tile) => (
        <div key={tile.label} className="rounded-lg border border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <dt className="text-xs text-zinc-500 dark:text-zinc-400">{tile.label}</dt>
          <dd className="mt-1 text-2xl font-semibold" data-tile={tile.label}>
            {tile.value}
          </dd>
          {tile.detail && <dd className="text-xs text-zinc-500 dark:text-zinc-400">{tile.detail}</dd>}
        </div>
      ))}
    </dl>
  );
}

interface ToolbarProps {
  repoId: string;
  search: StatsSearch;
  range: RangeKey;
  stats: StatsPayload | null;
  /** Columns per week or month, and which of them is the range's default. */
  by: Granularity;
  defaultBy: Granularity;
  progress: { done: number; total: number } | null;
  loading: boolean;
  onChange(patch: StatsSearch): void;
}

/** One row of filters above the charts: the date range first, then the branch and the excluded paths. */
function Toolbar({ repoId, search, range, stats, by, defaultBy, progress, loading, onChange }: ToolbarProps) {
  const years = useMemo(() => {
    if (!stats?.history.first || !stats.history.last) return [];
    const list: string[] = [];
    for (let year = new Date(stats.history.last * 1000).getFullYear(); year >= new Date(stats.history.first * 1000).getFullYear(); year--) list.push(String(year));
    return list;
  }, [stats?.history.first, stats?.history.last]);
  const refValue = search.ref ?? stats?.defaultBranch ?? '';
  return (
    <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-zinc-200 px-3 py-1 text-xs dark:border-zinc-800">
      <label className="flex items-center gap-1 text-zinc-500 dark:text-zinc-400">
        Range
        <select aria-label="Date range" className={SELECT} value={range} onChange={(event) => onChange({ range: event.target.value === '12m' ? undefined : (event.target.value as RangeKey & StatsSearch['range']) })}>
          {RANGES.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
          {years.length > 0 && (
            <optgroup label="Year">
              {years.map((year) => (
                <option key={year} value={year}>
                  {year}
                </option>
              ))}
            </optgroup>
          )}
          {range !== '12m' && range !== '3m' && range !== '6m' && range !== 'all' && !years.includes(range) && <option value={range}>{range}</option>}
        </select>
      </label>
      <label className="flex items-center gap-1 text-zinc-500 dark:text-zinc-400">
        Branch
        <select
          aria-label="Branch or tag"
          className={SELECT}
          value={refValue}
          onChange={(event) => onChange({ ref: event.target.value === stats?.defaultBranch ? undefined : event.target.value })}
        >
          {!stats && <option value={refValue}>{refValue || 'default branch'}</option>}
          {stats && <RefOptions stats={stats} current={refValue} />}
        </select>
      </label>
      {stats && <Excludes repoId={repoId} stats={stats} counting={search.excl === '0'} onChange={onChange} />}
      {stats && (
        <Segmented
          label="Columns per"
          value={by}
          options={[
            { value: 'week', label: 'Weeks', title: 'A column per week (Monday to Sunday) in the charts over time' },
            { value: 'month', label: 'Months', title: 'A column per month in the charts over time' },
          ]}
          onChange={(next) => onChange({ by: next === defaultBy ? undefined : next })}
        />
      )}
      <span className="ml-auto flex items-center gap-2 text-zinc-500 dark:text-zinc-400" data-stats-status>
        {progress ? <ProgressText progress={progress} /> : loading ? stats && 'Loading…' : stats && <>{plural(stats.history.commits, 'commit')} on {refName(stats)} in all</>}
      </span>
    </div>
  );
}

function RefOptions({ stats, current }: { stats: StatsPayload; current: string }) {
  const branches = stats.refs.filter((ref) => ref.kind !== 'tag');
  const tags = stats.refs.filter((ref) => ref.kind === 'tag');
  const known = current === ALL_REFS || stats.refs.some((ref) => ref.name === current);
  return (
    <>
      <option value={ALL_REFS}>Every branch and tag</option>
      {!known && current !== '' && <option value={current}>{current} (not found)</option>}
      <optgroup label="Branches">
        {branches.map((ref) => (
          <option key={`b:${ref.name}`} value={ref.name}>
            {ref.name === stats.defaultBranch ? `${ref.name} (default)` : ref.name}
          </option>
        ))}
      </optgroup>
      {tags.length > 0 && (
        <optgroup label="Tags">
          {tags.map((ref) => (
            <option key={`t:${ref.name}`} value={ref.name}>
              {ref.name}
            </option>
          ))}
        </optgroup>
      )}
    </>
  );
}

/** "Excluding 14 patterns": what they are, what they left out, a switch to count everything, and Settings. */
function Excludes({ repoId, stats, counting, onChange }: { repoId: string; stats: StatsPayload; counting: boolean; onChange(patch: StatsSearch): void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useId();
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);
  const { excluded } = stats;
  const label = counting ? 'Counting every path' : excluded.patterns.length === 0 ? 'No excluded paths' : `Excluding ${plural(excluded.patterns.length, 'pattern')}`;
  return (
    <div ref={box} className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        className="rounded border border-zinc-300 px-2 py-0.5 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
        onClick={() => setOpen(!open)}
        data-excludes
      >
        {label} ▾
      </button>
      {open && (
        <div id={panel} className="absolute top-full left-0 z-20 mt-1 flex w-80 flex-col gap-2 rounded-lg border border-zinc-200 bg-[var(--page-bg)] p-3 shadow-lg dark:border-zinc-700" data-excludes-panel>
          {counting ? (
            <p>Changes in the excluded paths count too, here. Settings lists the paths left out otherwise.</p>
          ) : excluded.patterns.length === 0 ? (
            <p>Every path counts: Settings lists none to leave out.</p>
          ) : (
            <>
              <p>
                Lines changed in these paths don’t count: lockfiles, build output and the like.{' '}
                {excluded.commits > 0 || excluded.additions + excluded.deletions > 0 ? (
                  <>
                    {stats.contentsMissing ? 'Here they left out some files' : `Here they left out +${numberFormat.format(excluded.additions)} −${numberFormat.format(excluded.deletions)} lines`}
                    {excluded.commits > 0 && <>; {plural(excluded.commits, 'commit')} changed nothing else and count{excluded.commits === 1 ? 's' : ''} without lines</>}.
                  </>
                ) : (
                  'Here they left out nothing.'
                )}
              </p>
              <ul className="flex max-h-40 flex-wrap gap-1 overflow-auto">
                {excluded.patterns.map((pattern) => (
                  <li key={pattern}>
                    <code className="rounded bg-zinc-100 px-1 dark:bg-zinc-800">{pattern}</code>
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="flex items-center gap-3 border-t border-zinc-200 pt-2 dark:border-zinc-800">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={counting} onChange={(event) => onChange({ excl: event.target.checked ? '0' : undefined })} />
              Count them too
            </label>
            <Link to="/r/$repoId/settings" params={{ repoId }} className="ml-auto text-sky-700 hover:underline dark:text-sky-300">
              Edit in Settings
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

/** Warnings about what the numbers can't include. */
function Notes({ stats }: { stats: StatsPayload }) {
  const notes: string[] = [];
  if (stats.contentsMissing) {
    notes.push('This repository is a partial clone without the file contents, and gittree doesn’t download them: commits and files count, lines don’t.');
  }
  if (stats.shallow) notes.push('This is a shallow clone: what its oldest commits changed isn’t known, so they count without files or lines.');
  if (stats.truncated) notes.push(`More than ${numberFormat.format(STATS_COMMIT_LIMIT)} commits are in this range: only the newest are counted.`);
  if (notes.length === 0) return null;
  return (
    <div className="border-b border-zinc-200 px-3 py-1 text-xs text-amber-700 dark:border-zinc-800 dark:text-amber-400" data-stats-notes>
      {notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
    </div>
  );
}

function ProgressText({ progress }: { progress: { done: number; total: number } }) {
  return (
    <span className="flex items-center gap-2" data-stats-progress>
      <progress className="h-1.5 w-24" max={Math.max(1, progress.total)} value={progress.done} />
      Counting what {plural(progress.total, 'commit')} changed: {numberFormat.format(progress.done)} done
    </span>
  );
}

/** The range the stats were counted for. */
function boundsOfStats(stats: StatsPayload): { since?: number; until?: number } {
  return { ...(stats.since !== null ? { since: stats.since } : {}), ...(stats.until !== null ? { until: stats.until } : {}) };
}

function refName(stats: StatsPayload): string {
  return stats.ref === null ? 'every branch and tag' : stats.ref;
}

function rangeWords(range: RangeKey): string {
  const preset = RANGES.find((option) => option.value === range);
  return preset ? `the ${preset.label.toLowerCase()}` : range;
}

/** Drops empty values so they don't linger in the URL. */
function cleanSearch(search: StatsSearch): StatsSearch {
  const clean: StatsSearch = {};
  for (const [key, value] of Object.entries(search) as Array<[keyof StatsSearch, unknown]>) {
    if (value !== undefined && value !== '') (clean as Record<string, unknown>)[key] = value;
  }
  return clean;
}
