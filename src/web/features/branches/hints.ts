import type { BranchCheck, BranchChecksPayload } from '../../../shared/api.ts';
import type { GraphModel } from '../../graph/model.ts';
import type { BranchInfo } from './rows.ts';

/** PLAN §8 "maybe merged": how a branch the base doesn't reach may be merged all the same. */
export type MergeHint =
  /** Every commit of its own has a copy with the same change in the base: rebased or cherry-picked. */
  | { kind: 'rebased'; commits: number }
  /** A base commit has the same change as the whole branch. */
  | { kind: 'squashed'; commit: string }
  /** Its commits change nothing since it forked. */
  | { kind: 'empty' };

/** What the server's checks say about a row. */
export type RowChecks =
  /** Nothing to check: merged by the graph, the base itself, or no base. */
  | { state: 'none' }
  | { state: 'pending' }
  /** `hint` null: not merged in a way gittree recognizes; `copies` of its `commits` are in the base all the same. */
  | { state: 'checked'; hint: MergeHint | null; copies: number; commits: number }
  /** A partial clone without the file contents the checks need. */
  | { state: 'contents_missing' }
  | { state: 'failed'; message: string };

const NONE: RowChecks = { state: 'none' };
const PENDING: RowChecks = { state: 'pending' };

export function hintOf(check: Extract<BranchCheck, { state: 'checked' }>): MergeHint | null {
  if (!check.changes) return { kind: 'empty' };
  if (check.squashedIn) return { kind: 'squashed', commit: check.squashedIn };
  return check.commits > 0 && check.equivalent === check.commits ? { kind: 'rebased', commits: check.commits } : null;
}

/**
 * The checks for one row: its local and remote branch, each as it is in the graph (a check made
 * when the branch pointed elsewhere doesn't count). A row is maybe merged when each of its
 * branches the base doesn't reach is.
 */
export function rowChecks(info: BranchInfo, model: GraphModel, checks: { data?: BranchChecksPayload; error: unknown }): RowChecks {
  if (info.isBase || info.vs === null || info.vs.unmerged === 0) return NONE;
  if (checks.error) return { state: 'failed', message: checks.error instanceof Error ? checks.error.message : String(checks.error) };
  const { data } = checks;
  if (!data) return PENDING;
  if (data.snapshot !== model.payload.snapshot) {
    return { state: 'failed', message: 'Branches moved since this page loaded: reload it to check them again.' };
  }
  const refs = [
    info.local && { name: info.local.name, kind: 'local' as const, row: info.local.row },
    info.remote && { name: info.remote.name, kind: 'remote' as const, row: info.remote.row },
  ].filter((ref) => ref !== null);
  const found = refs
    .map((ref) => data.branches.find((check) => check.name === ref.name && check.kind === ref.kind && check.tip === model.commits[ref.row]?.sha))
    .filter((check) => check !== undefined);
  if (found.length === 0) return NONE;
  const missing = found.find((check) => check.state === 'contents_missing');
  if (missing) return { state: 'contents_missing' };
  const failed = found.find((check) => check.state === 'failed');
  if (failed?.state === 'failed') return { state: 'failed', message: failed.message };
  const checked = found.filter((check) => check.state === 'checked');
  const hints = checked.map(hintOf);
  const first = checked[0]!;
  return { state: 'checked', hint: hints.every((hint) => hint !== null) ? hints[0]! : null, copies: first.equivalent, commits: first.commits };
}
