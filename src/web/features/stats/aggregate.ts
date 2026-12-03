import type { StatsPayload } from '../../../shared/api.ts';
import { bucketOf, bucketStarts, dayKey, nextBucket, type Granularity, type Span } from './range.ts';

/**
 * PLAN §8 Stats, grouped in the browser: the server sends each counted commit (author, time, the
 * author's UTC offset, lines and files), and these group them by week or month, by day, by person
 * and by weekday and hour, in the browser's time zone (the punch card: in each author's own).
 */
export type Measure = 'commits' | 'lines';

/** Per bucket: commits, lines added and removed. */
export interface Series {
  commits: number[];
  additions: number[];
  deletions: number[];
}

export interface Person {
  /** Index into the payload's authors. */
  author: number;
  name: string;
  email: string;
  commits: number;
  additions: number;
  deletions: number;
  /** Author dates of the oldest and the newest counted commit. */
  first: number;
  last: number;
  series: Series;
}

export interface Contributors {
  by: Granularity;
  /** Bucket starts, oldest first; bucket i ends where i + 1 starts (the last at `end`). */
  starts: number[];
  end: number;
  total: Series & { people: number[] };
  /** Busiest first, by the measure; ties by name. */
  people: Person[];
}

const emptySeries = (n: number): Series => ({ commits: new Array<number>(n).fill(0), additions: new Array<number>(n).fill(0), deletions: new Array<number>(n).fill(0) });

export function contributors(stats: StatsPayload, by: Granularity, span: Span, measure: Measure): Contributors {
  const starts = bucketStarts(by, span);
  const n = starts.length;
  const total = { ...emptySeries(n), people: new Array<number>(n).fill(0) };
  const people = new Map<number, Person>();
  const seen = new Set<string>(); // "bucket:author", for the people per bucket
  const { author, time, additions, deletions } = stats.commits;
  for (let i = 0; i < time.length; i++) {
    const t = time[i]!;
    const bucket = bucketOf(starts, t);
    if (bucket === -1 || t >= span.to) continue;
    const who = author[i]!;
    let person = people.get(who);
    if (!person) {
      const info = stats.authors[who]!;
      person = { author: who, name: info.name, email: info.email, commits: 0, additions: 0, deletions: 0, first: t, last: t, series: emptySeries(n) };
      people.set(who, person);
    }
    const added = additions[i]!;
    const removed = deletions[i]!;
    person.commits++;
    person.additions += added;
    person.deletions += removed;
    person.first = Math.min(person.first, t);
    person.last = Math.max(person.last, t);
    person.series.commits[bucket]!++;
    person.series.additions[bucket]! += added;
    person.series.deletions[bucket]! += removed;
    total.commits[bucket]!++;
    total.additions[bucket]! += added;
    total.deletions[bucket]! += removed;
    const key = `${bucket}:${who}`;
    if (!seen.has(key)) {
      seen.add(key);
      total.people[bucket]!++;
    }
  }
  const size = (person: Person) => (measure === 'lines' ? person.additions + person.deletions : person.commits);
  const sorted = [...people.values()].sort((a, b) => size(b) - size(a) || b.commits - a.commits || a.name.localeCompare(b.name));
  return { by, starts, end: n > 0 ? nextBucket(by, starts[n - 1]!) : span.to, total, people: sorted };
}

/** Commits per local day ("2025-03-04"), within the span. */
export function commitsPerDay(stats: StatsPayload, span: Span): Map<string, number> {
  const days = new Map<string, number>();
  for (const t of stats.commits.time) {
    if (t < span.from || t >= span.to) continue;
    const key = dayKey(t);
    days.set(key, (days.get(key) ?? 0) + 1);
  }
  return days;
}

/**
 * Four shades for days with commits, by quartile of those days' counts (as GitHub does), so one
 * busy day doesn't leave every other one in the palest shade. 0 is a day without commits.
 */
export function shadeScale(counts: Iterable<number>): (count: number) => 0 | 1 | 2 | 3 | 4 {
  const sorted = [...counts].filter((count) => count > 0).sort((a, b) => a - b);
  if (sorted.length === 0) return () => 0;
  const quartile = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
  const limits = [quartile(0.25), quartile(0.5), quartile(0.75)];
  return (count) => {
    if (count <= 0) return 0;
    if (count <= limits[0]!) return 1;
    if (count <= limits[1]!) return 2;
    if (count <= limits[2]!) return 3;
    return 4;
  };
}

/** Commits per weekday (0 Monday … 6 Sunday) and hour, on each author's own clock. */
export function punchCard(stats: StatsPayload): number[][] {
  const cells = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const { time, tz } = stats.commits;
  for (let i = 0; i < time.length; i++) {
    // The author's wall-clock time, read as if it were UTC.
    const local = new Date((time[i]! + tz[i]! * 60) * 1000);
    cells[(local.getUTCDay() + 6) % 7]![local.getUTCHours()]!++;
  }
  return cells;
}

export interface Totals {
  commits: number;
  people: number;
  additions: number;
  deletions: number;
  /** Local days with commits. */
  days: number;
}

export function totals(stats: StatsPayload): Totals {
  const { author, time, additions, deletions } = stats.commits;
  return {
    commits: time.length,
    people: new Set(author).size,
    additions: additions.reduce((sum, n) => sum + n, 0),
    deletions: deletions.reduce((sum, n) => sum + n, 0),
    days: new Set(time.map(dayKey)).size,
  };
}
