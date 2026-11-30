import type { GraphRef } from '../../../shared/api.ts';
import type { HistorySearch } from '../../lib/search.ts';

/** PLAN §7 branch visibility presets. */
export type BranchPreset = 'all' | 'local' | 'origin' | 'head';

/** Which branches (and tags) the History view shows; commits are what they reach. */
export interface BranchPicks {
  preset: BranchPreset | 'custom';
  /** custom: the picked branches, local and remote. */
  names: ReadonlySet<string>;
  /** Tag badges, and with All also the commits only tags reach. */
  tags: boolean;
}

/** HEAD's branch and the branch it tracks, for the Current branch preset. */
export interface HeadBranch {
  branch: string | null;
  upstream: string | null;
}

export const PRESETS: ReadonlyArray<{ value: BranchPreset; label: string; title: string }> = [
  { value: 'all', label: 'All', title: 'Every branch, remote branch and tag' },
  { value: 'origin', label: 'Local + origin', title: 'Local branches and origin’s; other remotes hidden' },
  { value: 'local', label: 'Local', title: 'Local branches only' },
  { value: 'head', label: 'Current', title: 'The checked-out branch and the branch it tracks' },
];

export function picksFrom(search: Pick<HistorySearch, 'refs' | 'show' | 'tags'>): BranchPicks {
  const tags = search.tags !== 'hide';
  if (search.show) return { preset: 'custom', names: new Set(search.show.split(' ')), tags };
  return { preset: search.refs ?? 'all', names: new Set(), tags };
}

/** The URL parameters for a pick. */
export function picksSearch(picks: BranchPicks): Pick<HistorySearch, 'refs' | 'show' | 'tags'> {
  return {
    refs: picks.preset === 'all' || picks.preset === 'custom' ? undefined : picks.preset,
    show: picks.preset === 'custom' ? [...picks.names].sort().join(' ') : undefined,
    tags: picks.tags ? undefined : 'hide',
  };
}

/** Whether a branch is picked; tags follow `picks.tags`. */
export function isPicked(picks: BranchPicks, ref: Pick<GraphRef, 'name' | 'kind'>, head: HeadBranch): boolean {
  if (ref.kind === 'tag') return picks.tags;
  switch (picks.preset) {
    case 'all':
      return true;
    case 'local':
      return ref.kind === 'local';
    case 'origin':
      return ref.kind === 'local' || ref.name.startsWith('origin/');
    case 'head':
      return ref.name === head.branch || ref.name === head.upstream;
    case 'custom':
      return picks.names.has(ref.name);
  }
}

/**
 * Where the view's commits come from: the picked branches, HEAD (unless the
 * pick is custom), and tags only when everything is shown — "Local" with tags
 * still shows tag badges, but doesn't pull in what only tags reach.
 */
export function startsFor(picks: BranchPicks, refs: readonly GraphRef[], head: HeadBranch & { row: number }, offset: number): number[] {
  const starts: number[] = [];
  for (const ref of refs) {
    if (ref.kind === 'tag' ? picks.preset === 'all' && picks.tags : isPicked(picks, ref, head)) starts.push(ref.commit - offset);
  }
  if (picks.preset !== 'custom' && head.row >= 0) starts.push(head.row);
  return starts;
}

/** HEAD's branch and its upstream (or origin/<same name>), from the graph's refs. */
export function headBranch(refs: readonly GraphRef[], branch: string | null): HeadBranch {
  const local = branch === null ? undefined : refs.find((ref) => ref.kind === 'local' && ref.name === branch);
  const twin = local?.upstream ?? (branch !== null && refs.some((ref) => ref.name === `origin/${branch}`) ? `origin/${branch}` : null);
  return { branch, upstream: twin ?? null };
}

/** "All", "Local + origin", "3 of 12 branches", "feature/x"; "· no tags" when tags are hidden. */
export function picksLabel(picks: BranchPicks, branches: readonly Pick<GraphRef, 'name' | 'kind'>[], head: HeadBranch): string {
  let label: string;
  if (picks.preset === 'custom') {
    const picked = branches.filter((ref) => picks.names.has(ref.name));
    label = picked.length === 1 ? picked[0]!.name : `${picked.length} of ${branches.length} branches`;
  } else {
    label = PRESETS.find((preset) => preset.value === picks.preset)!.label;
    if (picks.preset === 'head' && head.branch) label = `Current (${head.branch})`;
  }
  return picks.tags ? label : `${label} · no tags`;
}

/** A custom pick with the branches currently picked, plus or minus some. */
export function adjust(picks: BranchPicks, branches: readonly GraphRef[], head: HeadBranch, change: { add?: readonly string[]; remove?: readonly string[] }): BranchPicks {
  const names = new Set(branches.filter((ref) => isPicked(picks, ref, head)).map((ref) => ref.name));
  for (const name of change.add ?? []) names.add(name);
  for (const name of change.remove ?? []) names.delete(name);
  return { preset: 'custom', names, tags: picks.tags };
}
