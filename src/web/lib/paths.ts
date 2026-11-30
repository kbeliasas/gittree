/** A path under the home folder as `~/…`, the way it is shown and typed. */
export function tildify(path: string, home: string): string {
  if (path === home) return '~';
  return home !== '' && path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

/** Text that is a path rather than a filter: starts with `/` or `~`. */
export function looksLikePath(text: string): boolean {
  return text.startsWith('/') || text === '~' || text.startsWith('~/');
}
