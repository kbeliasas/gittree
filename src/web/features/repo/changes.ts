import type { RefChange } from '../../../shared/api.ts';

export interface ChangeGroups {
  /** Refs that moved to another commit. */
  updated: RefChange[];
  added: RefChange[];
  deleted: RefChange[];
}

/** A fetch's ref changes by what happened to each ref, keeping their order (remote branches, local branches, tags). */
export function groupChanges(changes: readonly RefChange[]): ChangeGroups {
  const groups: ChangeGroups = { updated: [], added: [], deleted: [] };
  for (const change of changes) {
    if (change.from && change.to) groups.updated.push(change);
    else if (change.to) groups.added.push(change);
    else groups.deleted.push(change);
  }
  return groups;
}
