import { describe, expect, it } from 'vitest';

import type { Habits, HotspotNode, Hotspots, StatsPayload } from '../../../shared/api.ts';
import { commitsPerDay, contributors, punchCard, shadeScale, totals } from './aggregate.ts';
import { kindCounts, landings, lifetimeGroups, lifetimes, spread } from './habits.ts';
import { childrenOf, fileList, measureOf, ownersOf, parentOf, treeRows } from './hotspots.ts';
import { historyFor, lineHistoryFor } from './links.ts';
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
    hotspots: { at: null, nodes: [], deleted: { files: 0, commits: 0, additions: 0, deletions: 0 } },
    habits: null,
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

describe('File hotspots in the browser', () => {
  const node = (path: string, folder: boolean, commits: number, additions: number, deletions: number, owners: Array<[number, number, number]> = [], people = owners.length): HotspotNode => ({
    path,
    folder,
    commits,
    additions,
    deletions,
    owners,
    people,
  });
  const hotspots: Hotspots = {
    at: null,
    deleted: { files: 0, commits: 0, additions: 0, deletions: 0 },
    nodes: [
      node('', true, 5, 130, 10),
      node('README.md', false, 3, 3, 1),
      node('src', true, 4, 127, 9),
      node('src/a.ts', false, 2, 100, 0, [[0, 1, 90], [1, 1, 10]], 3),
      node('src/lib', true, 2, 27, 9),
      node('src/lib/b10.ts', false, 1, 7, 9),
      node('src/lib/b2.ts', false, 1, 20, 0),
    ],
  };

  it('lists files by commits, lines or name, folders out', () => {
    expect(fileList(hotspots, 'commits').map((n) => n.path)).toEqual(['README.md', 'src/a.ts', 'src/lib/b2.ts', 'src/lib/b10.ts']);
    expect(fileList(hotspots, 'lines').map((n) => n.path)).toEqual(['src/a.ts', 'src/lib/b2.ts', 'src/lib/b10.ts', 'README.md']);
    // Names in reading order: b2 before b10.
    expect(fileList(hotspots, 'name').map((n) => n.path)).toEqual(['README.md', 'src/a.ts', 'src/lib/b2.ts', 'src/lib/b10.ts']);
    expect(measureOf(hotspots.nodes[1]!, 'lines')).toBe(4);
  });

  it('shows the top folder’s entries, and the entries of the open folders', () => {
    const children = childrenOf(hotspots, 'commits');
    expect(treeRows(children, new Set()).map((row) => [row.node.path, row.depth, row.open])).toEqual([
      ['src', 0, false],
      ['README.md', 0, false],
    ]);
    // Equal commits: more lines first.
    expect(treeRows(children, new Set(['src', 'src/lib'])).map((row) => row.node.path)).toEqual(['src', 'src/a.ts', 'src/lib', 'src/lib/b2.ts', 'src/lib/b10.ts', 'README.md']);
    expect(parentOf('src/lib/b2.ts')).toBe('src/lib');
    expect(parentOf('README.md')).toBe('');
  });

  it('names who changed a file most, by the measure', () => {
    const a = hotspots.nodes[3]!;
    expect(ownersOf(a, 'commits')).toEqual({ owners: [{ author: 0, share: 0.5 }, { author: 1, share: 0.5 }], more: 1 });
    expect(ownersOf(a, 'lines', 1)).toEqual({ owners: [{ author: 0, share: 0.9 }], more: 2 });
  });

  it('links a file to History under every name it had (glob characters escaped, as the palette does)', () => {
    expect(historyFor(payload(), { paths: ['src/lib/util.ts', 'src/util.ts', 'odd [1].ts'], from: local(2025, 1, 6), to: local(2025, 2, 1) })).toEqual({
      q: 'after:2025-01-06 before:2025-02-01 path:src/lib/util.ts path:src/util.ts path:"odd \\\\[1\\\\].ts" merges:none',
      matches: 'hide',
      show: 'main',
    });
  });
});

describe('Branch & merge habits in the browser', () => {
  const habits: Habits = {
    branch: 'main',
    line: {
      time: [local(2025, 1, 14, 12), local(2025, 1, 13, 9), local(2025, 1, 8, 10), local(2025, 1, 6, 9)],
      kind: ['merge', 'squash', 'direct', 'merge'],
    },
    merges: [
      { sha: 'b'.repeat(40), time: local(2025, 1, 14, 12), subject: "Merge branch 'y'", branch: 'y', commits: 3, first: local(2025, 1, 4, 12) },
      { sha: 'a'.repeat(40), time: local(2025, 1, 6, 9), subject: 'Merge topics', branch: null, commits: 0, first: null },
    ],
  };
  const span = { from: local(2025, 1, 6), to: local(2025, 1, 20) };

  it('counts landings per week by kind', () => {
    const data = landings(habits, 'week', span);
    expect(data).toMatchObject({ merge: [1, 1], squash: [0, 1], direct: [1, 0], total: [2, 2] });
    expect(kindCounts(habits)).toEqual({ merge: 2, squash: 1, direct: 1 });
  });

  it('measures how long merged branches lived', () => {
    const lives = lifetimes(habits);
    expect(lives.map((life) => life.seconds)).toEqual([10 * 86_400]);
    expect(spread([1, 2, 3, 4])).toEqual({ median: 2.5, lower: 1.75, upper: 3.25 });
    expect(spread([])).toBeNull();
    expect(lifetimeGroups([3600, 2 * 86_400, 10 * 86_400, 400 * 86_400])).toEqual([1, 1, 0, 1, 0, 0, 1]);
  });

  it('links a week to the line in History, and a merge to its commit', () => {
    const stats = { refs: payload().refs, defaultBranch: 'main' };
    expect(lineHistoryFor(stats, 'main', { from: local(2025, 1, 6), to: local(2025, 1, 13) })).toEqual({
      show: 'main',
      fp: true,
      q: 'after:2025-01-06 before:2025-01-13',
      matches: 'hide',
    });
    const develop = { refs: [...payload().refs, { name: 'develop', kind: 'local' as const }], defaultBranch: 'main' };
    expect(lineHistoryFor(develop, 'develop', { from: local(2025, 1, 6) })).toEqual({ show: 'develop', fp: true, focus: 'develop', q: 'after:2025-01-06', matches: 'hide' });
    // A merge: without First-parent, so what it brought in shows.
    expect(lineHistoryFor(develop, 'develop', { merge: 'b'.repeat(40) })).toEqual({ show: 'develop', sel: 'b'.repeat(40) });
    // A tag's line: just the dates.
    expect(lineHistoryFor(stats, 'v1', { from: local(2025, 1, 6) })).toEqual({ q: 'after:2025-01-06', matches: 'hide' });
  });
});

describe('URL', () => {
  it('keeps what it understands', () => {
    expect(validateStatsSearch({ ref: 'main', range: '2024', by: 'month', measure: 'lines', excl: '0', files: 'tree', sort: 'name' })).toEqual({
      ref: 'main',
      range: '2024',
      by: 'month',
      measure: 'lines',
      excl: '0',
      files: 'tree',
      sort: 'name',
    });
    expect(validateStatsSearch({ files: 'list', sort: 'commits' })).toEqual({});
    expect(validateStatsSearch({ ref: 'a\nb', range: '12m', by: 'day', measure: 'commits', excl: '1' })).toEqual({});
    expect(validateStatsSearch({ range: '1850' })).toEqual({});
  });
});
