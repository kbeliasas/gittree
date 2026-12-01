import type { BranchInfo } from './rows.ts';

/**
 * PLAN §8: the commands that delete a branch, for copying — gittree never runs them. Merged
 * branches get `git branch -d`; a branch with commits the base doesn't have gets `-D`, copied only
 * through "Copy (force)" with what it drops (M5, the user's pick). A row's cleanup deletes its
 * local branch and the remote branch shown with it.
 */
export interface Cleanup {
  /** Shell commands, one per line. */
  commands: string[];
  /** Commits the base branch doesn't have that the commands delete; > 0 means force. */
  drops: number;
  /** What isn't deleted, and why. */
  notes: string[];
}

export function cleanupOf(info: BranchInfo): Cleanup | null {
  if (info.isBase || info.vs === null) return null;
  const commands: string[] = [];
  const notes: string[] = [];

  if (info.local) {
    if (info.isHead) {
      notes.push(`${info.local.name} is checked out: git deletes it only after you switch to another branch.`);
    } else {
      commands.push(`git branch ${info.vs.ahead > 0 ? '-D' : '-d'} ${names([info.local.name])}`);
    }
  }
  if (info.remote) {
    if (info.remote.remote === '' || info.remote.remote.startsWith('-')) {
      notes.push(`${info.remote.name} isn't on a remote gittree knows by name, so it gets no command.`);
    } else {
      commands.push(`git push ${shellQuote(info.remote.remote)} --delete ${names([info.remote.branch])}`);
    }
  }
  return { commands, drops: info.vs.unmerged, notes };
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
