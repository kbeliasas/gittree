import type { FetchEvent, RefChange, RefKind } from '../../shared/api.ts';
import { Channel } from '../channel.ts';
import { GitError } from '../git/errors.ts';
import { parseRefs, REF_PATTERNS, REFS_FORMAT, type ParsedRef } from '../git/refs.ts';
import { FETCH_TIMEOUT_MS, type GitRunner, type OutputStream } from '../git/runner.ts';
import { readFetchedAt } from '../repos/remotes.ts';
import type { Repo } from '../repos/repo.ts';

/**
 * PLAN §8 Fetch: `git fetch --all --prune --progress` with its progress streamed, then what it
 * changed (refs compared before and after, so nothing depends on git's wording of ref updates).
 */
export interface FetchRun {
  /** Progress events, then `done` or `error`. Nothing more once the signal aborted. */
  events: AsyncIterable<FetchEvent>;
  /** Settles, never rejecting, once git has exited and the outcome is known. */
  finished: Promise<void>;
}

export interface FetchOptions {
  /** Default: FETCH_TIMEOUT_MS. */
  timeoutMs?: number;
  /** Least time between two progress events. Default: 100 ms. */
  progressIntervalMs?: number;
}

export type Progress = Omit<Extract<FetchEvent, { type: 'progress' }>, 'type'>;

const PROGRESS_INTERVAL_MS = 100;

/** Starts fetching at once; aborting `signal` (the client went away, or pressed Stop) kills git. */
export function startFetch(git: GitRunner, repo: Repo, signal: AbortSignal, options: FetchOptions = {}): FetchRun {
  const { timeoutMs = FETCH_TIMEOUT_MS, progressIntervalMs = PROGRESS_INTERVAL_MS } = options;
  const channel = new Channel<FetchEvent>();
  const progress = new ProgressReporter((update) => channel.push({ type: 'progress', ...update }), progressIntervalMs);

  const work = async () => {
    const before = await readRefs(git, repo, signal);
    progress.report({ remote: null, phase: 'Connecting', percent: null });
    const tracker = new ProgressTracker();
    let failure: GitError | null = null;
    try {
      await git.fetch({
        cwd: repo.path,
        signal,
        timeoutMs,
        onLine: (line, stream) => {
          const update = tracker.feed(line, stream);
          if (update) progress.report(update);
        },
      });
    } catch (error) {
      if (!(error instanceof GitError) || error.code === 'GIT_ABORTED') throw error;
      failure = error;
    } finally {
      progress.stop();
    }
    const changes = diffRefs(before, await readRefs(git, repo, signal));
    if (failure) channel.push({ type: 'error', ...describeFailure(failure, timeoutMs), changes });
    else channel.push({ type: 'done', fetchedAt: await readFetchedAt(git, repo, signal), changes });
  };

  const finished = work()
    .catch((error: unknown) => {
      if (signal.aborted) return; // stopped: nobody is listening
      const message = error instanceof Error ? error.message : String(error);
      channel.push({ type: 'error', error: 'fetch_failed', message, changes: [] });
    })
    .finally(() => channel.close());
  return { events: channel, finished };
}

async function readRefs(git: GitRunner, repo: Repo, signal: AbortSignal): Promise<ParsedRef[]> {
  return parseRefs(await git.text('for-each-ref', { cwd: repo.path, signal, args: [REFS_FORMAT, ...REF_PATTERNS] })).refs;
}

const KIND_ORDER: Readonly<Record<RefKind, number>> = { remote: 0, local: 1, tag: 2 };

/** The refs that are new, moved or gone: remote branches first, then local branches, then tags, each by name. */
export function diffRefs(before: readonly ParsedRef[], after: readonly ParsedRef[]): RefChange[] {
  const key = (ref: ParsedRef) => `${ref.kind}\0${ref.name}`;
  const old = new Map(before.map((ref) => [key(ref), ref]));
  const changes: RefChange[] = [];
  for (const ref of after) {
    const was = old.get(key(ref));
    old.delete(key(ref));
    if (!was) changes.push({ name: ref.name, kind: ref.kind, to: ref.commit });
    else if (was.commit !== ref.commit) changes.push({ name: ref.name, kind: ref.kind, from: was.commit, to: ref.commit });
  }
  for (const ref of old.values()) changes.push({ name: ref.name, kind: ref.kind, from: ref.commit });
  return changes.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * A progress line, redrawn in place: "Receiving objects:  45% (9/20), 1.2 MiB | 2 MiB/s",
 * "remote: Counting objects: 100% (4/4), done.", "remote: Enumerating objects: 5, done.".
 */
const PHASE = /^(?:remote: )?([A-Z][a-z]+(?: [a-z]+)*): +(?:(\d{1,3})% \(|\d+(?:, done\.)?$)/;
/** With several remotes, `git fetch --all` names each on stdout before fetching it. */
const FETCHING = /^Fetching (\S.*)$/;

/** Turns git's output, line by line, into progress updates. */
export class ProgressTracker {
  #remote: string | null = null;

  feed(line: string, stream: OutputStream): Progress | null {
    const text = line.trim();
    if (stream === 'stdout') {
      const fetching = FETCHING.exec(text);
      if (!fetching) return null;
      this.#remote = fetching[1]!;
      return { remote: this.#remote, phase: 'Connecting', percent: null };
    }
    const step = PHASE.exec(text);
    if (!step) return null;
    const percent = step[2] === undefined ? null : Math.min(100, Number(step[2]));
    return { remote: this.#remote, phase: step[1]!, percent };
  }
}

/** Passes progress on at most once per interval (the latest wins), and never the same twice in a row. */
class ProgressReporter {
  readonly #push: (progress: Progress) => void;
  readonly #interval: number;
  #last: Progress | null = null;
  #lastAt = 0;
  #pending: Progress | null = null;
  #timer: NodeJS.Timeout | null = null;
  #stopped = false;

  constructor(push: (progress: Progress) => void, interval: number) {
    this.#push = push;
    this.#interval = interval;
  }

  report(progress: Progress): void {
    if (this.#stopped) return;
    this.#pending = progress;
    const wait = this.#lastAt + this.#interval - Date.now();
    if (wait <= 0) this.#flush();
    else this.#timer ??= setTimeout(() => this.#flush(), wait);
  }

  /** Drops what is still pending: the outcome follows. */
  stop(): void {
    this.#stopped = true;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    this.#pending = null;
  }

  #flush(): void {
    this.#timer = null;
    const progress = this.#pending;
    this.#pending = null;
    if (!progress || this.#stopped) return;
    const last = this.#last;
    if (last && last.remote === progress.remote && last.phase === progress.phase && last.percent === progress.percent) return;
    this.#last = progress;
    this.#lastAt = Date.now();
    this.#push(progress);
  }
}

/** Lines of git's stderr worth showing: its errors, and what SSH or the network said. */
const NOTEWORTHY =
  /^(?:fatal|error): |Permission denied|Host key verification failed|Could not resolve host|Connection (?:refused|timed out|closed)|Operation timed out|Network is unreachable/;
/** Failures that need a credential, a passphrase or a host-key confirmation: things gittree never asks for. */
const NEEDS_AUTH =
  /terminal prompts disabled|could not read (?:Username|Password)|Authentication failed|Permission denied \((?:publickey|password|keyboard-interactive)|Host key verification failed|Invalid username or password|HTTP Basic: Access denied/i;
export const AUTH_HINT =
  'gittree never asks for passwords, passphrases or host-key confirmations. Run git fetch in a terminal once ' +
  '(to save your credentials, add your key to ssh-agent or accept the host key), then fetch here again.';

/** A failed fetch as something to tell the user: git's own error lines, plus a hint where one helps. */
export function describeFailure(error: GitError, timeoutMs: number): { error: string; message: string; hint?: string } {
  if (error.code === 'GIT_TIMEOUT') {
    const limit = timeoutMs >= 1000 ? `${Math.round(timeoutMs / 1000)} seconds` : `${timeoutMs} ms`;
    return {
      error: 'fetch_timeout',
      message: `The fetch took longer than ${limit} and was stopped.`,
      hint: 'A remote may be unreachable or very slow; git fetch in a terminal shows what it is waiting for.',
    };
  }
  const lines = error.stderr
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter((line) => NOTEWORTHY.test(line))
    .map((line) => line.replace(/^(?:fatal|error): /, ''));
  const unique = [...new Set(lines)].slice(0, 8);
  const message = unique.length > 0 ? unique.join('\n') : error.message;
  return NEEDS_AUTH.test(error.stderr) ? { error: 'fetch_auth', message, hint: AUTH_HINT } : { error: 'fetch_failed', message };
}
