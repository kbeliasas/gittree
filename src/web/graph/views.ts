import { firstParent, type Dag, type DagWithChildren } from './dag.ts';

/**
 * PLAN §7 "filter & focus": which rows the History view shows. Each function
 * returns a 0/1 mask over the graph's rows; buildView (view.ts) then lays out
 * the rows that every mask keeps, linking each to its nearest kept ancestors.
 */

/** `starts` and every row reachable from them (branch visibility: what the picked refs reach). */
export function reachable(dag: Dag, starts: Iterable<number>): Uint8Array {
  const seen = new Uint8Array(dag.count);
  const stack: number[] = [];
  for (const row of starts) {
    if (row >= 0 && row < dag.count && !seen[row]) {
      seen[row] = 1;
      stack.push(row);
    }
  }
  while (stack.length > 0) {
    const row = stack.pop()!;
    for (let k = dag.parentStart[row]!; k < dag.parentStart[row + 1]!; k++) {
      const parent = dag.parentIdx[k]!;
      if (parent < dag.count && !seen[parent]) {
        seen[parent] = 1;
        stack.push(parent);
      }
    }
  }
  return seen;
}

/** First-parent: `tip` and its first parents, e.g. the default branch as a sequence of merges. */
export function firstParentChain(dag: Dag, tip: number): Uint8Array {
  const chain = new Uint8Array(dag.count);
  for (let row = tip; row >= 0 && row < dag.count; row = firstParent(dag, row)) chain[row] = 1;
  return chain;
}

/**
 * Topology only: the rows of `scope` (null: every row) that shape the graph —
 * the commits refs point at (`tips`), merges, roots, rows whose parents aren't
 * loaded, and fork points: rows with two or more children in `scope`.
 */
export function structuralRows(dag: DagWithChildren, scope: Uint8Array | null, tips: Iterable<number>): Uint8Array {
  const { count, parentStart, parentIdx, childStart, childIdx } = dag;
  const keep = new Uint8Array(count);
  const inScope = (row: number) => scope === null || scope[row] === 1;
  for (const row of tips) if (row >= 0 && row < count && inScope(row)) keep[row] = 1;
  for (let row = 0; row < count; row++) {
    if (keep[row] || !inScope(row)) continue;
    const parents = parentStart[row + 1]! - parentStart[row]!;
    if (parents !== 1 || parentIdx[parentStart[row]!]! >= count) {
      keep[row] = 1; // a merge, a root, or the bottom of the loaded history
      continue;
    }
    let children = 0;
    for (let k = childStart[row]!; k < childStart[row + 1]! && children < 2; k++) if (inScope(childIdx[k]!)) children++;
    if (children >= 2) keep[row] = 1;
  }
  return keep;
}

/**
 * Topology only's "+N": for each kept row, how many rows of `scope` its
 * first-parent line passes before the next kept row (0 for other rows).
 */
export function foldedCounts(dag: Dag, keep: Uint8Array, scope: Uint8Array | null): Int32Array {
  const folded = new Int32Array(dag.count);
  for (let row = 0; row < dag.count; row++) {
    if (!keep[row]) continue;
    let n = 0;
    for (let next = firstParent(dag, row); next >= 0 && next < dag.count && !keep[next]; next = firstParent(dag, next)) {
      if (scope === null || scope[next] === 1) n++;
    }
    folded[row] = n;
  }
  return folded;
}

/** The rows every mask keeps; null masks keep everything, and null comes back when nothing is left out. */
export function intersect(count: number, ...masks: ReadonlyArray<Uint8Array | null>): Uint8Array | null {
  const present = masks.filter((mask): mask is Uint8Array => mask !== null);
  if (present.length === 0) return null;
  if (present.length === 1) return present[0]!;
  const result = new Uint8Array(count);
  for (let row = 0; row < count; row++) result[row] = present.every((mask) => mask[row] === 1) ? 1 : 0;
  return result;
}

/** How many rows a mask keeps (null: all of them). */
export function countKept(count: number, mask: Uint8Array | null): number {
  if (mask === null) return count;
  let kept = 0;
  for (let row = 0; row < count; row++) kept += mask[row]!;
  return kept;
}
