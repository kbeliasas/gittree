import { firstParent, type Dag } from './dag.ts';

/**
 * PLAN §8 Branches view: how each branch relates to a base branch (the default branch), from the
 * loaded commit graph alone — no git calls. Commits older than the loaded page don't count, so in a
 * truncated graph the counts are lower bounds.
 */
export interface DivergenceRequest {
  /** The base branch's tip (a row). */
  base: number;
  /** Its remote twin's tip, or -1. "Merged" means reachable from either: pulled or not. */
  baseTwin: number;
  /** Each branch's tips, the one the counts are about first: a local branch, then the remote branch folded into its row. */
  branches: ReadonlyArray<readonly number[]>;
  /** Pairs of tips to compare with each other: a branch and its upstream. */
  pairs: ReadonlyArray<readonly [number, number]>;
}

export interface BranchDivergence {
  /** Commits the first tip reaches that the base doesn't. */
  ahead: number;
  /** Commits the base reaches that the first tip doesn't. */
  behind: number;
  /** Commits any of the tips reaches that the base doesn't: what deleting the branch everywhere drops. */
  unmerged: number;
  /**
   * The branch's own commits: for an unmerged branch the ones the base doesn't reach (`ahead`); for a
   * merged one, those its merge brought in (as when the branch is focused in History).
   */
  own: number;
  /** Where the first tip's first-parent line joins the base's history (as it was before a merge brought the branch in), or -1. */
  fork: number;
  /** A merged branch: the commit on the base's first-parent line that brought it in, or -1 (unmerged, or on that line itself). */
  merge: number;
}

export interface DivergenceResult {
  branches: BranchDivergence[];
  /** Per pair [a, b]: commits only a reaches, commits only b reaches. */
  pairs: Array<[number, number]>;
  /** Commits the base reaches. */
  baseSize: number;
}

/** Counts in one pass per question; every walk visits a commit at most once. */
export function divergence(dag: Dag, request: DivergenceRequest): DivergenceResult {
  const { count } = dag;
  const walker = new Walker(dag);
  const valid = (row: number) => row >= 0 && row < count;

  const inBase = new Uint8Array(count);
  const baseTips = [request.base, request.baseTwin].filter(valid);
  const baseSize = walker.walk(baseTips, ALL, (row) => {
    inBase[row] = 1;
  });

  // Which base-line commit first had each base commit: the line commit itself, or the merge that
  // brought it in. The line starts at the twin when it is ahead (fetched, not pulled), as in lane 0.
  const introducedBy = new Int32Array(count).fill(-1);
  const twinAhead = valid(request.baseTwin) && valid(request.base) && firstParentReaches(dag, request.baseTwin, request.base);
  for (const tip of twinAhead ? [request.baseTwin] : baseTips) attribute(dag, walker, tip, introducedBy);

  const branches = request.branches.map((tips): BranchDivergence => {
    const tip = tips[0] ?? -1;
    const loaded = tips.filter(valid);
    const unmerged = walker.walk(loaded, (row) => inBase[row] === 0);
    if (!valid(tip)) return { ahead: 0, behind: baseSize, unmerged, own: 0, fork: -1, merge: -1 };

    if (inBase[tip] === 0) {
      const frontier: number[] = [];
      const ahead = walker.walk([tip], (row) => {
        if (inBase[row] === 0) return true;
        frontier.push(row);
        return false;
      });
      const behind = baseSize - walker.walk(frontier, ALL);
      let fork = tip;
      while (valid(fork) && inBase[fork] === 0) fork = firstParent(dag, fork);
      return { ahead, behind, unmerged, own: ahead, fork: valid(fork) ? fork : -1, merge: -1 };
    }

    const behind = baseSize - walker.walk([tip], ALL);
    const merge = introducedBy[tip]!;
    if (merge === tip || merge < 0) return { ahead: 0, behind, unmerged, own: 0, fork: -1, merge: -1 };
    const own = walker.walk([tip], (row) => introducedBy[row] === merge);
    let fork = tip;
    while (valid(fork) && introducedBy[fork] === merge) fork = firstParent(dag, fork);
    return { ahead: 0, behind, unmerged, own, fork: valid(fork) ? fork : -1, merge };
  });

  const inB = new Uint8Array(count);
  const pairs = request.pairs.map(([a, b]): [number, number] => {
    if (a === b || !valid(a) || !valid(b)) return [0, 0];
    inB.fill(0);
    const sizeB = walker.walk([b], ALL, (row) => {
      inB[row] = 1;
    });
    let onlyA = 0;
    const sizeA = walker.walk([a], ALL, (row) => {
      if (inB[row] === 0) onlyA++;
    });
    return [onlyA, sizeB - (sizeA - onlyA)];
  });

  return { branches, pairs, baseSize };
}

const ALL = () => true;

/** Depth-first walks over loaded commits, reusing one stack and one stamp array. */
class Walker {
  private readonly dag: Dag;
  private readonly seen: Int32Array;
  private readonly stack: Int32Array;
  private stamp = 0;

  constructor(dag: Dag) {
    this.dag = dag;
    this.seen = new Int32Array(dag.count);
    this.stack = new Int32Array(dag.count);
  }

  /**
   * Visits the commits reachable from `starts` through commits `enter` accepts (a refused commit is
   * neither counted nor walked through) and returns how many were visited.
   */
  walk(starts: readonly number[], enter: (row: number) => boolean, visit?: (row: number) => void): number {
    const { count, parentStart, parentIdx } = this.dag;
    const { seen, stack } = this;
    const stamp = ++this.stamp;
    let top = 0;
    let visited = 0;
    const discover = (row: number) => {
      if (row >= count || seen[row] === stamp) return;
      seen[row] = stamp;
      if (!enter(row)) return;
      visited++;
      visit?.(row);
      stack[top++] = row;
    };
    for (const start of starts) if (start >= 0) discover(start);
    while (top > 0) {
      const row = stack[--top]!;
      for (let k = parentStart[row]!; k < parentStart[row + 1]!; k++) discover(parentIdx[k]!);
    }
    return visited;
  }
}

/** Gives every not yet attributed ancestor of `tip`'s first-parent line the oldest line commit that reaches it. */
function attribute(dag: Dag, walker: Walker, tip: number, introducedBy: Int32Array): void {
  const line: number[] = [];
  for (let row = tip; row >= 0 && row < dag.count; row = firstParent(dag, row)) line.push(row);
  for (let i = line.length - 1; i >= 0; i--) {
    const by = line[i]!;
    walker.walk(
      [by],
      (row) => introducedBy[row] === -1,
      (row) => {
        introducedBy[row] = by;
      },
    );
  }
}

/** Whether `target` is on the first-parent line from `from`. Ancestors always have higher rows. */
function firstParentReaches(dag: Dag, from: number, target: number): boolean {
  for (let row = from; row >= 0 && row < dag.count && row <= target; row = firstParent(dag, row)) {
    if (row === target) return true;
  }
  return false;
}
