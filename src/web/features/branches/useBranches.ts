import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import type { BranchChecksPayload } from '../../../shared/api.ts';
import { divergenceInWorker } from '../../graph/client.ts';
import { toModel, type GraphModel } from '../../graph/model.ts';
import { branchChecksQuery, graphQuery } from '../../lib/queries.ts';
import { describeBranches, divergenceRequest, groupBranches, type BranchInfo } from './rows.ts';

export interface Branches {
  model: GraphModel;
  /** One per branch (a local branch with the remote branch it tracks), the base branch's included. */
  rows: BranchInfo[];
  /** The counts against the base branch are still being computed. */
  counting: boolean;
  /** The server's "maybe merged" checks (`git cherry`, squash merges) of the branches the base doesn't reach. */
  checks: { data?: BranchChecksPayload; error: unknown };
}

/**
 * PLAN §6: the Branches view comes from the commit graph (the date-ordered page History uses),
 * its counts from the graph worker; only the "maybe merged" checks run git on the server.
 * `base` is the row the others are compared with (its key); the default branch when absent.
 */
export function useBranches(repoId: string, remotes: readonly string[], base: string | undefined): { data?: Branches; error: unknown } {
  const graph = useQuery(graphQuery(repoId, 'date'));
  const model = useMemo(() => (graph.data ? toModel(graph.data) : undefined), [graph.data]);
  const rows = useMemo(() => {
    if (!model) return [];
    const { refs, page, defaultBranch, head } = model.payload;
    return groupBranches(refs, { offset: page.offset, remotes, base: base ?? defaultBranch, defaultBranch, headBranch: head.branch });
  }, [model, remotes, base]);
  const baseRow = rows.find((row) => row.isBase);
  const snapshot = model?.payload.snapshot ?? '';
  const request = useMemo(() => divergenceRequest(rows), [rows]);
  const counts = useQuery({
    // Rows follow from the refs (the snapshot), how remote names split and the base; the counts are by row.
    queryKey: ['branch-divergence', repoId, snapshot, remotes.join(' '), baseRow?.key ?? null],
    queryFn: () => divergenceInWorker(model!, request!),
    enabled: model !== undefined && request !== null,
    structuralSharing: false,
  });
  const serverBase = baseRow && (baseRow.local ? { name: baseRow.local.name, kind: 'local' as const } : { name: baseRow.remote!.name, kind: 'remote' as const });
  const checks = useQuery({
    ...branchChecksQuery(repoId, snapshot, serverBase ?? { name: '', kind: 'local' }),
    enabled: model !== undefined && serverBase !== undefined,
  });
  const described = useMemo(() => (model ? describeBranches(rows, counts.data ?? null, model) : []), [model, rows, counts.data]);
  if (!model) return { error: graph.error };
  return {
    data: { model, rows: described, counting: request !== null && counts.isPending, checks: { data: checks.data, error: checks.error } },
    error: graph.error ?? counts.error,
  };
}
