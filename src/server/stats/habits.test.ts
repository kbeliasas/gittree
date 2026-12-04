import { describe, expect, it } from 'vitest';

import { habits, landingKind, mergedBranch, type LineCommit } from './habits.ts';

const DAY = 86_400;

/** A history by name: name → [parents, day, subject]. */
function history(spec: Record<string, [string[], number, string?]>): Map<string, LineCommit> {
  return new Map(Object.entries(spec).map(([sha, [parents, day, subject]]) => [sha, { sha, parents, time: day * DAY, subject: subject ?? sha }]));
}

describe('Branch & merge habits', () => {
  it('names the merged branch from git’s, GitHub’s and Bitbucket’s subjects', () => {
    expect(mergedBranch("Merge branch 'feature/login'")).toBe('feature/login');
    expect(mergedBranch("Merge branch 'fix' into 'main'")).toBe('fix');
    expect(mergedBranch("Merge remote-tracking branch 'origin/release'")).toBe('origin/release');
    expect(mergedBranch('Merge pull request #12 from alice/feature-x')).toBe('feature-x');
    expect(mergedBranch('Merged in feature/cart (pull request #4)')).toBe('feature/cart');
    expect(mergedBranch('Merge topics docs, ci and lint')).toBeNull();
  });

  it('tells merges, estimated squash merges and direct commits apart', () => {
    expect(landingKind({ parents: ['a', 'b'], subject: 'anything' })).toBe('merge');
    expect(landingKind({ parents: ['a'], subject: 'Add search (#12)' })).toBe('squash');
    expect(landingKind({ parents: ['a'], subject: 'Merged in feature/x (pull request #4)' })).toBe('squash');
    expect(landingKind({ parents: ['a'], subject: 'Merged PR 77: Add search' })).toBe('squash');
    expect(landingKind({ parents: ['a'], subject: 'Fix #12 in the parser' })).toBe('direct');
    expect(landingKind({ parents: [], subject: 'Initial commit' })).toBe('direct');
  });

  it('follows the first-parent line and finds what each merge brought in, once', () => {
    // main: r - a - M1 - b - M2 ; feature x1-x2 (forked at r) merged at M1; y1 (forked at a) merges main's b-era
    // M1 into itself (y2) and is merged at M2: y2 brings nothing M1 hasn't, so M2 brought y1 only.
    const commits = history({
      M2: [['b', 'y2'], 20, "Merge branch 'y'"],
      y2: [['y1', 'M1'], 15],
      y1: [['a'], 12],
      b: [['M1'], 11],
      M1: [['a', 'x2'], 10, "Merge branch 'x'"],
      x2: [['x1'], 6],
      x1: [['r'], 3],
      a: [['r'], 2],
      r: [[], 0],
    });
    const result = habits(commits, 'M2', 'main', {});
    expect(result.branch).toBe('main');
    expect(result.line).toEqual({ time: [20, 11, 10, 2, 0].map((day) => day * DAY), kind: ['merge', 'direct', 'merge', 'direct', 'direct'] });
    expect(result.merges).toEqual([
      { sha: 'M2', time: 20 * DAY, subject: "Merge branch 'y'", branch: 'y', commits: 1, first: 12 * DAY },
      { sha: 'M1', time: 10 * DAY, subject: "Merge branch 'x'", branch: 'x', commits: 2, first: 3 * DAY },
    ]);
    // In a range: the line's commits and merges in it, the merged commits wherever they are.
    const late = habits(commits, 'M2', 'main', { since: 10 * DAY, until: 20 * DAY });
    expect(late.line.kind).toEqual(['direct', 'merge']);
    expect(late.merges.map((merge) => merge.sha)).toEqual(['M1']);
  });

  it('stops at a shallow clone’s boundary', () => {
    const commits = history({ M: [['a', 'x'], 5, 'Merge pull request #3 from bob/x'], x: [['gone'], 4], a: [['gone2'], 1] });
    expect(habits(commits, 'M', 'main', {}).merges).toEqual([{ sha: 'M', time: 5 * DAY, subject: 'Merge pull request #3 from bob/x', branch: 'x', commits: 1, first: 4 * DAY }]);
  });
});
