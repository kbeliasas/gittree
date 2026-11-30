import { quoteValue } from '../../lib/query.ts';

/**
 * The search term for one file (a palette pick, until M6's file view): glob characters escaped,
 * since `path:` with `*`, `?` or `[` is a git glob and `[id]` would match `i` or `d`; quoted when
 * it has spaces.
 */
export function pathTerm(path: string): string {
  const literal = /[*?[]/.test(path) ? path.replace(/[\\*?[\]]/g, '\\$&') : path;
  return `path:${quoteValue(literal)}`;
}
