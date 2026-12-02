import { fuzzyMatch, hashPrefix, subjectMatch, substringMatch, SUBSTRING, type TextMatch } from './match.ts';

export type GroupId = 'recent' | 'actions' | 'repos' | 'refs' | 'commits' | 'files';
export type SourceGroup = Exclude<GroupId, 'recent'>;

export interface RunOptions {
  /** Shift+Enter (or Shift+click): a branch is focused instead of just selected. */
  shift: boolean;
}

/** Something the palette can list: an action, a repository, a branch or tag, a commit or a file. */
export interface Candidate {
  /** Unique and stable from one opening to the next: recent picks are remembered by it. */
  key: string;
  group: SourceGroup;
  title: string;
  /** Matched instead of the title (a file's whole path). */
  text?: string;
  /** Where the title sits in `text` (a file's name at the end of its path). */
  titleOffset?: number;
  /** Also matched, but only as one piece: a repository's path (scattered letters there are noise). */
  also?: string;
  detail?: string;
  /** Shown on the right: a key, or what kind of thing it is. */
  hint?: string;
  /** For commits: the full hash (hash prefixes match it) and the row (lower is newer). */
  sha?: string;
  row?: number;
  /** Listed while nothing is typed (actions, recent repositories). */
  idle?: boolean;
  run(options: RunOptions): void;
}

export interface RankedItem {
  candidate: Candidate;
  /** Indexes of the title's matched characters. */
  highlight: readonly number[];
}

export interface Section {
  group: GroupId;
  title: string;
  items: RankedItem[];
}

export const GROUP_TITLES: Record<GroupId, string> = {
  recent: 'Recent',
  actions: 'Actions',
  repos: 'Repositories',
  refs: 'Branches and tags',
  commits: 'Commits',
  files: 'Files',
};

/** How many of each kind are listed. */
export const GROUP_LIMITS: Record<SourceGroup, number> = { actions: 10, repos: 6, refs: 10, commits: 20, files: 15 };
/** Recent picks listed while nothing is typed. */
export const RECENT_LIMIT = 6;

const ORDER: readonly SourceGroup[] = ['actions', 'repos', 'refs', 'commits', 'files'];
/** Nudges which kind comes first when matches are about as good: an action or a branch over a file. */
const WEIGHT: Record<SourceGroup, number> = { actions: 20, refs: 10, repos: 5, commits: 0, files: -5 };
/** A recent pick floats up within its kind. */
const RECENT_BONUS = 8;

/**
 * The palette's sections for `query`. With nothing typed: recent picks, the actions and the
 * recent repositories. Otherwise each kind's best matches, kinds with the best match first.
 */
export function rankPalette(
  query: string,
  candidates: readonly Candidate[],
  recentKeys: readonly string[],
  limits: Partial<Record<SourceGroup, number>> = {},
): Section[] {
  const limit = (group: SourceGroup) => limits[group] ?? GROUP_LIMITS[group];
  const typed = query.trim().toLowerCase();
  if (typed === '') return idleSections(candidates, recentKeys, limit);

  const recent = new Set(recentKeys);
  const words = typed.split(/\s+/);
  const hash = words.length === 1 ? hashPrefix(typed) : null;
  const scored: Record<SourceGroup, Array<{ item: RankedItem; score: number; row: number }>> = {
    actions: [],
    repos: [],
    refs: [],
    commits: [],
    files: [],
  };
  for (const candidate of candidates) {
    const match = matchCandidate(candidate, typed, words, hash);
    if (!match) continue;
    const score = match.score + (recent.has(candidate.key) ? RECENT_BONUS : 0);
    scored[candidate.group].push({ item: { candidate, highlight: titleHighlight(candidate, match) }, score, row: candidate.row ?? 0 });
  }

  const sections: Array<Section & { best: number; order: number }> = [];
  for (const [order, group] of ORDER.entries()) {
    const list = scored[group];
    if (list.length === 0) continue;
    // Commits about as good as each other: the newer first.
    const key = group === 'commits' ? (score: number) => Math.floor(score / 5) : (score: number) => score;
    list.sort((a, b) => key(b.score) - key(a.score) || a.row - b.row || a.item.candidate.title.localeCompare(b.item.candidate.title));
    const best = Math.max(...list.map((entry) => entry.score)) + WEIGHT[group];
    sections.push({ group, title: GROUP_TITLES[group], items: list.slice(0, limit(group)).map((entry) => entry.item), best, order });
  }
  sections.sort((a, b) => b.best - a.best || a.order - b.order);
  return sections.map(({ group, title, items }) => ({ group, title, items }));
}

function idleSections(candidates: readonly Candidate[], recentKeys: readonly string[], limit: (group: SourceGroup) => number): Section[] {
  const byKey = new Map(candidates.map((candidate) => [candidate.key, candidate]));
  const recent = recentKeys
    .map((key) => byKey.get(key))
    .filter((candidate): candidate is Candidate => candidate !== undefined)
    .slice(0, RECENT_LIMIT);
  const shown = new Set(recent.map((candidate) => candidate.key));
  const sections: Section[] = [];
  if (recent.length > 0) sections.push({ group: 'recent', title: GROUP_TITLES.recent, items: recent.map(plain) });
  for (const group of ORDER) {
    const items = candidates.filter((candidate) => candidate.group === group && candidate.idle && !shown.has(candidate.key));
    if (items.length > 0) sections.push({ group, title: GROUP_TITLES[group], items: items.slice(0, limit(group)).map(plain) });
  }
  return sections;
}

function plain(candidate: Candidate): RankedItem {
  return { candidate, highlight: [] };
}

function matchCandidate(candidate: Candidate, typed: string, words: readonly string[], hash: string | null): TextMatch | null {
  if (candidate.group === 'commits') {
    if (hash !== null && candidate.sha?.startsWith(hash)) return { score: 300 + hash.length, positions: [] };
    return subjectMatch(words, candidate.title);
  }
  const match = fuzzyMatch(typed, candidate.text ?? candidate.title);
  if (match && (match.score >= SUBSTRING || candidate.also === undefined)) return match;
  const piece = candidate.also === undefined ? null : substringMatch(typed, candidate.also);
  // A piece of the path counts a little less than the same piece of the name; nothing to highlight in the title.
  return piece ? { score: piece.score - 10, positions: [] } : match;
}

/** The matched characters that fall in the title (a file's name within its path). */
function titleHighlight(candidate: Candidate, match: TextMatch): number[] {
  if (candidate.text === undefined) return match.positions;
  const start = candidate.titleOffset ?? 0;
  const end = start + candidate.title.length;
  return match.positions.filter((position) => position >= start && position < end).map((position) => position - start);
}
