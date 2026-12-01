import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { divergenceInWorker } from '../../graph/client.ts';
import { toModel, type GraphModel } from '../../graph/model.ts';
import { graphQuery } from '../../lib/queries.ts';
import { describeBranches, divergenceRequest, groupBranches, type BranchInfo } from './rows.ts';

export interface Branches {
  model: GraphModel;
  /** One per branch (a local branch with the remote branch it tracks), the base branch's included. */
  rows: BranchInfo[];
  /** The counts against the base branch are still being computed. */
  counting: boolean;
}

/**
 * PLAN §6: the Branches view comes from the commit graph (the date-ordered page History uses),
 * its counts from the graph worker — no extra git calls.
 */
export function useBranches(repoId: string, remotes: readonly string[]): { data?: Branches; error: unknown } {
  const graph = useQuery(graphQuery(repoId, 'date'));
  const model = useMemo(() => (graph.data ? toModel(graph.data) : undefined), [graph.data]);
  const rows = useMemo(() => {
    if (!model) return [];
    const { refs, page, defaultBranch, head } = model.payload;
    return groupBranches(refs, { offset: page.offset, remotes, base: defaultBranch, headBranch: head.branch });
  }, [model, remotes]);
  const request = useMemo(() => divergenceRequest(rows), [rows]);
  const counts = useQuery({
    // Rows follow from the refs (the snapshot) and how remote names split; the counts are by row.
    queryKey: ['branch-divergence', repoId, model?.payload.snapshot ?? null, remotes.join(' ')],
    queryFn: () => divergenceInWorker(model!, request!),
    enabled: model !== undefined && request !== null,
    structuralSharing: false,
  });
  const described = useMemo(() => (model ? describeBranches(rows, counts.data ?? null, model) : []), [model, rows, counts.data]);
  if (!model) return { error: graph.error };
  return {
    data: { model, rows: described, counting: request !== null && counts.isPending },
    error: graph.error ?? counts.error,
  };
}
