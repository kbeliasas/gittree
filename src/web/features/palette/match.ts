/**
 * Ranking for the Cmd+K palette (PLAN §8). Names, paths and actions match fuzzily: the typed
 * letters in order, best when they form one run or start words (`fsl` finds `feature/SHOP-12-login`);
 * a plain substring always beats a scattered match. Commit subjects match word by word instead, so a
 * few letters don't light up half the history. Everything here is linear in the text's length:
 * the palette ranks thousands of commits and files on every keystroke.
 */

export interface TextMatch {
  score: number;
  /** Indexes of the matched characters in the text, for highlighting. */
  positions: number[];
}

/** A substring match scores at least this; a scattered one stays below it. */
export const SUBSTRING = 100;
/** A scattered match needs about this much per typed letter: letters strewn over a long path are noise. */
const MIN_SCATTERED_PER_LETTER = 2;

/**
 * Matches `query` (already lowercased, without surrounding spaces) against `text`; `lower` is
 * `text.toLowerCase()`, computed once by the caller. null: not every letter is there in order.
 */
export function fuzzyMatch(query: string, text: string, lower: string = text.toLowerCase()): TextMatch | null {
  if (query === '') return { score: 0, positions: [] };
  const at = substringAt(query, text, lower);
  if (at >= 0) {
    let score = SUBSTRING + query.length * 4;
    if (at === 0) score += 40;
    else if (startsWord(text, at)) score += 25;
    if (lower.length === query.length) score += 30;
    score -= Math.min(at, 20) * 0.5 + Math.min(lower.length - query.length, 100) * 0.05;
    return { score, positions: range(at, at + query.length) };
  }
  // Two greedy passes: one that prefers letters starting a word, one that takes the first match.
  const words = scattered(query, text, lower, true);
  const plain = scattered(query, text, lower, false);
  const best = !words ? plain : !plain || words.score >= plain.score ? words : plain;
  return best && best.score >= query.length * MIN_SCATTERED_PER_LETTER ? best : null;
}

/** `query` as one piece of `text` (a repository's path), or null. */
export function substringMatch(query: string, text: string, lower: string = text.toLowerCase()): TextMatch | null {
  const match = query === '' ? null : fuzzyMatch(query, text, lower);
  return match && match.score >= SUBSTRING ? match : null;
}

/** Where `query` starts in `lower`, preferring an occurrence that starts a word. */
function substringAt(query: string, text: string, lower: string): number {
  const first = lower.indexOf(query);
  if (first <= 0 || startsWord(text, first)) return first;
  for (let at = lower.indexOf(query, first + 1); at >= 0; at = lower.indexOf(query, at + 1)) {
    if (startsWord(text, at)) return at;
  }
  return first;
}

function scattered(query: string, text: string, lower: string, preferWords: boolean): TextMatch | null {
  const positions: number[] = [];
  let score = 0;
  let from = 0;
  for (const char of query) {
    const previous = positions.length > 0 ? positions[positions.length - 1]! : -2;
    let index = lower[previous + 1] === char ? previous + 1 : -1; // keep a run going
    if (index < 0 && preferWords) index = nextWordStart(char, text, lower, from);
    if (index < 0) index = lower.indexOf(char, from);
    if (index < 0) return null;
    score += index === previous + 1 ? 6 : startsWord(text, index) ? 8 : 1;
    score -= Math.min(index - from, 10) * 0.2;
    positions.push(index);
    from = index + 1;
  }
  return { score: Math.min(score - lower.length * 0.02, SUBSTRING - 1), positions };
}

function nextWordStart(char: string, text: string, lower: string, from: number): number {
  for (let index = lower.indexOf(char, from); index >= 0; index = lower.indexOf(char, index + 1)) {
    if (startsWord(text, index)) return index;
  }
  return -1;
}

const SEPARATORS = new Set([' ', '/', '-', '_', '.', ':', '(', '[', '"', "'", '@', '#']);

/** The character at `index` begins a word: after a separator, or a capital after a small letter. */
export function startsWord(text: string, index: number): boolean {
  if (index === 0) return true;
  const before = text[index - 1]!;
  if (SEPARATORS.has(before)) return true;
  const char = text[index]!;
  return char !== char.toLowerCase() && before === before.toLowerCase() && before !== before.toUpperCase();
}

/**
 * A commit subject against the typed words (lowercased): every word must occur in it, in any
 * order. More words that start a word in the subject rank higher.
 */
export function subjectMatch(words: readonly string[], subject: string, lower: string = subject.toLowerCase()): TextMatch | null {
  if (words.length === 0) return null;
  const positions: number[] = [];
  let score = SUBSTRING;
  for (const word of words) {
    const at = substringAt(word, subject, lower);
    if (at < 0) return null;
    score += word.length * 4 + (startsWord(subject, at) ? 15 : 0) - Math.min(at, 40) * 0.2;
    for (let i = at; i < at + word.length; i++) positions.push(i);
  }
  return { score, positions: [...new Set(positions)].sort((a, b) => a - b) };
}

/** A query that can be a commit hash prefix: 4 to 64 hex digits. */
export function hashPrefix(query: string): string | null {
  return /^[0-9a-f]{4,64}$/i.test(query) ? query.toLowerCase() : null;
}

function range(start: number, end: number): number[] {
  return Array.from({ length: end - start }, (_, i) => start + i);
}
