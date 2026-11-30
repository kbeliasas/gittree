import { useCallback, useMemo } from 'react';

import type { GraphRef } from '../../../shared/api.ts';
import { firstParentChain, foldedCounts, intersect, reachable, structuralRows } from '../../graph/views.ts';
import type { HistorySearch } from '../../lib/search.ts';
import { headBranch, isPicked, picksFrom, startsFor, type BranchPicks, type HeadBranch } from './branches.ts';
import type { LoadedGraph } from './state.ts';

export interface HistoryViews {
  picks: BranchPicks;
  head: HeadBranch;
  /** Local and remote branches, locals first, by name. */
  branches: GraphRef[];
  /** Whether a ref's badge shows. */
  refShown(ref: GraphRef): boolean;
  /** Rows the branch picks, First-parent and Topology only show, before a search hides any; null: all. */
  scope: Uint8Array | null;
  /** Topology only's "+N" per graph row; null otherwise. */
  folded: Int32Array | null;
}

/**
 * PLAN §7 filter & focus: branch visibility (what the picked branches reach),
 * First-parent (one branch's first-parent line: the focused branch's, else the
 * default branch's) and Topology only (tips, tags, merges, fork points, roots).
 * They combine: each one only ever removes commits.
 */
export function useHistoryViews(graph: LoadedGraph, search: HistorySearch, focusTip: number): HistoryViews {
  const { model, analysis } = graph;
  const offset = model.payload.page.offset;
  const { refs: refsParam, show, tags, fp, topology } = search;
  const picks = useMemo(() => picksFrom({ refs: refsParam, show, tags }), [refsParam, show, tags]);
  const head = useMemo(() => headBranch(model.payload.refs, model.payload.head.branch), [model]);
  const branches = useMemo(
    () =>
      model.payload.refs
        .filter((ref) => ref.kind !== 'tag')
        .sort((a, b) => Number(a.kind === 'remote') - Number(b.kind === 'remote') || a.name.localeCompare(b.name)),
    [model],
  );
  const refShown = useCallback((ref: GraphRef) => isPicked(picks, ref, head), [picks, head]);

  const visible = useMemo(
    () =>
      picks.preset === 'all' && picks.tags
        ? null
        : reachable(model, startsFor(picks, model.payload.refs, { ...head, row: model.headRow }, offset)),
    [model, picks, head, offset],
  );
  const chainTip = focusTip >= 0 ? focusTip : analysis.lines.mainlineTip >= 0 ? analysis.lines.mainlineTip : model.headRow;
  const chain = useMemo(() => (fp && chainTip >= 0 ? firstParentChain(model, chainTip) : null), [model, fp, chainTip]);
  const base = useMemo(() => intersect(model.count, visible, chain), [model.count, visible, chain]);
  const structural = useMemo(() => {
    if (!topology) return null;
    const tips = model.payload.refs.filter(refShown).map((ref) => ref.commit - offset);
    if (model.headRow >= 0) tips.push(model.headRow);
    return structuralRows(model, base, tips);
  }, [topology, model, base, refShown, offset]);
  const scope = useMemo(() => intersect(model.count, base, structural), [model.count, base, structural]);
  const folded = useMemo(() => (structural && scope ? foldedCounts(model, scope, base) : null), [structural, scope, model, base]);

  return { picks, head, branches, refShown, scope, folded };
}
