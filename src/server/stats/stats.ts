import { ALL_REFS, STATS_COMMIT_LIMIT, type RefKind, type StatsEvent, type StatsPayload } from '../../shared/api.ts';
import { Channel } from '../channel.ts';
import { HttpError } from '../errors.ts';
import { isMissingObjectError } from '../git/partial.ts';
import type { GitRunner } from '../git/runner.ts';
import { readSnapshot, type RefsSnapshot } from '../graph/graph.ts';
import type { LruCache } from '../lru.ts';
import { batches, inParallel } from '../parallel.ts';
import type { Repo } from '../repos/repo.ts';
import { compileExcludes } from './exclude.ts';
import { habits } from './habits.ts';
import { hotspots, type HotspotCommit } from './hotspots.ts';
import { readChanges, type FileChange } from './numstat.ts';
import type { ChangeStore } from './store.ts';

/**
 * PLAN §8 Stats, from the server: the commits a branch (or every ref) reaches in a date range,
 * merges left out, each with its author, time and lines changed outside the excluded paths (the
 * browser groups them by week, day, person and hour); where those changes went, per file and folder
 * (File hotspots); and the branch's first-parent line with its merges (Branch & merge habits). What
 * each commit changed is counted once and cached (ChangeStore); a first run reports its progress.
 */
export interface StatsRequest {
  /** A branch or tag, or ALL_REFS; the default branch when absent. */
  ref?: string;
  /** Author dates from (inclusive) and before (exclusive), unix seconds. */
  since?: number;
  until?: number;
  /** Excluded path patterns; none: everything counts. */
  exclude: readonly string[];
}

/** Batch sizes and parallelism; tests make them small. */
export interface StatsTuning {
  firstBatch: number;
  batch: number;
  parallel: number;
}

/** Commits per git process. The first batch is small, so a partial clone's failure shows quickly. */
const FIRST_BATCH = 50;
const BATCH = 500;
/** diff-tree processes at once (the runner allows 8 in all); counting lines is CPU-bound. */
const PARALLEL = 2;
const LOG_TIMEOUT_MS = 120_000;

/**
 * `git log` format for the ref's commits, merges included: six NUL-terminated fields; `--date=raw`
 * makes %ad "<seconds> <±hhmm>". With `--date-order` children come before their parents.
 */
const COMMITS_FORMAT = '--format=%H%x00%P%x00%aN%x00%aE%x00%ad%x00%s%x00';
const FIELDS = 6;

export interface CommitInfo {
  sha: string;
  /** First parent first; none for roots and a shallow clone's boundary. */
  parents: string[];
  /** After .mailmap. */
  name: string;
  email: string;
  /** Author date. */
  time: number;
  /** Minutes east of UTC. */
  tz: number;
  subject: string;
}

export interface StatsOptions {
  /** Finished payloads by request and snapshot. */
  results?: LruCache<string, StatsPayload>;
  tuning?: Partial<StatsTuning>;
}

/**
 * Starts the stats for a request. What fails before anything is counted (an unknown ref, git
 * failing to list commits) is thrown, so the route can answer with it; later failures arrive as an
 * `error` event. Aborting `signal` stops git; what was counted by then stays cached.
 */
export async function startStats(
  git: GitRunner,
  repo: Repo,
  store: ChangeStore,
  request: StatsRequest,
  signal: AbortSignal,
  options: StatsOptions = {},
): Promise<AsyncGenerator<StatsEvent>> {
  const snapshot = await readSnapshot(git, repo, signal);
  const scope = resolveScope(snapshot, request.ref);
  const key = [repo.id, snapshot.id, scope.ref ?? ALL_REFS, request.since ?? '', request.until ?? '', ...request.exclude].join('\0');
  const cached = options.results?.get(key);
  if (cached) return replay(cached);

  const [all, exists] = await Promise.all([listCommits(git, repo, scope.tips, signal), scope.tip ? listFiles(git, repo, scope.tip, signal) : new Set<string>()]);
  // What stats count: commits other than merges, in the range (the newest, past the limit).
  const counted = all.filter((commit) => commit.parents.length < 2);
  const inRange = counted.filter((commit) => (request.since === undefined || commit.time >= request.since) && (request.until === undefined || commit.time < request.until));
  const truncated = inRange.length > STATS_COMMIT_LIMIT;
  if (truncated) inRange.length = STATS_COMMIT_LIMIT;
  // File hotspots also read the commits after the range's oldest one, to know where renames took
  // its files: what they changed is counted (and cached) too.
  const oldest = inRange.at(-1);
  const read = oldest === undefined ? [] : counted.slice(0, counted.indexOf(oldest) + 1);
  await store.load();

  async function* events(): AsyncGenerator<StatsEvent> {
    try {
      const progress = new Channel<StatsEvent>();
      const done = store.exclusive(() => count(git, repo, store, read, snapshot.shallow, signal, progress, options.tuning)).finally(() => progress.close());
      done.catch(() => {}); // awaited below, after the progress
      yield* progress;
      const contents = await done;
      const stats = summarize({ snapshot, scope, request, all, counted, inRange, read, exists, truncated, contents, store });
      options.results?.set(key, stats);
      yield { type: 'done', stats };
    } catch (error) {
      if (signal.aborted) return; // the client left: nobody to tell
      yield { type: 'error', error: 'stats_failed', message: error instanceof Error ? error.message : String(error) };
    }
  }
  return events();
}

async function* replay(stats: StatsPayload): AsyncGenerator<StatsEvent> {
  yield { type: 'done', stats };
}

interface Scope {
  /** The ref counted; null: every ref. */
  ref: string | null;
  tips: string[];
  /**
   * The commit whose files hotspots list and whose first-parent line the habits follow: the ref's;
   * with every ref, the default branch's (or HEAD). Null without commits.
   */
  tip: string | null;
  /** The name of that line. */
  line: string | null;
}

/** The commits a request covers: one ref's (a local branch before a remote one before a tag of the same name), or every ref's. */
export function resolveScope(snapshot: RefsSnapshot, ref: string | undefined): Scope {
  const rank: Record<RefKind, number> = { local: 0, remote: 1, tag: 2 };
  const find = (name: string) => snapshot.refs.filter((candidate) => candidate.name === name).sort((a, b) => rank[a.kind] - rank[b.kind])[0];
  const fallback = () => {
    const main = snapshot.defaultBranch === null ? undefined : find(snapshot.defaultBranch);
    if (main) return { tip: main.commit, line: main.name };
    return { tip: snapshot.head.sha, line: snapshot.head.sha ? 'HEAD' : null };
  };
  if (ref === ALL_REFS) return { ref: null, tips: snapshot.tips, ...fallback() };
  const name = ref ?? snapshot.defaultBranch;
  if (name === null) {
    // No branches: HEAD alone (a repository without commits has nothing).
    return { ref: 'HEAD', tips: snapshot.head.sha ? [snapshot.head.sha] : [], ...fallback() };
  }
  const match = find(name);
  if (!match) throw new HttpError(404, 'ref_not_found', `There is no branch or tag ${name} in this repository (any more).`);
  return { ref: name, tips: [match.commit], tip: match.commit, line: name };
}

async function listCommits(git: GitRunner, repo: Repo, tips: readonly string[], signal: AbortSignal): Promise<CommitInfo[]> {
  if (tips.length === 0) return [];
  const output = await git.text('log', {
    cwd: repo.path,
    signal,
    input: `${tips.join('\n')}\n`,
    timeoutMs: LOG_TIMEOUT_MS,
    args: ['--date-order', '--date=raw', COMMITS_FORMAT, '--stdin'],
  });
  return parseCommits(output);
}

/** The files at a commit (trees only: a partial clone has them all). */
async function listFiles(git: GitRunner, repo: Repo, commit: string, signal: AbortSignal): Promise<Set<string>> {
  const output = await git.text('ls-tree', { cwd: repo.path, signal, args: ['-r', '-z', '--name-only'], revs: [commit] });
  return new Set(output.split('\0').filter((path) => path !== ''));
}

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const RAW_DATE = /^(-?\d+) ([+-])(\d\d)(\d\d)$/;

/** `git log --date=raw COMMITS_FORMAT` output. */
export function parseCommits(output: string): CommitInfo[] {
  const tokens = output.split('\0');
  const fields = tokens.length - 1;
  if (fields % FIELDS !== 0 || (tokens.at(-1) ?? '').trim() !== '') {
    throw new Error(`unexpected git log output: ${fields} fields is not a multiple of ${FIELDS}`);
  }
  const commits: CommitInfo[] = [];
  for (let i = 0; i < fields; i += FIELDS) {
    const raw = tokens[i]!;
    const sha = raw.startsWith('\n') ? raw.slice(1) : raw;
    const parents = tokens[i + 1] === '' ? [] : tokens[i + 1]!.split(' ');
    const date = RAW_DATE.exec(tokens[i + 4]!);
    if (!SHA.test(sha) || !parents.every((parent) => SHA.test(parent)) || !date) {
      throw new Error(`unexpected git log output near commit ${JSON.stringify(sha.slice(0, 64))}`);
    }
    const minutes = Number(date[3]) * 60 + Number(date[4]);
    commits.push({
      sha,
      parents,
      name: tokens[i + 2]!,
      email: tokens[i + 3]!,
      time: Number(date[1]),
      tz: date[2] === '-' ? -minutes : minutes,
      subject: tokens[i + 5]!,
    });
  }
  return commits;
}

/**
 * Counts what the commits not cached yet changed, in batches, reporting progress. Returns whether
 * line counts are known: false when the repository lacks file contents (a partial clone), in which
 * case only the names are read, for every commit.
 */
async function count(
  git: GitRunner,
  repo: Repo,
  store: ChangeStore,
  commits: readonly CommitInfo[],
  shallow: ReadonlySet<string>,
  signal: AbortSignal,
  progress: Channel<StatsEvent>,
  tuning: Partial<StatsTuning> = {},
): Promise<boolean> {
  const { firstBatch = FIRST_BATCH, batch = BATCH, parallel = PARALLEL } = tuning;
  // A shallow clone's boundary commits have no parents here: their changes would be the whole tree.
  const wanted = commits.filter((commit) => !shallow.has(commit.sha)).map((commit) => commit.sha);
  const run = async (contents: boolean, missing: string[]) => {
    if (missing.length === 0) return;
    let done = 0;
    progress.push({ type: 'progress', done, total: missing.length });
    const [first = [], ...rest] = batches(missing, firstBatch, batch);
    const read = async (shas: string[]) => {
      const changes = await readChanges(git, repo, shas, { contents, signal });
      for (const [sha, list] of changes) {
        if (contents) store.set(sha, list);
        else store.names.set(sha, list);
      }
      return shas.length;
    };
    done += await read(first);
    progress.push({ type: 'progress', done, total: missing.length });
    for await (const size of inParallel(rest.map((shas) => () => read(shas)), parallel)) {
      done += size;
      progress.push({ type: 'progress', done, total: missing.length });
    }
  };

  if (!store.lacksContents) {
    try {
      await run(true, wanted.filter((sha) => !store.has(sha)));
      return true;
    } catch (error) {
      if (!(await isMissingObjectError(git, repo.path, error, signal).catch(() => false))) throw error;
      store.lacksContents = true;
    } finally {
      await store.save();
    }
  }
  await run(false, wanted.filter((sha) => !store.names.has(sha)));
  return false;
}

interface Summary {
  snapshot: RefsSnapshot;
  scope: Scope;
  request: StatsRequest;
  /** Every commit the ref reaches, merges included, children first. */
  all: readonly CommitInfo[];
  /** Those that aren't merges. */
  counted: readonly CommitInfo[];
  inRange: readonly CommitInfo[];
  /** The counted commits from the tip down to the range's oldest. */
  read: readonly CommitInfo[];
  /** Files at the scope's tip. */
  exists: ReadonlySet<string>;
  truncated: boolean;
  contents: boolean;
  store: ChangeStore;
}

/** The payload: each counted commit's author, time and changes outside the excluded paths; hotspots; habits. */
function summarize({ snapshot, scope, request, all, counted, inRange, read, exists, truncated, contents, store }: Summary): StatsPayload {
  const filter = compileExcludes(request.exclude);
  const authors: StatsPayload['authors'] = [];
  const authorIds = new Map<string, number>();
  const authorOf = new Map<string, number>();
  const emails: Array<Map<string, number>> = [];
  const commits: StatsPayload['commits'] = { author: [], time: [], tz: [], additions: [], deletions: [], files: [] };
  const excluded = { commits: 0, additions: 0, deletions: 0 };
  let shallowCommits = 0;
  const changesOf = (sha: string): readonly FileChange[] =>
    snapshot.shallow.has(sha) ? [] : ((contents ? store.get(sha) : store.names.get(sha)) ?? []);

  for (const commit of inRange) {
    if (snapshot.shallow.has(commit.sha)) shallowCommits++;
    let additions = 0;
    let deletions = 0;
    let files = 0;
    let excludedFiles = 0;
    for (const change of changesOf(commit.sha)) {
      if (!filter.empty && filter.excludes(change.path)) {
        excludedFiles++;
        excluded.additions += change.additions ?? 0;
        excluded.deletions += change.deletions ?? 0;
      } else {
        files++;
        additions += change.additions ?? 0;
        deletions += change.deletions ?? 0;
      }
    }
    // A commit that changed excluded paths only (a lockfile update) still counts, without lines: the
    // History search a chart links to finds it too.
    if (files === 0 && excludedFiles > 0) excluded.commits++;
    // People by name, as `git shortlog` groups them: .mailmap folds a person's other names in.
    let author = authorIds.get(commit.name);
    if (author === undefined) {
      author = authors.push({ name: commit.name, email: commit.email }) - 1;
      authorIds.set(commit.name, author);
      emails.push(new Map());
    }
    authorOf.set(commit.sha, author);
    const seen = emails[author]!;
    seen.set(commit.email, (seen.get(commit.email) ?? 0) + 1);
    commits.author.push(author);
    commits.time.push(commit.time);
    commits.tz.push(commit.tz);
    commits.additions.push(additions);
    commits.deletions.push(deletions);
    commits.files.push(files);
  }
  // Each person with the email they use most (the newest of equally used ones).
  authors.forEach((author, i) => {
    let best = 0;
    for (const [email, uses] of emails[i]!) {
      if (uses > best) {
        best = uses;
        author.email = email;
      }
    }
  });

  let first: number | null = null;
  let last: number | null = null;
  for (const commit of counted) {
    if (first === null || commit.time < first) first = commit.time;
    if (last === null || commit.time > last) last = commit.time;
  }
  const hotspotCommits = function* (): Generator<HotspotCommit> {
    for (const commit of read) {
      const author = authorOf.get(commit.sha);
      yield { inRange: author !== undefined, author: author ?? -1, changes: changesOf(commit.sha) };
    }
  };
  const kinds: Record<RefKind, number> = { local: 0, remote: 1, tag: 2 };
  return {
    snapshot: snapshot.id,
    ref: scope.ref,
    defaultBranch: snapshot.defaultBranch,
    refs: snapshot.refs
      .map((ref) => ({ name: ref.name, kind: ref.kind }))
      .sort((a, b) => kinds[a.kind] - kinds[b.kind] || a.name.localeCompare(b.name)),
    since: request.since ?? null,
    until: request.until ?? null,
    history: { commits: counted.length, first, last },
    excluded: { patterns: [...request.exclude], ...excluded },
    ...(contents ? {} : { contentsMissing: true as const }),
    ...(shallowCommits > 0 ? { shallow: true as const } : {}),
    ...(truncated ? { truncated: true as const } : {}),
    authors,
    commits,
    hotspots: hotspots(hotspotCommits(), { at: scope.tip, exists, filter }),
    habits:
      scope.tip && scope.line
        ? habits(new Map(all.map((commit) => [commit.sha, commit])), scope.tip, scope.line, { since: request.since, until: request.until })
        : null,
  };
}
