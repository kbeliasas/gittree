import { homedir } from 'node:os';
import { dirname, isAbsolute, join, sep } from 'node:path';

/** `~` and `~/…` as the home folder; anything else unchanged. */
export function expandHome(path: string, home: string = homedir()): string {
  if (path === '~') return home;
  if (path.startsWith('~/')) return join(home, path.slice(2));
  return path;
}

/** The home folder as `~`: how paths are written in Settings and shown in the app. */
export function tildify(path: string, home: string = homedir()): string {
  if (path === home) return '~';
  return path.startsWith(home + sep) ? `~${path.slice(home.length)}` : path;
}

/** A full path, or one that starts at the home folder (`~`, `~/code`). */
export function isFullPath(path: string): boolean {
  return isAbsolute(path) || path === '~' || path.startsWith('~/');
}

/** Drops trailing slashes, except the one that is the whole path ("/"). */
export function trimSlashes(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  return trimmed === '' && path.startsWith('/') ? '/' : trimmed;
}

/** The root of a disk ("/"), where nothing is searched without being asked. */
export function isFilesystemRoot(path: string): boolean {
  return dirname(path) === path;
}
