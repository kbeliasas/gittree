import type { StalenessSettings } from '../../../shared/api.ts';
import type { GraphModel } from '../../graph/model.ts';
import type { RowChecks } from './hints.ts';
import type { BranchInfo } from './rows.ts';

const DAY = 86_400;

/** PLAN §8 staleness: days since a branch's last commit, against the thresholds from Settings. */
export type Age = 'active' | 'aging' | 'stale';

export function ageOf(time: number, now: number, staleness: StalenessSettings): Age {
  const days = (now - time) / DAY;
  if (days > staleness.staleAfterDays) return 'stale';
  return days >= staleness.agingAfterDays ? 'aging' : 'active';
}

/** The toolbar's status filters (M5: Stale, Merged, Maybe merged, Gone). */
export const FLAGS = ['stale', 'merged', 'maybe', 'gone'] as const;
export type Flag = (typeof FLAGS)[number];

export interface BranchStatus {
  age: Age;
  /** Every commit of the branch (local and remote) is in the base branch: deleting it loses nothing. */
  merged: boolean;
  /** Not merged by the graph, but rebased, cherry-picked or squash-merged, or without changes of its own. */
  maybe: boolean;
  /** The tracked branch was deleted on the remote. */
  gone: boolean;
}

export function statusOf(info: BranchInfo, model: GraphModel, now: number, staleness: StalenessSettings, checks: RowChecks): BranchStatus {
  const merged = info.vs !== null && info.vs.unmerged === 0;
  return {
    age: ageOf(model.commits[info.last]!.commitTime, now, staleness),
    merged,
    maybe: !merged && checks.state === 'checked' && checks.hint !== null,
    gone: info.upstream.kind === 'gone',
  };
}

export function hasFlag(status: BranchStatus, flag: Flag): boolean {
  return flag === 'stale' ? status.age === 'stale' : status[flag];
}

export interface BranchFilter {
  show: 'all' | 'local' | 'remote';
  /** Rows with any of these; every row when empty. */
  flags: ReadonlySet<Flag>;
  /** Part of a branch name or of the last commit's author, ignoring case. */
  text: string;
}

export function matchesFilter(info: BranchInfo, status: BranchStatus, filter: BranchFilter, author: string): boolean {
  if (filter.show === 'local' && !info.local) return false;
  if (filter.show === 'remote' && !info.remote) return false;
  if (filter.flags.size > 0 && ![...filter.flags].some((flag) => hasFlag(status, flag))) return false;
  const text = filter.text.trim().toLowerCase();
  if (text === '') return true;
  return [info.local?.name, info.remote?.name, author].some((value) => value?.toLowerCase().includes(text));
}

/** Sortable columns; each has a natural direction (newest first, most first, A to Z) that `reverse` flips. */
export const SORT_KEYS = ['name', 'last', 'author', 'ahead', 'merged', 'upstream', 'forked', 'status'] as const;
export type SortKey = (typeof SORT_KEYS)[number];

export interface Sortable {
  info: BranchInfo;
  status: BranchStatus;
  author: string;
}

/** Cleanup candidates first: merged, maybe merged, gone, stale, aging, active. */
function severity(status: BranchStatus): number {
  if (status.merged) return 0;
  if (status.maybe) return 1;
  if (status.gone) return 2;
  return status.age === 'stale' ? 3 : status.age === 'aging' ? 4 : 5;
}

/** Merged, then maybe merged, then the rest. */
function mergedRank(status: BranchStatus): number {
  return status.merged ? 0 : status.maybe ? 1 : 2;
}

/** Out of sync first, then in sync, then branches without an upstream. */
function upstreamRank(info: BranchInfo): number {
  const { upstream, sync } = info;
  if (upstream.kind === 'gone') return 0;
  if (sync && (sync.ahead > 0 || sync.behind > 0)) return 1;
  if (upstream.kind === 'tracking') return 2;
  if (upstream.kind === 'unknown') return 3;
  return upstream.kind === 'none' ? 4 : 5;
}

export function compareRows(key: SortKey, model: GraphModel): (a: Sortable, b: Sortable) => number {
  const time = (row: number) => (row >= 0 ? model.commits[row]!.commitTime : Number.NEGATIVE_INFINITY);
  const byName = (a: Sortable, b: Sortable) => a.info.key.localeCompare(b.info.key);
  const primary = ((): ((a: Sortable, b: Sortable) => number) => {
    switch (key) {
      case 'name':
        return () => 0;
      case 'last':
        return (a, b) => time(b.info.last) - time(a.info.last);
      case 'author':
        return (a, b) => a.author.localeCompare(b.author);
      case 'ahead':
        return (a, b) => (b.info.vs?.ahead ?? -1) - (a.info.vs?.ahead ?? -1) || (b.info.vs?.behind ?? -1) - (a.info.vs?.behind ?? -1);
      case 'merged':
        return (a, b) => mergedRank(a.status) - mergedRank(b.status) || time(b.info.vs?.merge ?? -1) - time(a.info.vs?.merge ?? -1);
      case 'upstream':
        return (a, b) => upstreamRank(a.info) - upstreamRank(b.info);
      case 'forked':
        return (a, b) => time(b.info.vs?.fork ?? -1) - time(a.info.vs?.fork ?? -1);
      case 'status':
        return (a, b) => severity(a.status) - severity(b.status) || time(a.info.last) - time(b.info.last);
    }
  })();
  return (a, b) => primary(a, b) || byName(a, b);
}

/** The base branch first; the rest in the column's order (reversed on request). */
export function sortRows<T extends Sortable>(rows: readonly T[], key: SortKey, reverse: boolean, model: GraphModel): T[] {
  const compare = compareRows(key, model);
  const base = rows.filter((row) => row.info.isBase);
  const rest = rows.filter((row) => !row.info.isBase).sort((a, b) => (reverse ? compare(b, a) : compare(a, b)));
  return [...base, ...rest];
}
