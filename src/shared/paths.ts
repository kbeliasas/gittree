/**
 * Drops trailing slashes, except the one that is the whole path ("/"). A loop rather than a regex
 * such as `/\/+$/`, which takes quadratic time on a long run of slashes that isn't at the end.
 */
export function trimSlashes(path: string): string {
  let end = path.length;
  while (end > 1 && path.charCodeAt(end - 1) === SLASH) end--;
  return path.slice(0, end);
}

const SLASH = 0x2f;
