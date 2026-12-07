import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

import type { WorkOperation } from '../../shared/api.ts';

const FULL_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * What git is in the middle of in this working tree, from the files it keeps in the git directory
 * while a merge, rebase, cherry-pick, revert, `git am` or bisect waits for the user (each worktree
 * has its own: `gitDir` is `.git/worktrees/<name>` for a linked one). Only reads; null: none.
 */
export async function readOperation(gitDir: string): Promise<WorkOperation | null> {
  const read = (name: string) => readText(join(gitDir, name));

  // A rebase stops like a cherry-pick (REBASE_HEAD is the commit it stopped at), so it is checked first.
  if (await isFolder(join(gitDir, 'rebase-merge'))) {
    const [branch, onto, step, steps, stopped] = await Promise.all([
      read('rebase-merge/head-name'),
      read('rebase-merge/onto'),
      read('rebase-merge/msgnum'),
      read('rebase-merge/end'),
      read('REBASE_HEAD'),
    ]);
    return rebase('rebase', { branch, onto, step, steps, stopped });
  }
  if (await isFolder(join(gitDir, 'rebase-apply'))) {
    // The apply backend of git rebase, and git am, which says so with an `applying` file.
    const [applying, branch, onto, step, steps, stopped] = await Promise.all([
      read('rebase-apply/applying'),
      read('rebase-apply/head-name'),
      read('rebase-apply/onto'),
      read('rebase-apply/next'),
      read('rebase-apply/last'),
      read('REBASE_HEAD'),
    ]);
    return rebase(applying === null ? 'rebase' : 'am', { branch, onto, step, steps, stopped });
  }

  const merging = await read('MERGE_HEAD');
  if (merging !== null) {
    const message = await read('MERGE_MSG');
    const subject = message?.split('\n', 1)[0]?.trim();
    return { kind: 'merge', commits: hashes(merging), ...(subject ? { subject } : {}) };
  }
  const picking = await read('CHERRY_PICK_HEAD');
  if (picking !== null) return { kind: 'cherry-pick', commits: hashes(picking) };
  const reverting = await read('REVERT_HEAD');
  if (reverting !== null) return { kind: 'revert', commits: hashes(reverting) };
  if ((await read('BISECT_START')) !== null) return { kind: 'bisect', commits: [] };
  return null;
}

interface RebaseFiles {
  branch: string | null;
  onto: string | null;
  step: string | null;
  steps: string | null;
  stopped: string | null;
}

function rebase(kind: 'rebase' | 'am', files: RebaseFiles): WorkOperation {
  const operation: WorkOperation = { kind, commits: hashes(files.stopped ?? '') };
  // `refs/heads/feature`; "detached HEAD" when the rebase started without a branch.
  const branch = files.branch?.trim();
  if (branch?.startsWith('refs/heads/')) operation.branch = branch.slice('refs/heads/'.length);
  const onto = files.onto?.trim();
  if (onto && FULL_HASH.test(onto)) operation.onto = onto;
  const step = count(files.step);
  const steps = count(files.steps);
  if (step !== undefined && steps !== undefined) {
    operation.step = step;
    operation.steps = steps;
  }
  return operation;
}

function hashes(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => FULL_HASH.test(line));
}

function count(text: string | null): number | undefined {
  const value = Number.parseInt(text?.trim() ?? '', 10);
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR') return null;
    throw error;
  }
}

async function isFolder(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}
