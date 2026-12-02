import type { GraphRef } from '../../../shared/api.ts';
import type { BranchDivergence, DivergenceRequest, DivergenceResult } from '../../graph/divergence.ts';
import type { GraphModel } from '../../graph/model.ts';

/** A branch ref in the Branches view: its name and the graph row of its commit. */
export interface BranchTip {
  /** "feature/x", "origin/feature/x". */
  name: string;
  row: number;
}

export interface RemoteTip extends BranchTip {
  /** The remote, "origin". */
  remote: string;
  /** The branch's name on the remote, "feature/x". */
  branch: string;
}

/** PLAN §8 upstream state: what a row's local branch tracks. */
export type Upstream =
  /** A local branch that tracks nothing (and has no origin/<same name>). */
  | { kind: 'none' }
  /** A remote branch that no local branch tracks. */
  | { kind: 'remote' }
  /** The tracked branch was deleted on the remote (a pruning fetch noticed). */
  | { kind: 'gone'; name: string }
  /** The tracked branch, or origin/<same name> for a branch that tracks nothing (`configured` false). */
  | { kind: 'tracking'; name: string; row: number; configured: boolean }
  /** The tracked branch isn't in the loaded history. */
  | { kind: 'unknown'; name: string };

/**
 * One row per branch (M5, the user's pick): a local branch together with the remote branch it
 * tracks, even when the two point at different commits, or a remote branch no local branch tracks.
 */
export interface BranchRow {
  /** Unique in the table, and the URL's `sel`: the local branch's name, else the remote branch's. */
  key: string;
  local: BranchTip | null;
  /** The remote branch shown in this row (and deleted with it). */
  remote: RemoteTip | null;
  upstream: Upstream;
  /** The branch the others are compared with: the default branch, or the one picked instead. */
  isBase: boolean;
  /** The repository's default branch: never offered for deletion. */
  isDefault: boolean;
  /** HEAD's branch: git doesn't delete the checked-out branch. */
  isHead: boolean;
}

export interface GroupOptions {
  /** The graph page's offset: refs point at commits by their index in the whole graph. */
  offset: number;
  /** Names of the configured remotes, to split "origin/feature/x" into remote and branch. */
  remotes: readonly string[];
  /** The base branch: a row's key, or a branch's name as in `refs`. */
  base: string | null;
  /** The default branch's name, as in `refs`. */
  defaultBranch: string | null;
  headBranch: string | null;
}

export function groupBranches(refs: readonly GraphRef[], options: GroupOptions): BranchRow[] {
  const { offset, remotes, base, defaultBranch, headBranch } = options;
  const branches = refs.filter((ref) => ref.kind !== 'tag');
  // A local branch may be called like a remote branch ("origin/x"); upstreams are usually remote branches.
  const remoteByName = new Map(branches.filter((ref) => ref.kind === 'remote').map((ref) => [ref.name, ref]));
  const localByName = new Map(branches.filter((ref) => ref.kind === 'local').map((ref) => [ref.name, ref]));
  const tip = (ref: GraphRef): BranchTip => ({ name: ref.name, row: ref.commit - offset });
  const remoteTip = (ref: GraphRef): RemoteTip => ({ ...tip(ref), ...splitRemote(ref.name, remotes) });

  /** The remote branch a local branch tracks; for one that tracks nothing, origin/<same name>. */
  const twinOf = (local: GraphRef): GraphRef | undefined => remoteByName.get(local.upstream ?? `origin/${local.name}`);

  // A remote branch joins one row: of the local branches that track it, the one of the same name first.
  const locals = branches.filter((ref) => ref.kind === 'local');
  const sameName = (local: GraphRef) => {
    const twin = twinOf(local);
    return twin !== undefined && splitRemote(twin.name, remotes).branch === local.name;
  };
  const owner = new Map<string, string>();
  for (const local of [...locals].sort((a, b) => Number(sameName(b)) - Number(sameName(a)))) {
    const twin = twinOf(local);
    if (twin && !owner.has(twin.name)) owner.set(twin.name, local.name);
  }

  const upstreamOf = (local: GraphRef): Upstream => {
    if (local.upstream === undefined) {
      const twin = twinOf(local);
      return twin ? { kind: 'tracking', name: twin.name, row: twin.commit - offset, configured: false } : { kind: 'none' };
    }
    if (local.upstreamGone) return { kind: 'gone', name: local.upstream };
    const upstream = remoteByName.get(local.upstream) ?? localByName.get(local.upstream);
    return upstream
      ? { kind: 'tracking', name: upstream.name, row: upstream.commit - offset, configured: true }
      : { kind: 'unknown', name: local.upstream };
  };

  const rows: BranchRow[] = locals.map((local) => {
    const twin = twinOf(local);
    const remote = twin && owner.get(twin.name) === local.name ? remoteTip(twin) : null;
    return { key: local.name, local: tip(local), remote, upstream: upstreamOf(local), isBase: false, isDefault: false, isHead: local.name === headBranch };
  });
  for (const ref of branches) {
    if (ref.kind !== 'remote' || owner.has(ref.name)) continue;
    rows.push({
      // A local branch could be called "origin/x" too.
      key: localByName.has(ref.name) ? `remotes/${ref.name}` : ref.name,
      local: null,
      remote: remoteTip(ref),
      upstream: { kind: 'remote' },
      isBase: false,
      isDefault: false,
      isHead: false,
    });
  }
  // A picked base that isn't there (any more) falls back to the default branch.
  const baseRow = rowFor(rows, base) ?? rowFor(rows, defaultBranch);
  if (baseRow) baseRow.isBase = true;
  const defaultRow = rowFor(rows, defaultBranch);
  if (defaultRow) defaultRow.isDefault = true;
  return rows;
}

/** The row with this key; else the row a branch of this name is shown in (a remote branch folded into a local one's row). */
export function rowFor<Row extends BranchRow>(rows: readonly Row[], name: string | null): Row | undefined {
  if (name === null) return undefined;
  return rows.find((row) => row.key === name) ?? rows.find((row) => row.local?.name === name || row.remote?.name === name);
}

/** "origin/feature/x" → origin + feature/x, by the configured remotes (a remote name may contain a slash). */
export function splitRemote(name: string, remotes: readonly string[]): { remote: string; branch: string } {
  let remote = '';
  for (const candidate of remotes) {
    if (candidate.length > remote.length && name.startsWith(`${candidate}/`)) remote = candidate;
  }
  if (remote === '') remote = name.slice(0, Math.max(0, name.indexOf('/')));
  return { remote, branch: name.slice(remote.length + 1) };
}

/** The row a branch's tips are compared from: the local branch's, else the remote branch's. */
export function tipsOf(row: BranchRow): number[] {
  return [row.local?.row, row.remote?.row].filter((r): r is number => r !== undefined);
}

/** What to count in the graph worker: every row against the base row, and local branches against their upstream. */
export function divergenceRequest(rows: readonly BranchRow[]): DivergenceRequest | null {
  const base = rows.find((row) => row.isBase);
  if (!base) return null;
  const [baseTip, baseTwin = -1] = tipsOf(base);
  return {
    base: baseTip!,
    baseTwin,
    branches: rows.map(tipsOf),
    pairs: rows.map((row) => (row.local && row.upstream.kind === 'tracking' ? [row.local.row, row.upstream.row] : [-1, -1])),
  };
}

/** A row with everything the table and the details panel show. */
export interface BranchInfo extends BranchRow {
  /** The commit the counts are about: the local branch's tip, else the remote branch's. */
  tip: number;
  /** The newest of the row's tips (by commit time): its last commit. */
  last: number;
  /** How it relates to the base branch; null for the base itself, or without a base. */
  vs: BranchDivergence | null;
  /** Commits the local branch has that its upstream hasn't (ahead), and the other way round; null without one. */
  sync: { ahead: number; behind: number } | null;
}

export function describeBranches(rows: readonly BranchRow[], counts: DivergenceResult | null, model: GraphModel): BranchInfo[] {
  return rows.map((row, i) => {
    const tips = tipsOf(row);
    const last = tips.reduce((a, b) => (model.commits[b]!.commitTime > model.commits[a]!.commitTime ? b : a));
    const pair = counts?.pairs[i];
    return {
      ...row,
      tip: tips[0]!,
      last,
      vs: counts && !row.isBase ? counts.branches[i]! : null,
      sync: pair && row.upstream.kind === 'tracking' ? { ahead: pair[0], behind: pair[1] } : null,
    };
  });
}
