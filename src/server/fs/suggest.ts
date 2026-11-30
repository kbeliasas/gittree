import type { Dirent } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

import type { DirSuggestion } from '../../shared/api.ts';
import { trimSlashes } from '../../shared/paths.ts';
import { expandHome, isFullPath } from './paths.ts';

/** Suggestions shown at once. */
export const MAX_SUGGESTIONS = 50;

/**
 * Folders that complete a partly typed path: `~/co` → `~/code`, `~/code/` → its folders. Only
 * full paths (or `~`) are completed; hidden folders only once their leading dot is typed. Each
 * says whether it is a git repository. Folder names only: never files, never their contents.
 */
export async function suggestFolders(input: string, home: string): Promise<DirSuggestion[]> {
  if (!isFullPath(input) || input === '~') return [];
  const cut = input.lastIndexOf('/');
  const typedParent = input.slice(0, cut + 1); // keeps the slash, and a leading ~
  const prefix = input.slice(cut + 1).toLowerCase();
  const parent = expandHome(typedParent, home);

  let entries: Dirent[];
  try {
    entries = await readdir(parent, { withFileTypes: true });
  } catch {
    return [];
  }
  const names = entries
    .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
    .map((entry) => entry.name)
    .filter((name) => name.toLowerCase().startsWith(prefix) && (prefix.startsWith('.') || !name.startsWith('.')))
    .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));

  // Looking inside ~/Documents, ~/Desktop or a removable disk makes macOS ask for permission: not
  // while you are only typing ~/ or /Volumes/ (repositories rarely sit right there anyway).
  const look = !LOOK_NOT_INSIDE.has(trimSlashes(parent)) && trimSlashes(parent) !== home;
  const suggestions: DirSuggestion[] = [];
  for (const name of names) {
    if (suggestions.length >= MAX_SUGGESTIONS) break;
    const repo = look ? await looksLikeRepository(join(parent, name)) : false;
    if (repo === null) continue; // a link to something that isn't a folder
    suggestions.push({ name, path: `${typedParent}${name}`, repo });
  }
  return suggestions;
}

/** Folders whose subfolders aren't looked into while suggesting: the disk's root and the mounted disks. */
const LOOK_NOT_INSIDE: ReadonlySet<string> = new Set(['/', '/Volumes', '/mnt', '/media']);

/** true: has `.git` (or is a bare repository); false: an ordinary folder; null: not a folder. */
async function looksLikeRepository(dir: string): Promise<boolean | null> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    // A folder that can't be read is still a folder you may want to type into.
    return (error as NodeJS.ErrnoException).code === 'ENOTDIR' ? null : false;
  }
  if (names.includes('.git')) return true;
  return dir.endsWith('.git') && names.includes('HEAD') && names.includes('objects') && names.includes('refs');
}
