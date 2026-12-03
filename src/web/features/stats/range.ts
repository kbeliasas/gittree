import type { RangeKey } from './search.ts';

/**
 * Calendar arithmetic in the browser's time zone, on unix seconds: days, weeks (from Monday) and
 * months start at local midnight, and the History search's `after:` / `before:` read dates the same
 * way, so a column's link finds exactly its commits. Date objects keep daylight saving right.
 */
export type Granularity = 'week' | 'month';

const at = (seconds: number) => new Date(seconds * 1000);
const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

export function startOfDay(time: number): number {
  const date = at(time);
  date.setHours(0, 0, 0, 0);
  return seconds(date);
}

/** Monday 00:00 of the week `time` is in. */
export function startOfWeek(time: number): number {
  const date = at(startOfDay(time));
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return seconds(date);
}

export function startOfMonth(time: number): number {
  const date = at(startOfDay(time));
  date.setDate(1);
  return seconds(date);
}

export function addDays(time: number, days: number): number {
  const date = at(time);
  date.setDate(date.getDate() + days);
  return seconds(date);
}

/** The same day `months` months away, or that month's last day when it is shorter. */
export function addMonths(time: number, months: number): number {
  const date = at(time);
  const day = date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() + months);
  const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  date.setDate(Math.min(day, last));
  return seconds(date);
}

/** `2025-03-04`: the local date, as the History search writes it. */
export function dayKey(time: number): string {
  const date = at(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** What to ask the server for: author dates from `since`, before `until`; neither for all of the history. */
export interface Bounds {
  since?: number;
  until?: number;
}

const MONTHS: Partial<Record<RangeKey, number>> = { '3m': 3, '6m': 6, '12m': 12 };

/** The last N months end with today; a year is January to December. */
export function boundsOf(range: RangeKey, now: number): Bounds {
  if (range === 'all') return {};
  const months = MONTHS[range];
  if (months !== undefined) {
    const tomorrow = addDays(startOfDay(now), 1);
    return { since: addMonths(tomorrow, -months), until: tomorrow };
  }
  const year = Number(range);
  return { since: seconds(new Date(year, 0, 1)), until: seconds(new Date(year + 1, 0, 1)) };
}

/** The stretch the charts draw: the range, cut off at today; all of the history: its first day to its last. */
export interface Span {
  from: number;
  to: number;
}

export function spanOf(bounds: Bounds, history: { first: number | null; last: number | null }, now: number): Span | null {
  const tomorrow = addDays(startOfDay(now), 1);
  if (bounds.since !== undefined && bounds.until !== undefined) {
    const to = Math.min(bounds.until, tomorrow);
    // A year still to come is drawn whole (and empty).
    return { from: bounds.since, to: to > bounds.since ? to : bounds.until };
  }
  if (history.first === null || history.last === null) return null;
  return { from: startOfDay(history.first), to: addDays(startOfDay(history.last), 1) };
}

/** Weeks for a year or so, months beyond. */
export function defaultGranularity(span: Span | null): Granularity {
  return span !== null && span.to - span.from > 400 * 86_400 ? 'month' : 'week';
}

/** The starts of the weeks or months that overlap the span, oldest first. */
export function bucketStarts(by: Granularity, span: Span): number[] {
  const starts: number[] = [];
  for (let start = by === 'week' ? startOfWeek(span.from) : startOfMonth(span.from); start < span.to; start = nextBucket(by, start)) {
    starts.push(start);
  }
  return starts;
}

export function nextBucket(by: Granularity, start: number): number {
  return by === 'week' ? addDays(start, 7) : addMonths(start, 1);
}

/** The bucket `time` falls in (the last start at or before it); -1 before the first. */
export function bucketOf(starts: readonly number[], time: number): number {
  let low = 0;
  let high = starts.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (starts[mid]! <= time) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found;
}
