import { MAX_EXCLUDED_PATH_LENGTH } from '../../shared/api.ts';

/**
 * PLAN §8 Stats: excluded paths, as patterns much like .gitignore's (see StatsSettings):
 *  - a pattern without a slash (`*.lock`, `vendor`) matches a file or folder name at any depth;
 *  - a trailing slash (`dist/`) matches folders only;
 *  - any other slash anchors the pattern at the repository's top (`/docs/api/`, `src/*.gen.ts`);
 *  - `*` matches any run of characters within a name, `?` one character, `[a-z]` / `[!a-z]` one
 *    of (or none of) a set, `\` takes the next character literally, and a `**` part any number of
 *    folders.
 * A folder that matches excludes everything inside it. Matching works name by name, without
 * regular expressions, so a pattern can't make it slow.
 */
export interface PathFilter {
  /** No patterns: nothing is excluded. */
  readonly empty: boolean;
  excludes(path: string): boolean;
}

interface Pattern {
  /** Matches a name at any depth (no slash but a trailing one). */
  floating: boolean;
  /** Matches folders only (a trailing slash). */
  folderOnly: boolean;
  /** The pattern's names, `**` included; a floating pattern has one. */
  parts: string[][];
}

/** Why a pattern can't be used, in the Settings view's words; null when it can. Blank ones are skipped, not refused. */
export function patternProblem(pattern: string): string | null {
  const text = pattern.trim();
  if (text.length > MAX_EXCLUDED_PATH_LENGTH) return `is longer than ${MAX_EXCLUDED_PATH_LENGTH} characters`;
  if ([...text].some((char) => char < ' ' || char === '\x7f')) return 'contains control characters';
  if (text.startsWith('!')) return 'starts with “!”: patterns that bring paths back aren’t supported';
  if (text.startsWith('#')) return 'starts with “#”: comments aren’t supported';
  if (text !== '' && compile(text) === null) return 'names no file or folder';
  return null;
}

export function compileExcludes(patterns: readonly string[]): PathFilter {
  const compiled = patterns.map((pattern) => compile(pattern.trim())).filter((pattern): pattern is Pattern => pattern !== null);
  const known = new Map<string, boolean>();
  return {
    empty: compiled.length === 0,
    excludes(path) {
      let result = known.get(path);
      if (result === undefined) {
        const names = path.split('/').map((name) => [...name]);
        result = compiled.some((pattern) => matches(pattern, names));
        known.set(path, result);
      }
      return result;
    },
  };
}

function compile(text: string): Pattern | null {
  if (text === '' || text.startsWith('!') || text.startsWith('#')) return null;
  // `./dist` means the top folder's dist, like `/dist`.
  let body = text.startsWith('./') ? text.slice(1) : text;
  let folderOnly = false;
  while (body.endsWith('/') && !body.endsWith('\\/')) {
    body = body.slice(0, -1);
    folderOnly = true;
  }
  const anchored = body.includes('/');
  const names = body.split('/').filter((name) => name !== '');
  if (names.length === 0) return null;
  // `**/x` is `x` at any depth, as in .gitignore.
  const floating = !anchored || (names.length === 2 && names[0] === '**' && !names[1]!.includes('**'));
  return { floating, folderOnly, parts: (floating ? names.slice(-1) : names).map((name) => [...name]) };
}

function matches(pattern: Pattern, names: readonly string[][]): boolean {
  if (pattern.floating) {
    const glob = pattern.parts[0]!;
    // The last name is the file itself, which a folder-only pattern can't match.
    const folders = pattern.folderOnly ? names.length - 1 : names.length;
    for (let i = 0; i < folders; i++) if (matchName(glob, names[i]!)) return true;
    return false;
  }
  return matchFrom(pattern, names);
}

/**
 * An anchored pattern against the path's leading names: it excludes the path when it matches all
 * of them (a file, unless the pattern wants a folder) or the first few (a folder the path is in).
 */
function matchFrom(pattern: Pattern, names: readonly string[][]): boolean {
  const { parts, folderOnly } = pattern;
  // seen[p][n]: parts p.. against names n.. was tried and failed.
  const seen = new Set<number>();
  const width = names.length + 1;
  const walk = (p: number, n: number): boolean => {
    if (p === parts.length) return n < names.length || (n === names.length && !folderOnly && n > 0);
    const key = p * width + n;
    if (seen.has(key)) return false;
    let ok: boolean;
    const part = parts[p]!;
    if (part.length === 2 && part[0] === '*' && part[1] === '*') {
      // Zero folders, or one more.
      ok = walk(p + 1, n) || (n < names.length && walk(p, n + 1));
    } else {
      ok = n < names.length && matchName(part, names[n]!) && walk(p + 1, n + 1);
    }
    if (!ok) seen.add(key);
    return ok;
  };
  return walk(0, 0);
}

/**
 * One name against one glob, character by character: `*` backtracks to the last star only, which
 * keeps the work linear in practice and quadratic at worst.
 */
export function matchName(glob: readonly string[], name: readonly string[]): boolean {
  let g = 0;
  let n = 0;
  let star = -1;
  let starFrom = 0;
  while (n < name.length) {
    const step = g < glob.length ? stepAt(glob, g, name[n]!) : 0;
    if (step === -1) {
      star = g++;
      starFrom = n;
    } else if (step > 0) {
      g += step;
      n++;
    } else if (star !== -1) {
      g = star + 1;
      n = ++starFrom;
    } else {
      return false;
    }
  }
  while (g < glob.length && glob[g] === '*') g++;
  return g === glob.length;
}

/** At glob[g]: -1 for a star; else how many glob characters match `char` (0: none do). */
function stepAt(glob: readonly string[], g: number, char: string): number {
  const c = glob[g]!;
  if (c === '*') return -1;
  if (c === '?') return 1;
  if (c === '\\' && g + 1 < glob.length) return glob[g + 1] === char ? 2 : 0;
  if (c === '[') {
    const set = readSet(glob, g);
    if (set) return set.has(char) ? set.length : 0;
  }
  return c === char ? 1 : 0;
}

interface CharSet {
  has(char: string): boolean;
  /** Glob characters the set takes up, brackets included. */
  length: number;
}

/** `[abc]`, `[a-z]`, `[!a-z]` / `[^a-z]` starting at glob[start]; null when the bracket isn't closed (then it is literal). */
function readSet(glob: readonly string[], start: number): CharSet | null {
  let i = start + 1;
  const negated = glob[i] === '!' || glob[i] === '^';
  if (negated) i++;
  const ranges: Array<[string, string]> = [];
  const first = i;
  while (i < glob.length && (glob[i] !== ']' || i === first)) {
    let low = glob[i]!;
    if (low === '\\' && i + 1 < glob.length) low = glob[++i]!;
    if (glob[i + 1] === '-' && i + 2 < glob.length && glob[i + 2] !== ']') {
      let high = glob[i + 2]!;
      if (high === '\\' && i + 3 < glob.length) high = glob[++i + 2]!;
      ranges.push([low, high]);
      i += 3;
    } else {
      ranges.push([low, low]);
      i++;
    }
  }
  if (i >= glob.length) return null;
  return {
    length: i + 1 - start,
    has: (char) => ranges.some(([low, high]) => char >= low && char <= high) !== negated,
  };
}
