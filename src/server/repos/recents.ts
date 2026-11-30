import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

import { RECENT_LIMIT } from '../../shared/api.ts';
import { writeFileAtomic } from '../fs/atomic.ts';

export const RECENTS_FILE = 'recents.json';

export interface RecentRepo {
  /** Real path of the work tree, or of a bare repository. */
  path: string;
  /** Unix seconds. */
  openedAt: number;
}

/**
 * Repositories opened in gittree, newest first (PLAN §8: the last 20), in recents.json next to
 * config.json. Read on every use, so another gittree server or a hand edit shows up at once;
 * this server's writes run one at a time, each on the file as it is then.
 */
export class Recents {
  readonly #file: string;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(configDir: string) {
    this.#file = join(configDir, RECENTS_FILE);
  }

  list(): Promise<RecentRepo[]> {
    return readRecents(this.#file);
  }

  /** Moves `path` to the top, opened now. */
  touch(path: string, now: number = Math.floor(Date.now() / 1000)): Promise<void> {
    return this.#update((list) => [{ path, openedAt: now }, ...list.filter((recent) => recent.path !== path)]);
  }

  remove(path: string): Promise<void> {
    return this.#update((list) => list.filter((recent) => recent.path !== path));
  }

  #update(change: (list: RecentRepo[]) => RecentRepo[]): Promise<void> {
    const run = this.#queue.then(async () => {
      const repos = change(await readRecents(this.#file)).slice(0, RECENT_LIMIT);
      await writeFileAtomic(this.#file, `${JSON.stringify({ repos }, null, 2)}\n`);
    });
    this.#queue = run.catch(() => {});
    return run;
  }
}

/** A missing or damaged file is an empty list; entries that make no sense are dropped. */
async function readRecents(file: string): Promise<RecentRepo[]> {
  let data: unknown;
  try {
    data = JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return [];
  }
  const items = typeof data === 'object' && data !== null && 'repos' in data && Array.isArray(data.repos) ? data.repos : [];
  const seen = new Set<string>();
  const list: RecentRepo[] = [];
  for (const item of items as unknown[]) {
    if (typeof item !== 'object' || item === null) continue;
    const { path, openedAt } = item as Record<string, unknown>;
    if (typeof path !== 'string' || !isAbsolute(path) || seen.has(path)) continue;
    if (typeof openedAt !== 'number' || !Number.isFinite(openedAt) || openedAt < 0) continue;
    seen.add(path);
    list.push({ path, openedAt: Math.floor(openedAt) });
  }
  return list.slice(0, RECENT_LIMIT);
}
