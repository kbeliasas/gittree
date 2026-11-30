import { describe, expect, it } from 'vitest';

import { analyzeGraph } from './analyze.ts';
import { checkLayout } from './check.ts';
import { withChildren } from './dag.ts';
import { build, randomHistory, type Built } from './testing.ts';
import { buildView } from './view.ts';
import { countKept, firstParentChain, foldedCounts, intersect, reachable, structuralRows } from './views.ts';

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

const graph = build(HISTORY, { main: 'H', merged: 'F2', open: 'U2', stale: 'S2' });
const names = (g: Built, mask: Uint8Array | null) => g.rows.filter((_, row) => mask === null || mask[row] === 1);
const rows = (...list: string[]) => list.map((name) => graph.row(name));

describe('reachable', () => {
  it('is what the picked refs reach', () => {
    expect(names(graph, reachable(graph.dag, rows('U2')))).toEqual(['U2', 'U1', 'M1', 'F2', 'F1', 'B', 'A']);
    expect(names(graph, reachable(graph.dag, rows('F2', 'S2')))).toEqual(['S2', 'F2', 'S1', 'F1', 'B', 'A']);
    expect(names(graph, reachable(graph.dag, [-1, 99]))).toEqual([]);
  });
});

describe('firstParentChain', () => {
  it('follows first parents only', () => {
    expect(names(graph, firstParentChain(graph.dag, graph.row('H')))).toEqual(['H', 'M2', 'M1', 'B', 'A']);
    expect(names(graph, firstParentChain(graph.dag, graph.row('U2')))).toEqual(['U2', 'U1', 'M1', 'B', 'A']);
  });
});

describe('structuralRows', () => {
  const tips = rows('H', 'F2', 'U2', 'S2');

  it('keeps tips, merges, fork points and roots', () => {
    expect(names(graph, structuralRows(graph.dag, null, tips))).toEqual(['H', 'M2', 'U2', 'S2', 'M1', 'F2', 'B', 'A']);
  });

  it('counts children within the scope only: on the first-parent line, B forks nothing', () => {
    const chain = firstParentChain(graph.dag, graph.row('H'));
    expect(names(graph, structuralRows(graph.dag, chain, tips))).toEqual(['H', 'M2', 'M1', 'A']);
  });

  it('keeps the bottom of a history that is cut off', () => {
    const cut = build('C: B\nB: OLDER');
    expect(names(cut, structuralRows(cut.dag, null, []))).toEqual(['B']); // its parent isn't loaded
  });
});

describe('foldedCounts', () => {
  it('counts what each kept row folds away on its first-parent line', () => {
    const keep = structuralRows(graph.dag, null, rows('H', 'F2', 'U2', 'S2'));
    const folded = foldedCounts(graph.dag, keep, null);
    expect(Object.fromEntries(graph.rows.map((name, row) => [name, folded[row]]))).toEqual({
      H: 0,
      M2: 0,
      U2: 1, // U1
      U1: 0,
      S2: 1, // S1
      M1: 0,
      F2: 1, // F1
      S1: 0,
      F1: 0,
      B: 0,
      A: 0,
    });
  });

  it('counts only rows in scope', () => {
    const chain = firstParentChain(graph.dag, graph.row('H'));
    const keep = structuralRows(graph.dag, chain, rows('H'));
    expect(foldedCounts(graph.dag, keep, chain)[graph.row('M1')]).toBe(1); // B
  });
});

describe('intersect and countKept', () => {
  it('combines masks, with null as everything', () => {
    const a = Uint8Array.from([1, 1, 0]);
    const b = Uint8Array.from([0, 1, 1]);
    expect(intersect(3, null, null)).toBeNull();
    expect(intersect(3, a, null)).toBe(a);
    expect(Array.from(intersect(3, a, b)!)).toEqual([0, 1, 0]);
    expect(countKept(3, null)).toBe(3);
    expect(countKept(3, a)).toBe(2);
  });
});

describe('views on random histories', () => {
  it('lays out topology-only and first-parent views soundly; first-parent is a single lane', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const input = randomHistory(300, seed);
      const dag = withChildren(input);
      const { lines } = analyzeGraph(input);
      const tips = input.refs.map((ref) => ref.commit);

      const topology = buildView(input, lines, structuralRows(dag, null, tips));
      expect(checkLayout(topology.dag, topology.lines, topology.layout), `topology, seed ${seed}`).toEqual([]);

      const chain = firstParentChain(input, lines.mainlineTip);
      const firstParent = buildView(input, lines, chain);
      expect(checkLayout(firstParent.dag, firstParent.lines, firstParent.layout), `first-parent, seed ${seed}`).toEqual([]);
      expect(firstParent.layout.width, `first-parent width, seed ${seed}`).toBe(1);

      const both = buildView(input, lines, structuralRows(dag, chain, tips));
      expect(both.layout.width).toBe(1);
    }
  });
});
