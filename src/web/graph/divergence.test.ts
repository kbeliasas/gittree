import { describe, expect, it } from 'vitest';

import { firstParent, withChildren, type Dag } from './dag.ts';
import { divergence, type BranchDivergence } from './divergence.ts';
import { ancestors, focusBranch } from './reach.ts';
import { build, randomHistory } from './testing.ts';

const HISTORY = `
H: M2
M2: M1 S2
U2: U1
U1: M1
S2: S1
M1: B F2
F2: F1
S1: B
F1: B
B: A
A:`;

describe('divergence', () => {
  const graph = build(HISTORY, { main: 'H', merged: 'F2', open: 'U2', stale: 'S2' });
  const row = graph.row;
  const result = divergence(graph.dag, {
    base: row('H'),
    baseTwin: -1,
    branches: [[row('U2')], [row('F2')], [row('S2')], [row('B')], [row('H')]],
    pairs: [
      [row('U2'), row('F2')],
      [row('H'), row('H')],
    ],
  });
  const [open, merged, mergedLater, onLine, base] = result.branches as [BranchDivergence, BranchDivergence, BranchDivergence, BranchDivergence, BranchDivergence];

  it('counts what an unmerged branch has and lacks, and where it forked', () => {
    expect(result.baseSize).toBe(9);
    expect(open).toEqual({ ahead: 2, behind: 4, unmerged: 2, own: 2, fork: row('M1'), merge: -1 });
  });

  it('finds the merge that brought a merged branch in, and what it brought', () => {
    expect(merged).toEqual({ ahead: 0, behind: 5, unmerged: 0, own: 2, fork: row('B'), merge: row('M1') });
    expect(mergedLater).toEqual({ ahead: 0, behind: 5, unmerged: 0, own: 2, fork: row('B'), merge: row('M2') });
  });

  it('has no fork or merge for commits on the base line', () => {
    expect(onLine).toEqual({ ahead: 0, behind: 7, unmerged: 0, own: 0, fork: -1, merge: -1 });
    expect(base).toEqual({ ahead: 0, behind: 0, unmerged: 0, own: 0, fork: -1, merge: -1 });
  });

  it('compares pairs both ways', () => {
    expect(result.pairs).toEqual([
      [3, 0],
      [0, 0],
    ]);
  });

  it('counts every tip of a branch as unmerged, but the first tip only for the rest', () => {
    const both = divergence(graph.dag, { base: row('H'), baseTwin: -1, branches: [[row('F2'), row('U2')]], pairs: [] }).branches[0];
    expect(both).toMatchObject({ ahead: 0, unmerged: 2, merge: row('M1') });
  });

  it('counts commits merged into a remote twin that is ahead (fetched, not pulled) as merged', () => {
    const fetched = build(
      `
OM: L X
L: B
X: B
B:`,
      { main: 'L', 'origin/main': 'OM', topic: 'X' },
    );
    const [topic] = divergence(fetched.dag, {
      base: fetched.row('L'),
      baseTwin: fetched.row('OM'),
      branches: [[fetched.row('X')]],
      pairs: [],
    }).branches;
    expect(topic).toEqual({ ahead: 0, behind: 2, unmerged: 0, own: 1, fork: fetched.row('B'), merge: fetched.row('OM') });
  });

  it('counts a diverged twin as merged too, from its own line', () => {
    const diverged = build(
      `
OM: B2 X
L: B2
B2: B
X: B
B:`,
      { main: 'L', 'origin/main': 'OM', topic: 'X' },
    );
    const [topic] = divergence(diverged.dag, {
      base: diverged.row('L'),
      baseTwin: diverged.row('OM'),
      branches: [[diverged.row('X')]],
      pairs: [],
    }).branches;
    expect(topic).toMatchObject({ ahead: 0, unmerged: 0, merge: diverged.row('OM'), fork: diverged.row('B') });
  });

  it('stops at commits that are not loaded, and at unrelated roots', () => {
    const partial = build(
      `
H: B
T: R
R:
B: OLDER`,
      { main: 'H', orphan: 'T' },
    );
    const [orphan] = divergence(partial.dag, { base: partial.row('H'), baseTwin: -1, branches: [[partial.row('T')]], pairs: [] }).branches;
    expect(orphan).toEqual({ ahead: 2, behind: 2, unmerged: 2, own: 2, fork: -1, merge: -1 });
  });
});

describe('divergence on random histories', () => {
  const brute = (dag: Dag, a: Uint8Array, b: Uint8Array) => {
    let n = 0;
    for (let row = 0; row < dag.count; row++) if (a[row] && !b[row]) n++;
    return n;
  };

  for (const seed of [1, 2, 3, 4, 5]) {
    it(`agrees with full reachability and with branch focus (seed ${seed})`, () => {
      const input = randomHistory(400, seed);
      const dag = withChildren(input);
      const main = input.refs.find((ref) => ref.name === 'main')!.commit;
      const others = input.refs.filter((ref) => ref.name !== 'main');
      const result = divergence(dag, {
        base: main,
        baseTwin: -1,
        branches: others.map((ref) => [ref.commit]),
        pairs: others.map((ref) => [ref.commit, main] as [number, number]),
      });

      const base = ancestors(dag, main);
      const mainline = new Uint8Array(dag.count);
      for (let row = main; row >= 0 && row < dag.count; row = firstParent(dag, row)) mainline[row] = 1;

      others.forEach((ref, i) => {
        const reach = ancestors(dag, ref.commit);
        const got = result.branches[i]!;
        expect(got.ahead).toBe(brute(dag, reach, base));
        expect(got.behind).toBe(brute(dag, base, reach));
        expect(got.unmerged).toBe(got.ahead);
        expect(result.pairs[i]).toEqual([brute(dag, reach, base), brute(dag, base, reach)]);

        const focus = focusBranch(dag, mainline, main, ref.commit);
        expect(got.own).toBe(focus.ownCount);
        expect(got.fork).toBe(focus.fork);
        expect(got.merge).toBe(focus.merge);
      });
    });
  }
});
