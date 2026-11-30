import type { Dirent } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { SCAN_DEPTH } from '../../shared/api.ts';
import { expandHome } from '../fs/paths.ts';
import { repoIdFor } from './repo.ts';

/**
 * Folders never searched (PLAN §8): dependencies, virtualenvs and build output hold none of your
 * repositories, only a great many folders. Hidden folders (`.venv`, `.cache`) are skipped too.
 */
export const SKIPPED_FOLDERS: ReadonlySet<string> = new Set([
  'node_modules',
  'bower_components',
  'vendor',
  'venv',
  '__pycache__',
  'build',
  'dist',
  'out',
  'target',
  'Pods',
  'DerivedData',
]);

/** macOS packages that look like folders: apps, and photo or music libraries (whose privacy prompts a scan would set off). */
const PACKAGE = /\.(?:app|bundle|framework|photoslibrary|musiclibrary|tvlibrary|photolibrary)$/i;

/** A scan visits at most this many folders per root, so a root such as `~` can't keep it busy for minutes. */
export const MAX_SCANNED_FOLDERS = 20_000;

/** Folders read at the same time. */
const PARALLEL_READS = 16;

export interface FolderScan {
  /** Real paths of the repositories found, sorted. */
  repos: string[];
  /** It stopped at `maxFolders` before it was done. */
  truncated: boolean;
}

export interface ScanOptions {
  depth?: number;
  maxFolders?: number;
  /** The home folder: its Library (caches and other apps' data) is never searched. */
  home?: string;
}

/**
 * Looks for repositories under `root` (a real path), breadth first, at most `depth` folders down:
 * folders with a `.git` folder or file (work trees, linked worktrees) and bare repositories
 * (`*.git` with HEAD, objects and refs). It doesn't look inside a repository it found, follow
 * symbolic links, or stop for folders it can't read.
 */
export async function scanFolder(root: string, options: ScanOptions = {}): Promise<FolderScan> {
  const depth = options.depth ?? SCAN_DEPTH;
  const maxFolders = options.maxFolders ?? MAX_SCANNED_FOLDERS;
  const library = join(options.home ?? homedir(), 'Library');
  const repos: string[] = [];
  let visited = 0;
  let truncated = false;

  let level = [root];
  for (let d = 0; d <= depth && level.length > 0; d++) {
    const next: string[] = [];
    await forEachLimited(level, PARALLEL_READS, async (dir) => {
      if (visited >= maxFolders) {
        truncated = true;
        return;
      }
      visited++;
      let entries: Dirent[];
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return; // gone, or not readable: nothing to find there
      }
      if (isRepository(dir, entries)) {
        repos.push(dir);
        return;
      }
      if (d === depth) return;
      for (const entry of entries) {
        // A symbolic link is neither: links aren't followed, so the walk can't loop.
        if (!entry.isDirectory() || isSkipped(entry.name)) continue;
        const child = join(dir, entry.name);
        if (child !== library) next.push(child);
      }
    });
    level = next;
  }
  return { repos: repos.sort(), truncated };
}

export function isSkipped(name: string): boolean {
  return name.startsWith('.') || SKIPPED_FOLDERS.has(name) || PACKAGE.test(name);
}

function isRepository(dir: string, entries: readonly Dirent[]): boolean {
  if (entries.some((entry) => entry.name === '.git' && (entry.isDirectory() || entry.isFile()))) return true;
  if (!dir.endsWith('.git')) return false;
  const names = new Set(entries.map((entry) => entry.name));
  return names.has('HEAD') && names.has('objects') && names.has('refs');
}

async function forEachLimited<T>(items: readonly T[], limit: number, run: (item: T) => Promise<void>): Promise<void> {
  let index = 0;
  const worker = async () => {
    while (index < items.length) await run(items[index++] as T);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

// ---------------------------------------------------------------------------

export interface ScanRootResult {
  /** As written in Settings. */
  root: string;
  /** Real paths of the repositories under it. */
  repos: string[];
  problem: string | null;
}

export interface ScanResults {
  /** Unix seconds; null: never scanned. */
  scannedAt: number | null;
  roots: ScanRootResult[];
  /** Every repository found, by id. */
  byId: ReadonlyMap<string, string>;
}

/**
 * The scan roots' repositories (PLAN §8: "cached and rescannable"): scanned when first needed,
 * kept in memory, and scanned again on Rescan or when Settings change the roots.
 */
export class Scanner {
  readonly #roots: () => Promise<readonly string[]>;
  readonly #home: string;
  readonly #options: ScanOptions;
  #results: ScanResults = { scannedAt: null, roots: [], byId: new Map() };
  #stale = true;
  #running: Promise<ScanResults> | null = null;

  /** `roots` reads the configured scan roots (as written; `~` allowed). */
  constructor(roots: () => Promise<readonly string[]>, options: ScanOptions = {}) {
    this.#roots = roots;
    this.#home = options.home ?? homedir();
    this.#options = { ...options, home: this.#home };
  }

  /** The latest results; scans first if nothing was scanned since the roots last changed. */
  results(): Promise<ScanResults> {
    if (this.#running) return this.#running;
    return this.#stale ? this.rescan() : Promise.resolve(this.#results);
  }

  /** Results the next request will scan for (the roots changed). */
  invalidate(): void {
    this.#stale = true;
  }

  /** Scans now: after a scan that is still running, since the roots may have changed meanwhile. */
  rescan(): Promise<ScanResults> {
    const run = (this.#running ?? Promise.resolve()).catch(() => {}).then(() => this.#scan());
    this.#running = run;
    void run.finally(() => {
      if (this.#running === run) this.#running = null;
    }).catch(() => {});
    return run;
  }

  async #scan(): Promise<ScanResults> {
    this.#stale = false;
    const roots = await Promise.all((await this.#roots()).map((root) => this.#scanRoot(root)));
    const byId = new Map<string, string>();
    for (const { repos } of roots) for (const path of repos) byId.set(repoIdFor(path), path);
    this.#results = { scannedAt: Math.floor(Date.now() / 1000), roots, byId };
    return this.#results;
  }

  async #scanRoot(root: string): Promise<ScanRootResult> {
    let dir: string;
    try {
      dir = await realpath(expandHome(root, this.#home));
      if (!(await stat(dir)).isDirectory()) return { root, repos: [], problem: 'not a folder' };
    } catch {
      return { root, repos: [], problem: 'not found' };
    }
    const scan = await scanFolder(dir, this.#options);
    const limit = (this.#options.maxFolders ?? MAX_SCANNED_FOLDERS).toLocaleString('en-US');
    return { root, repos: scan.repos, problem: scan.truncated ? `stopped after ${limit} folders` : null };
  }
}
