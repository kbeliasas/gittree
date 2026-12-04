import type { Habits, LandingKind } from '../../../shared/api.ts';
import { bucketOf, bucketStarts, nextBucket, type Granularity, type Span } from './range.ts';

export const KINDS: readonly LandingKind[] = ['merge', 'squash', 'direct'];

/** Per week or month: how many commits landed on the line, by kind. */
export interface Landings {
  starts: number[];
  end: number;
  merge: number[];
  squash: number[];
  direct: number[];
  total: number[];
}

export function landings(habits: Habits, by: Granularity, span: Span): Landings {
  const starts = bucketStarts(by, span);
  const zeros = () => new Array<number>(starts.length).fill(0);
  const result: Landings = {
    starts,
    end: starts.length > 0 ? nextBucket(by, starts.at(-1)!) : span.to,
    merge: zeros(),
    squash: zeros(),
    direct: zeros(),
    total: zeros(),
  };
  habits.line.time.forEach((time, i) => {
    const bucket = bucketOf(starts, time);
    if (bucket === -1 || time >= span.to) return;
    result[habits.line.kind[i]!][bucket]!++;
    result.total[bucket]!++;
  });
  return result;
}

export function kindCounts(habits: Habits): Record<LandingKind, number> {
  const counts: Record<LandingKind, number> = { merge: 0, squash: 0, direct: 0 };
  for (const kind of habits.line.kind) counts[kind]++;
  return counts;
}

export type Merge = Habits['merges'][number];

/** How long each merged branch lived: from its oldest commit to the merge. Merges that brought no commits have none. */
export function lifetimes(habits: Habits): Array<{ merge: Merge; seconds: number }> {
  return habits.merges.flatMap((merge) => (merge.first === null ? [] : [{ merge, seconds: Math.max(0, merge.time - merge.first) }]));
}

/** The median and the middle half (quartiles, interpolated); null for none. */
export function spread(values: readonly number[]): { median: number; lower: number; upper: number } | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => {
    const position = q * (sorted.length - 1);
    const low = Math.floor(position);
    const high = Math.ceil(position);
    return sorted[low]! + (sorted[high]! - sorted[low]!) * (position - low);
  };
  return { median: at(0.5), lower: at(0.25), upper: at(0.75) };
}

const DAY = 86_400;
/** Lifetime groups: up to a day, 3 days, a week, 2 weeks, 4 weeks, 3 months, and longer. */
export const LIFETIME_GROUPS: ReadonlyArray<{ label: string; below: number }> = [
  { label: 'under a day', below: DAY },
  { label: '1–3 days', below: 3 * DAY },
  { label: '3–7 days', below: 7 * DAY },
  { label: '1–2 weeks', below: 14 * DAY },
  { label: '2–4 weeks', below: 28 * DAY },
  { label: '1–3 months', below: 91 * DAY },
  { label: 'longer', below: Number.POSITIVE_INFINITY },
];

export function lifetimeGroups(seconds: readonly number[]): number[] {
  const counts = LIFETIME_GROUPS.map(() => 0);
  for (const value of seconds) counts[LIFETIME_GROUPS.findIndex((group) => value < group.below)]!++;
  return counts;
}
