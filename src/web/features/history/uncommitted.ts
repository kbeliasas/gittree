import { SEG_OUT, type Layout } from '../../graph/layout.ts';

/**
 * PLAN §8 "Uncommitted changes" in History: a row right above HEAD's commit, wherever that is in
 * the list, joined to it by a dashed line. These place it; view rows stay the graph view's own.
 */

/**
 * The lane for the row's node above view row `row` (HEAD's): HEAD's own lane, unless a line comes
 * into HEAD's node from above in it (HEAD has a child in the list); then the nearest free lane,
 * looking right first.
 */
export function uncommittedLane(layout: Layout, row: number): number {
  const taken = new Set<number>();
  // Everything but the edges leaving HEAD's node crosses the top of its row.
  for (let s = layout.segStart[row]!; s < layout.segStart[row + 1]!; s++) if (layout.segKind[s] !== SEG_OUT) taken.add(layout.segFrom[s]!);
  const lane = layout.lane[row]!;
  for (let d = 0; ; d++) {
    if (!taken.has(lane + d)) return lane + d;
    if (d > 0 && lane - d >= 0 && !taken.has(lane - d)) return lane - d;
  }
}

/** A view row's place in the list when the row sits at `at` (HEAD's view row; -1: not shown): rows from HEAD down move one down. */
export function listIndexOf(viewRow: number, at: number): number {
  return at >= 0 && viewRow >= at ? viewRow + 1 : viewRow;
}

/** The view row at a place in the list; -1 for the "Uncommitted changes" row itself. */
export function viewRowAt(index: number, at: number): number {
  if (at < 0 || index < at) return index;
  return index === at ? -1 : index - 1;
}
