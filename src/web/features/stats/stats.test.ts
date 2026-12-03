import { describe, expect, it } from 'vitest';

import type { StatsPayload } from '../../../shared/api.ts';
import { commitsPerDay, contributors, punchCard, shadeScale, totals } from './aggregate.ts';
import { historyFor } from './links.ts';
import { addDays, addMonths, boundsOf, bucketOf, bucketStarts, dayKey, defaultGranularity, spanOf, startOfMonth, startOfWeek } from './range.ts';
import { validateStatsSearch } from './search.ts';

// Local-time arithmetic is checked in a zone with daylight saving time. (Vitest runs this in Node;
// the web tsconfig has no Node types, and nothing below reads the clock before this line.)
(globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env.TZ = 'Europe/Vilnius';

const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime() / 1000;

describe('local calendar', () => {
  it('starts weeks on Monday and months on the 1st, at local midnight', () => {
    expect(startOfWeek(local(2025, 1, 8, 15))).toBe(local(2025, 1, 6));
    expect(startOfWeek(local(2025, 1, 12, 23, 59))).toBe(local(2025, 1, 6));
    expect(startOfWeek(local(2025, 1, 13))).toBe(local(2025, 1, 13));
    expect(startOfMonth(local(2025, 3, 31, 12))).toBe(local(2025, 3, 1));
  });

  it('keeps midnights across daylight saving changes, and clamps months', () => {
    // Vilnius moves to summer time on 2025-03-30: that day has 23 hours.
    expect(addDays(local(2025, 3, 30), 1)).toBe(local(2025, 3, 31));
    expect(addDays(local(2025, 3, 30), 1) - local(2025, 3, 30)).toBe(23 * 3600);
    expect(addMonths(local(2025, 3, 31), -1)).toBe(local(2025, 2, 28));
    expect(addMonths(local(2024, 2, 29), 12)).toBe(local(2025, 2, 28));
    expect(dayKey(local(2025, 3, 4, 23, 30))).toBe('2025-03-04');
  });

  it('turns a range into bounds and a span to draw', () => {
    const now = local(2025, 8, 4, 11);
    expect(boundsOf('12m', now)).toEqual({ since: local(2024, 8, 5), until: local(2025, 8, 5) });
    expect(boundsOf('3m', now)).toEqual({ since: local(2025, 5, 5), until: local(2025, 8, 5) });
    expect(boundsOf('2024', now)).toEqual({ since: local(2024, 1, 1), until: local(2025, 1, 1) });
    expect(boundsOf('all', now)).toEqual({});
    const history = { first: local(2023, 5, 2, 10), last: local(2025, 7, 1, 18) };
    // This year is drawn up to today; all of the history from its first day to its last.
    expect(spanOf(boundsOf('2025', now), history, now)).toEqual({ from: local(2025, 1, 1), to: local(2025, 8, 5) });
    expect(spanOf({}, history, now)).toEqual({ from: local(2023, 5, 2), to: local(2025, 7, 2) });
    expect(spanOf({}, { first: null, last: null }, now)).toBeNull();
    expect(defaultGranularity({ from: local(2024, 8, 5), to: local(2025, 8, 5) })).toBe('week');
    expect(defaultGranularity({ from: local(2023, 5, 2), to: local(2025, 7, 2) })).toBe('month');
  });

  it('lists the weeks or months that overlap a span, and finds a time’s', () => {
    const span = { from: local(2025, 1, 8), to: local(2025, 1, 21) };
    const weeks = bucketStarts('week', span);
    expect(weeks).toEqual([local(2025, 1, 6), local(2025, 1, 13), local(2025, 1, 20)]);
    expect(bucketStarts('month', span)).toEqual([local(2025, 1, 1)]);
    expect(bucketOf(weeks, local(2025, 1, 19, 23))).toBe(1);
    expect(bucketOf(weeks, local(2025, 1, 5))).toBe(-1);
  });
});

/** Alice twice in the first week (one at night), bob once in the second, with line counts. */
function payload(): StatsPayload {
  return {
    snapshot: 's',
    ref: 'main',
    defaultBranch: 'main',
    refs: [
      { name: 'main', kind: 'local' },
      { name: 'v1', kind: 'tag' },
    ],
    since: null,
    until: null,
    history: { commits: 3, first: local(2025, 1, 6, 9), last: local(2025, 1, 14, 12) },
    excluded: { patterns: [], commits: 0, additions: 0, deletions: 0 },
    authors: [
      { name: 'Alice Smith', email: 'alice@example.com' },
      { name: 'Bob Jones', email: 'bob@example.com' },
    ],
    commits: {
      author: [1, 0, 0],
      time: [local(2025, 1, 14, 12), local(2025, 1, 7, 23, 30), local(2025, 1, 6, 9)],
      // Bob on UTC-5; Alice on UTC+2.
      tz: [-300, 120, 120],
      additions: [10, 3, 100],
      deletions: [2, 1, 0],
      files: [1, 1, 4],
    },
  };
}

describe('grouping', () => {
  const span = { from: local(2025, 1, 6), to: local(2025, 1, 20) };

  it('counts per week and per person, busiest first by the measure', () => {
    const byCommits = contributors(payload(), 'week', span, 'commits');
    expect(byCommits.starts).toEqual([local(2025, 1, 6), local(2025, 1, 13)]);
    expect(byCommits.end).toBe(local(2025, 1, 20));
    expect(byCommits.total).toEqual({ commits: [2, 1], additions: [103, 10], deletions: [1, 2], people: [1, 1] });
    expect(byCommits.people.map((p) => [p.name, p.commits, p.additions, p.deletions])).toEqual([
      ['Alice Smith', 2, 103, 1],
      ['Bob Jones', 1, 10, 2],
    ]);
    expect(byCommits.people[0]!.series.commits).toEqual([2, 0]);
    expect(byCommits.people[0]).toMatchObject({ first: local(2025, 1, 6, 9), last: local(2025, 1, 7, 23, 30) });
    const byLines = contributors({ ...payload(), commits: { ...payload().commits, additions: [500, 3, 100] } }, 'week', span, 'lines');
    expect(byLines.people.map((p) => p.name)).toEqual(['Bob Jones', 'Alice Smith']);
  });

  it('counts per local day, shades by quartile, and punches each author’s own clock', () => {
    expect(commitsPerDay(payload(), span)).toEqual(
      new Map([
        ['2025-01-14', 1],
        ['2025-01-07', 1],
        ['2025-01-06', 1],
      ]),
    );
    const shade = shadeScale([1, 1, 2, 3, 10, 0]);
    expect([0, 1, 2, 3, 4, 10].map(shade)).toEqual([0, 1, 2, 3, 4, 4]);
    expect(shadeScale([])(3)).toBe(0);
    const cells = punchCard(payload());
    // Bob: Tuesday 12:00 Vilnius is 05:00 his time; Alice's 23:30 Vilnius is 23:30 hers (UTC+2 both, in winter).
    expect(cells[1]![5]).toBe(1);
    expect(cells[1]![23]).toBe(1);
    expect(cells[0]![9]).toBe(1);
    expect(cells.flat().reduce((a, b) => a + b, 0)).toBe(3);
    expect(totals(payload())).toEqual({ commits: 3, people: 2, additions: 113, deletions: 3, days: 3 });
  });
});

describe('links to History', () => {
  it('searches for the person and days, leaves merges out and shows the branch only', () => {
    expect(historyFor(payload(), { author: 'Alice Smith', from: local(2025, 1, 6), to: local(2025, 1, 13) })).toEqual({
      q: 'author:"Alice Smith" after:2025-01-06 before:2025-01-13 merges:none',
      matches: 'hide',
      show: 'main',
    });
    expect(historyFor({ ...payload(), ref: 'v1' }, { from: local(2025, 1, 6), to: local(2025, 1, 7) })).toEqual({
      q: 'after:2025-01-06 before:2025-01-07 merges:none',
      matches: 'hide',
    });
    expect(historyFor({ ...payload(), ref: null }, { author: 'bob' })).toEqual({ q: 'author:bob merges:none', matches: 'hide' });
  });
});

describe('URL', () => {
  it('keeps what it understands', () => {
    expect(validateStatsSearch({ ref: 'main', range: '2024', by: 'month', measure: 'lines', excl: '0' })).toEqual({
      ref: 'main',
      range: '2024',
      by: 'month',
      measure: 'lines',
      excl: '0',
    });
    expect(validateStatsSearch({ ref: 'a\nb', range: '12m', by: 'day', measure: 'commits', excl: '1' })).toEqual({});
    expect(validateStatsSearch({ range: '1850' })).toEqual({});
  });
});
