import type { BranchInfo } from './rows.ts';

/**
 * PLAN §8: the commands that delete a branch, for copying — gittree never runs them. Merged
 * branches get `git branch -d`; a branch with commits the base doesn't have gets `-D`, copied only
 * through "Copy (force)" with what it drops (M5, the user's pick). A row's cleanup deletes its
 * local branch and the remote branch shown with it.
 */
export interface Deletion {
  key: string;
  /** The local branch, and whether git needs `-D` for it (the base doesn't have its commits). */
  local: { name: string; force: boolean } | null;
  remote: { remote: string; branch: string } | null;
  /** Commits the base branch doesn't have that deleting the row drops. */
  drops: number;
  /** What isn't deleted, and why. */
  notes: string[];
}

/** What deleting a row takes; null for the base and the default branch, or before the counts are in. */
export function deletionOf(info: BranchInfo): Deletion | null {
  if (info.isBase || info.isDefault || info.vs === null) return null;
  const deletion: Deletion = { key: info.key, local: null, remote: null, drops: info.vs.unmerged, notes: [] };
  if (info.local) {
    if (info.isHead) deletion.notes.push(`${info.local.name} is checked out: git deletes it only after you switch to another branch.`);
    else deletion.local = { name: info.local.name, force: info.vs.ahead > 0 };
  }
  if (info.remote) {
    if (info.remote.remote === '' || info.remote.remote.startsWith('-')) {
      deletion.notes.push(`${info.remote.name} isn't on a remote gittree knows by name, so it gets no command.`);
    } else {
      deletion.remote = { remote: info.remote.remote, branch: info.remote.branch };
    }
  }
  return deletion;
}

/** Commands for some deletions: local branches by `-d` and by `-D`, then one command per remote. */
export function commandsFor(deletions: readonly Deletion[]): string[] {
  const soft: string[] = [];
  const hard: string[] = [];
  const byRemote = new Map<string, string[]>();
  for (const deletion of deletions) {
    if (deletion.local) (deletion.local.force ? hard : soft).push(deletion.local.name);
    if (deletion.remote) byRemote.set(deletion.remote.remote, [...(byRemote.get(deletion.remote.remote) ?? []), deletion.remote.branch]);
  }
  const commands: string[] = [];
  if (soft.length > 0) commands.push(`git branch -d ${names(soft)}`);
  if (hard.length > 0) commands.push(`git branch -D ${names(hard)}`);
  for (const [remote, branches] of byRemote) commands.push(`git push ${shellQuote(remote)} --delete ${names(branches)}`);
  return commands;
}

export interface Cleanup {
  /** Shell commands, one per line. */
  commands: string[];
  /** Commits the base branch doesn't have that the commands delete; > 0 means force. */
  drops: number;
  notes: string[];
}

/** One row's cleanup. */
export function cleanupOf(info: BranchInfo): Cleanup | null {
  const deletion = deletionOf(info);
  return deletion && { commands: commandsFor([deletion]), drops: deletion.drops, notes: deletion.notes };
}

/** Branch names for a command line; `--` first when one starts with a dash, so git doesn't read it as an option. */
export function names(list: readonly string[]): string {
  const quoted = list.map(shellQuote).join(' ');
  return list.some((name) => name.startsWith('-')) ? `-- ${quoted}` : quoted;
}

/**
 * Quotes a word for POSIX shells and zsh. Branch names come from other people's repositories too:
 * `;`, `$`, backticks or a leading `=` (zsh) must not do anything when the commands are pasted.
 */
export function shellQuote(word: string): string {
  return /^[A-Za-z0-9._/+@%,-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;
}
