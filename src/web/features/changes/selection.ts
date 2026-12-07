import type { ChangeArea, ChangedFile, ChangesPayload, ConflictKind, Stash, WorkingFile, WorkOperation } from '../../../shared/api.ts';
import { numberFormat, plural } from '../../lib/format.ts';

/** The groups in the order git status lists them. */
export const AREAS: readonly ChangeArea[] = ['conflicts', 'staged', 'unstaged', 'untracked'];

export const AREA_NAMES: Readonly<Record<ChangeArea, { name: string; compares: string }>> = {
  conflicts: { name: 'Conflicts', compares: 'the working tree against ours and theirs' },
  staged: { name: 'Staged', compares: 'the index against HEAD: what a commit would take' },
  unstaged: { name: 'Unstaged', compares: 'the working tree against the index' },
  untracked: { name: 'Untracked', compares: 'new files git doesn’t track yet' },
};

export const CONFLICT_LABELS: Readonly<Record<ConflictKind, string>> = {
  'both-modified': 'both modified',
  'both-added': 'both added',
  'both-deleted': 'both deleted',
  'added-by-us': 'added by us',
  'added-by-them': 'added by them',
  'deleted-by-us': 'deleted by us',
  'deleted-by-them': 'deleted by them',
};

export interface Selected {
  area: ChangeArea;
  file: WorkingFile;
}

/** The open stash's two lists: its changes against the commit it was made on, and the untracked files it saved. */
export type StashPart = 'stash' | 'stash-untracked';
export const STASH_PARTS: readonly StashPart[] = ['stash', 'stash-untracked'];
/** Where a file of the Changes view is: a working-tree group or a part of the open stash. */
export type Where = ChangeArea | StashPart;

export function isStashPart(where: Where | undefined): where is StashPart {
  return where === 'stash' || where === 'stash-untracked';
}

/** A file of the open stash. */
export interface StashSelected {
  area: StashPart;
  file: ChangedFile;
  stash: Stash;
}

/** A stash's files, as `git stash show --include-untracked` lists them. */
export interface StashFiles {
  /** Its changes to tracked files, staged and unstaged together, against the commit it was made on. */
  stash: readonly ChangedFile[];
  /** The untracked files it saved (stashed with -u). */
  'stash-untracked': readonly ChangedFile[];
}

/** The stash file the URL names, in its part or the other; else the stash's first file. Null for a stash without files. */
export function pickStashFile(files: StashFiles, part: StashPart | undefined, path: string | undefined): { area: StashPart; file: ChangedFile } | null {
  if (path !== undefined) {
    for (const where of part ? [part, ...STASH_PARTS.filter((p) => p !== part)] : STASH_PARTS) {
      const file = files[where].find((f) => f.path === path);
      if (file) return { area: where, file };
    }
  }
  for (const where of STASH_PARTS) {
    const file = files[where][0];
    if (file) return { area: where, file };
  }
  return null;
}

/** What the stash list shows for a stash: git's description without the base commit's hash ("WIP on main: Fix the build"). */
export function stashLabel(stash: Stash): string {
  if (!stash.subject.startsWith('WIP on ') || stash.message === stash.subject) return stash.subject;
  return `WIP on ${stash.branch ?? '(no branch)'}: ${stash.message}`;
}

/**
 * The path whose history (up to the stash's base commit) a stash file's History button opens: where
 * a renamed file came from; null for files the base commit doesn't have (added, untracked).
 */
export function stashHistoryPath(area: StashPart, file: ChangedFile): string | null {
  if (area === 'stash-untracked' || file.status === 'added' || file.status === 'copied') return null;
  return file.status === 'renamed' ? (file.oldPath ?? null) : file.path;
}

/**
 * PLAN §8 nav count: every path with something uncommitted, once (a file staged and then edited
 * again is one), untracked files included, listed or not.
 */
export function changedFileCount(payload: ChangesPayload): number {
  const paths = new Set<string>();
  for (const area of AREAS) for (const file of payload[area]) paths.add(file.path);
  return paths.size + Math.max(0, payload.untrackedTotal - payload.untracked.length);
}

/** "1 conflict, 2 staged, 3 unstaged, 4 untracked": the groups that have files. */
export function changeBreakdown(payload: ChangesPayload): string {
  const parts: string[] = [];
  if (payload.conflicts.length > 0) parts.push(plural(payload.conflicts.length, 'conflict'));
  if (payload.staged.length > 0) parts.push(`${numberFormat.format(payload.staged.length)} staged`);
  if (payload.unstaged.length > 0) parts.push(`${numberFormat.format(payload.unstaged.length)} unstaged`);
  if (payload.untrackedTotal > 0) parts.push(`${numberFormat.format(payload.untrackedTotal)} untracked`);
  return parts.join(', ');
}

/** Every listed file, group by group: what j and k step through. */
export function listed(payload: ChangesPayload): Selected[] {
  return AREAS.flatMap((area) => payload[area].map((file) => ({ area, file })));
}

/**
 * The file whose diff is open: the one the URL names, in its group or, when it moved (staged or
 * unstaged since), in another; else the first file listed. Null when nothing is uncommitted.
 */
export function pick(payload: ChangesPayload, area: ChangeArea | undefined, path: string | undefined): Selected | null {
  if (path !== undefined) {
    for (const where of area ? [area, ...AREAS.filter((a) => a !== area)] : AREAS) {
      const file = payload[where].find((f) => f.path === path);
      if (file) return { area: where, file };
    }
  }
  for (const where of AREAS) {
    const file = payload[where][0];
    if (file) return { area: where, file };
  }
  return null;
}

/**
 * The path whose history (up to HEAD) a file's History button opens: a staged rename's old path;
 * null when HEAD doesn't have the file (added, copied, deleted by us, untracked, no commits yet).
 */
export function historyPath(payload: ChangesPayload, area: ChangeArea, file: WorkingFile): string | null {
  if (payload.head.sha === null || area === 'untracked') return null;
  if (area === 'conflicts') {
    // Stage 2, "ours", is HEAD's version.
    return file.conflict === 'added-by-them' || file.conflict === 'deleted-by-us' || file.conflict === 'both-deleted' ? null : file.path;
  }
  if (area === 'unstaged' && file.status === 'added') return null; // added with --intent-to-add
  // The staged change says what HEAD calls the file.
  const staged = area === 'staged' ? file : payload.staged.find((f) => f.path === file.path);
  if (staged?.status === 'added' || staged?.status === 'copied') return null;
  if (staged?.status === 'renamed') return staged.oldPath ?? null;
  return file.path;
}

/** Why a diff shows no lines, where the usual wording (from the file's status and modes) would mislead. */
export function emptyMessage({ area, file }: Selected): string | undefined {
  if (area === 'conflicts') {
    switch (file.conflict) {
      case 'both-deleted':
        return 'Deleted by both sides: there is nothing to compare.';
      case 'deleted-by-us':
        return 'Deleted by us and changed by them: git has no combined diff for this conflict.';
      case 'deleted-by-them':
        return 'Changed by us and deleted by them: git has no combined diff for this conflict.';
      case 'added-by-us':
        return 'Added by us: git has no combined diff for this conflict.';
      case 'added-by-them':
        return 'Added by them: git has no combined diff for this conflict.';
      default:
        return 'No differences from either side.';
    }
  }
  if (file.repository) return 'Another git repository: git lists it as one untracked folder, not its files.';
  return undefined;
}

/** "1 commit ahead of origin/main", "2 ahead and 3 behind origin/main", "Up to date with origin/main". */
export function upstreamText(upstream: NonNullable<ChangesPayload['upstream']>): string {
  const { name, ahead, behind } = upstream;
  if (upstream.gone) return `Its upstream ${name} is gone`;
  if (ahead === 0 && behind === 0) return `Up to date with ${name}`;
  if (behind === 0) return `${plural(ahead, 'commit')} ahead of ${name}`;
  if (ahead === 0) return `${plural(behind, 'commit')} behind ${name}`;
  return `${ahead} ahead and ${behind} behind ${name}`;
}

/** "Merge in progress", "Rebase in progress, step 2 of 5". */
export function operationTitle(operation: WorkOperation): string {
  const step = operation.step !== undefined && operation.steps !== undefined ? `, step ${operation.step} of ${operation.steps}` : '';
  switch (operation.kind) {
    case 'merge':
      return 'Merge in progress';
    case 'rebase':
      return `Rebase in progress${step}`;
    case 'cherry-pick':
      return 'Cherry-pick in progress';
    case 'revert':
      return 'Revert in progress';
    case 'am':
      return `git am in progress${step}`;
    case 'bisect':
      return 'Bisect in progress';
  }
}
