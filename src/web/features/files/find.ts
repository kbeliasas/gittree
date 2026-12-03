/** A match of the find bar: its line (0-based index) and where it is in the line. */
export interface Match {
  line: number;
  start: number;
  end: number;
}

/** Matches past this many aren't counted: the bar says "1000+". */
export const MAX_MATCHES = 1_000;

/**
 * Where `query` occurs in the lines, in order. Plain text; it ignores case unless the query has a
 * capital letter (as editors' "smart case" does).
 */
export function findMatches(lines: readonly string[], query: string): Match[] {
  if (query === '') return [];
  const caseSensitive = query !== query.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  const matches: Match[] = [];
  for (let line = 0; line < lines.length; line++) {
    const text = caseSensitive ? lines[line]! : lines[line]!.toLowerCase();
    // toLowerCase can change a string's length (İ → i̇); such lines are searched as they are.
    const haystack = text.length === lines[line]!.length ? text : lines[line]!;
    for (let from = haystack.indexOf(needle); from !== -1; from = haystack.indexOf(needle, from + needle.length)) {
      matches.push({ line, start: from, end: from + needle.length });
      if (matches.length > MAX_MATCHES) return matches;
    }
  }
  return matches;
}

/** The first match at or after `line` (wrapping around), for a search that starts where the view is. */
export function firstMatchFrom(matches: readonly Match[], line: number): number {
  if (matches.length === 0) return -1;
  const index = matches.findIndex((match) => match.line >= line);
  return index === -1 ? 0 : index;
}
