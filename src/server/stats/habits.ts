import type { Habits, LandingKind } from '../../shared/api.ts';

/** A commit as the habits read it. */
export interface LineCommit {
  sha: string;
  /** First parent first. */
  parents: readonly string[];
  /** Author date, unix seconds. */
  time: number;
  subject: string;
}

/**
 * Subjects of squash merges, by hosting service: GitHub's squash (and its default merge title) ends
 * with the pull request number, Bitbucket writes "Merged in <branch> (pull request #N)", Azure DevOps
 * "Merged PR N: <title>". GitLab's squash commits keep the merge request's title, which says nothing:
 * they count as direct commits. An estimate either way (PLAN §8).
 */
const SQUASH = [/\(#\d+\)\s*$/, /^Merged in \S+ \(pull request #\d+\)/, /^Merged PR \d+:/];

/** How a commit on a first-parent line got there. */
export function landingKind(commit: Pick<LineCommit, 'parents' | 'subject'>): LandingKind {
  if (commit.parents.length > 1) return 'merge';
  return SQUASH.some((pattern) => pattern.test(commit.subject)) ? 'squash' : 'direct';
}

const BRANCH_IN_SUBJECT: ReadonlyArray<[RegExp, (match: RegExpExecArray) => string]> = [
  [/^Merge (?:remote-tracking )?branch '([^']+)'/, (m) => m[1]!],
  [/^Merge pull request #\d+ from [^/\s]+\/(\S+)/, (m) => m[1]!],
  [/^Merged in (\S+) \(pull request #\d+\)/, (m) => m[1]!],
];

/** The merged branch, as git, GitHub or Bitbucket name it in a merge's subject; null when the subject doesn't say. */
export function mergedBranch(subject: string): string | null {
  for (const [pattern, name] of BRANCH_IN_SUBJECT) {
    const match = pattern.exec(subject);
    if (match) return name(match);
  }
  return null;
}

/**
 * PLAN §8 Branch & merge habits: the first-parent line from `tip` (main as a sequence of merges and
 * direct commits) and, for each merge, the commits it brought in: those its other parents reach and
 * the line before it doesn't. The line is walked oldest first, so each commit is visited once in all.
 * `commits` is every commit the tip reaches (a shallow clone's boundary ends the walk).
 */
export function habits(commits: ReadonlyMap<string, LineCommit>, tip: string, branch: string, range: { since?: number; until?: number }): Habits {
  const inRange = (time: number) => (range.since === undefined || time >= range.since) && (range.until === undefined || time < range.until);
  const line: LineCommit[] = [];
  for (let commit = commits.get(tip); commit; commit = commit.parents[0] === undefined ? undefined : commits.get(commit.parents[0])) {
    line.push(commit);
  }

  const seen = new Set<string>();
  const merges: Habits['merges'] = [];
  for (let i = line.length - 1; i >= 0; i--) {
    const commit = line[i]!;
    if (commit.parents.length > 1) {
      let brought = 0;
      let first: number | null = null;
      const stack = commit.parents.slice(1);
      while (stack.length > 0) {
        const sha = stack.pop()!;
        if (seen.has(sha)) continue;
        seen.add(sha);
        const merged = commits.get(sha);
        if (!merged) continue; // beyond a shallow clone's boundary
        if (merged.parents.length < 2) {
          brought++;
          if (first === null || merged.time < first) first = merged.time;
        }
        stack.push(...merged.parents);
      }
      if (inRange(commit.time)) {
        merges.push({ sha: commit.sha, time: commit.time, subject: commit.subject, branch: mergedBranch(commit.subject), commits: brought, first });
      }
    }
    seen.add(commit.sha);
  }
  merges.reverse();

  const shown = line.filter((commit) => inRange(commit.time));
  return {
    branch,
    line: { time: shown.map((commit) => commit.time), kind: shown.map(landingKind) },
    merges,
  };
}
