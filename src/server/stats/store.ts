import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { writeFileAtomic } from '../fs/atomic.ts';
import { LruCache } from '../lru.ts';
import type { Repo } from '../repos/repo.ts';
import type { FileChange } from './numstat.ts';

/**
 * gittree's cache folder (PLAN §5): `$XDG_CACHE_HOME/gittree`, else `~/.cache/gittree`. It only
 * holds what gittree can count again, so deleting it is always safe.
 */
export function defaultCacheDir(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_CACHE_HOME && env.XDG_CACHE_HOME !== '' ? env.XDG_CACHE_HOME : join(homedir(), '.cache');
  return resolve(base, 'gittree');
}

/** Bumped whenever what a file holds, or how it is counted (diff options), changes: older files are then ignored. */
const FORMAT = 1;

/** The cache file: names once, and per commit four numbers per changed file. */
interface CacheFile {
  format: number;
  /** The repository the file was written for (ids are short hashes, so this is checked). */
  repo: string;
  paths: string[];
  /** Per commit, flattened: path, additions, deletions, old path — indexes into `paths`; -1 for binary counts and no old path. */
  commits: Record<string, number[]>;
}

/**
 * What each commit of one repository changed (PLAN §5: commits never change, so this is never stale),
 * kept in memory and in a file in gittree's cache folder, so a restart doesn't count it all again.
 */
export class ChangeStore {
  readonly #file: string | null;
  readonly #repoPath: string;
  readonly #commits = new Map<string, FileChange[]>();
  readonly #paths = new Map<string, string>();
  #loaded: Promise<void> | null = null;
  #dirty = false;
  #queue: Promise<unknown> = Promise.resolve();
  /** Changed names without counts, for a partial clone that lacks the contents. Kept in memory only. */
  readonly names = new Map<string, FileChange[]>();
  /** Counting failed for want of contents (a partial clone): only names are read from then on. */
  lacksContents = false;

  /** `file` null: memory only. */
  constructor(file: string | null, repoPath: string) {
    this.#file = file;
    this.#repoPath = repoPath;
  }

  /** Reads the cache file once; one that is missing, unreadable or of another format counts as empty. */
  load(): Promise<void> {
    this.#loaded ??= this.#read();
    return this.#loaded;
  }

  has(sha: string): boolean {
    return this.#commits.has(sha);
  }

  get(sha: string): FileChange[] | undefined {
    return this.#commits.get(sha);
  }

  set(sha: string, changes: readonly FileChange[]): void {
    this.#commits.set(
      sha,
      changes.map((change) => ({ ...change, path: this.#intern(change.path), ...(change.oldPath !== undefined ? { oldPath: this.#intern(change.oldPath) } : {}) })),
    );
    this.#dirty = true;
  }

  get size(): number {
    return this.#commits.size;
  }

  /** Writes what was added since the last save. A failure (a read-only home folder) only costs counting again later. */
  async save(): Promise<void> {
    if (!this.#file || !this.#dirty) return;
    this.#dirty = false;
    try {
      await writeFileAtomic(this.#file, this.#serialize(), { mode: 0o600 });
    } catch {
      this.#dirty = true;
    }
  }

  /** Runs `task` after the tasks queued before it: one count per repository at a time. */
  exclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(task, task);
    this.#queue = run.catch(() => {});
    return run;
  }

  #intern(path: string): string {
    const known = this.#paths.get(path);
    if (known !== undefined) return known;
    this.#paths.set(path, path);
    return path;
  }

  async #read(): Promise<void> {
    if (!this.#file) return;
    let data: unknown;
    try {
      data = JSON.parse(await readFile(this.#file, 'utf8'));
    } catch {
      return; // none yet, or unreadable: counted again
    }
    if (!isCacheFile(data) || data.format !== FORMAT || data.repo !== this.#repoPath) return;
    const paths = data.paths.map((path) => this.#intern(path));
    for (const [sha, flat] of Object.entries(data.commits)) {
      const changes = unflatten(flat, paths);
      if (changes && !this.#commits.has(sha)) this.#commits.set(sha, changes);
    }
  }

  #serialize(): string {
    const paths: string[] = [];
    const index = new Map<string, number>();
    const id = (path: string) => {
      let i = index.get(path);
      if (i === undefined) {
        i = paths.push(path) - 1;
        index.set(path, i);
      }
      return i;
    };
    const commits: Record<string, number[]> = {};
    for (const [sha, changes] of this.#commits) {
      const flat: number[] = [];
      for (const change of changes) {
        flat.push(id(change.path), change.additions ?? -1, change.deletions ?? -1, change.oldPath === undefined ? -1 : id(change.oldPath));
      }
      commits[sha] = flat;
    }
    const file: CacheFile = { format: FORMAT, repo: this.#repoPath, paths, commits };
    return JSON.stringify(file);
  }
}

/** One ChangeStore per repository, the most recently used ones kept. */
export class ChangeCache {
  readonly #dir: string | null;
  readonly #stores = new LruCache<string, ChangeStore>(8);

  /** `dir` null: nothing is written, the counts live as long as the server. */
  constructor(dir: string | null) {
    this.#dir = dir;
  }

  forRepo(repo: Repo): ChangeStore {
    let store = this.#stores.get(repo.id);
    if (!store) {
      store = new ChangeStore(this.#dir === null ? null : join(this.#dir, 'changes', `${repo.id}.json`), repo.path);
      this.#stores.set(repo.id, store);
    }
    return store;
  }
}

function isCacheFile(data: unknown): data is CacheFile {
  if (typeof data !== 'object' || data === null) return false;
  const file = data as Partial<CacheFile>;
  return (
    typeof file.format === 'number' &&
    typeof file.repo === 'string' &&
    Array.isArray(file.paths) &&
    file.paths.every((path) => typeof path === 'string') &&
    typeof file.commits === 'object' &&
    file.commits !== null
  );
}

/** A commit's entry, or null when it doesn't fit (a damaged file: that commit is counted again). */
function unflatten(flat: unknown, paths: readonly string[]): FileChange[] | null {
  if (!Array.isArray(flat) || flat.length % 4 !== 0) return null;
  const changes: FileChange[] = [];
  for (let i = 0; i < flat.length; i += 4) {
    const [path, additions, deletions, oldPath] = flat.slice(i, i + 4) as unknown[];
    const name = typeof path === 'number' ? paths[path] : undefined;
    const old = oldPath === -1 ? undefined : typeof oldPath === 'number' ? (paths[oldPath] ?? null) : null;
    if (name === undefined || old === null || !isCount(additions) || !isCount(deletions)) return null;
    changes.push({
      path: name,
      ...(old !== undefined ? { oldPath: old } : {}),
      additions: additions === -1 ? null : additions,
      deletions: deletions === -1 ? null : deletions,
    });
  }
  return changes;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= -1;
}
