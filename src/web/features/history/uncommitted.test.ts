import { describe, expect, it } from 'vitest';

import { build } from '../../graph/testing.ts';
import { listIndexOf, uncommittedLane, viewRowAt } from './uncommitted.ts';

describe('uncommittedLane', () => {
  it('takes HEAD’s own lane when HEAD is a branch tip', () => {
    const graph = build('F: B\nC: B\nB: A\nA:', { main: 'C', feature: 'F' });
    const { layout } = graph.analysis;
    // main's tip, below a newer commit on another branch: nothing comes into it from above.
    expect(uncommittedLane(layout, graph.row('C'))).toBe(layout.lane[graph.row('C')]);
    expect(uncommittedLane(layout, graph.row('F'))).toBe(layout.lane[graph.row('F')]);
  });

  it('moves to the nearest free lane when a child comes into HEAD from above in its lane', () => {
    // HEAD is B (detached), with main's C on top of it in the same lane.
    const graph = build('C: B\nB: A\nA:', { main: 'C' });
    const { layout } = graph.analysis;
    const head = graph.row('B');
    expect(layout.lane[head]).toBe(0);
    expect(uncommittedLane(layout, head)).toBe(1);
  });

  it('skips lanes taken by lines passing by', () => {
    // B, under main's C (lane 0); feature's F passes by in lane 1 on its way to A.
    const graph = build('C: B\nF: A\nB: A\nA:', { main: 'C', feature: 'F' });
    const { layout } = graph.analysis;
    const head = graph.row('B');
    expect(layout.lane[head]).toBe(0);
    expect(uncommittedLane(layout, head)).toBe(2);
  });
});

describe('list positions', () => {
  it('puts the row right above HEAD’s view row and shifts the rows from there down', () => {
    expect([0, 1, 2, 3].map((row) => listIndexOf(row, 2))).toEqual([0, 1, 3, 4]);
    expect([0, 1, 2, 3, 4].map((index) => viewRowAt(index, 2))).toEqual([0, 1, -1, 2, 3]);
    expect([0, 1, 2].map((index) => viewRowAt(index, 0))).toEqual([-1, 0, 1]);
  });

  it('changes nothing without the row', () => {
    expect([0, 1, 2].map((row) => listIndexOf(row, -1))).toEqual([0, 1, 2]);
    expect([0, 1, 2].map((index) => viewRowAt(index, -1))).toEqual([0, 1, 2]);
  });
});
