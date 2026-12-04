import { realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, resolve } from 'node:path';

import type { RepoListEntry, ReposResponse } from '../../shared/api.ts';
import { expandHome, isFilesystemRoot } from '../fs/paths.ts';
import type { GitRunner } from '../git/runner.ts';
import { Recents } from './recents.ts';
import { RepoError, repoIdFor, RepoMissingError, resolveRepo, type Repo } from './repo.ts';
import { scanFolder, Scanner } from './scan.ts';

export type Opened = { kind: 'repo'; repo: Repo } | { kind: 'folder'; path: string };

export interface RegistryOptions {
  /** Recently opened repositories; none in tests that don't need them. */
  recents?: Recents;
  /** The scan roots' repositories. */
  scanner?: Scanner;
  home?: string;
  /** Where problems writing recents.json are reported (default: stderr). */
  warn?: (message: string) => void;
}

/**
 * The repositories this server can show, by id (PLAN §6: ids are hashes of paths, so the client
 * can't name a folder by id): the ones opened while it runs, the recent ones and the ones found
 * under the scan roots. Any other folder is reached only by opening its path.
 */
export class RepoRegistry {
  readonly #git: GitRunner;
  readonly #byId = new Map<string, Repo>();
  readonly #recents: Recents | undefined;
  readonly #scanner: Scanner | undefined;
  readonly #warn: (message: string) => void;
  readonly home: string;

  constructor(git: GitRunner, options: RegistryOptions = {}) {
    this.#git = git;
    this.#recents = options.recents;
    this.#scanner = options.scanner;
    this.home = options.home ?? homedir();
    this.#warn = options.warn ?? ((message) => process.stderr.write(`gittree: ${message}\n`));
  }

  get scanner(): Scanner | undefined {
    return this.#scanner;
  }

  /** Makes a resolved repository reachable by its id for as long as the server runs. */
  add(repo: Repo): Repo {
    this.#byId.set(repo.id, repo);
    return repo;
  }

  /**
   * The repository with this id: opened while the server runs, recent, or found by the scan.
   * Throws RepoMissingError when its folder (or git directory) is gone: moved or deleted.
   */
  async find(id: string): Promise<Repo | undefined> {
    const known = this.#byId.get(id);
    if (known) {
      // Checked on every request: a repository that comes back (moved back, a disk mounted again) works again.
      if (!(await isFolder(known.path)) || !(await isFolder(known.gitDir))) throw new RepoMissingError(known.path);
      return known;
    }
    const recent = (await this.#recents?.list())?.find((entry) => repoIdFor(entry.path) === id)?.path;
    const path = recent ?? (await this.#scanner?.results())?.byId.get(id);
    if (path === undefined) return undefined;
    try {
      const repo = await resolveRepo(this.#git, path);
      // The folder may belong to another repository by now.
      return repo.id === id ? this.add(repo) : undefined;
    } catch (error) {
      // It was a repository when it was recorded.
      if (error instanceof RepoError) throw new RepoMissingError(path);
      throw error;
    }
  }

  /**
   * Opens a typed path (`~` allowed): the repository it is in, or the folder itself when it is in
   * none. Throws RepoError when there is no such folder.
   */
  async open(input: string): Promise<Opened> {
    const path = resolve(expandHome(input, this.home));
    try {
      const repo = this.add(await resolveRepo(this.#git, path));
      await this.opened(repo);
      return { kind: 'repo', repo };
    } catch (error) {
      if (!(error instanceof RepoError) || error.code !== 'NOT_A_REPO') throw error;
      return { kind: 'folder', path: await realpath(path) };
    }
  }

  /** Puts the repository first in the recents. A recents file that can't be written is reported, not fatal. */
  async opened(repo: Repo): Promise<void> {
    try {
      await this.#recents?.touch(repo.path);
    } catch (error) {
      this.#warn(`couldn't update the recent repositories: ${(error as Error).message}`);
    }
  }

  /** Removes a repository from the recents (the repository itself is untouched). */
  async forget(id: string): Promise<boolean> {
    const recent = (await this.#recents?.list())?.find((entry) => repoIdFor(entry.path) === id);
    if (!recent) return false;
    await this.#recents?.remove(recent.path);
    return true;
  }

  /** The switcher's lists: recent repositories, then the scan's others. */
  async list(): Promise<ReposResponse> {
    const [recents, scan] = await Promise.all([this.#recents?.list() ?? [], this.#scanner?.results()]);
    const recent = await Promise.all(
      recents.map(async ({ path, openedAt }): Promise<RepoListEntry> => ({ ...entry(path), openedAt, missing: !(await isFolder(path)) })),
    );
    const recentPaths = new Set(recents.map((r) => r.path));
    const found = [...new Set(scan?.roots.flatMap((root) => root.repos))]
      .filter((path) => !recentPaths.has(path))
      .map((path): RepoListEntry => ({ ...entry(path), openedAt: null, missing: false }))
      .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.path.localeCompare(b.path));
    return {
      home: this.home,
      recent,
      found,
      scan: {
        scannedAt: scan?.scannedAt ?? null,
        roots: scan?.roots.map(({ root, repos, problem }) => ({ path: root, found: repos.length, problem })) ?? [],
      },
    };
  }

  /**
   * What a folder that isn't a repository holds: repositories `SCAN_DEPTH` levels down, unless it
   * is the home folder or a disk's root (not searched unasked: slow, and macOS would ask about
   * Documents, Desktop and the like).
   */
  async probe(folder: string, scanRoots: readonly string[]): Promise<{ found: number | null; scanRoot: boolean }> {
    const roots = await Promise.all(scanRoots.map((root) => realpath(expandHome(root, this.home)).catch(() => null)));
    const scanRoot = roots.includes(folder);
    if (folder === this.home || isFilesystemRoot(folder)) return { found: null, scanRoot };
    return { found: (await scanFolder(folder, { home: this.home })).repos.length, scanRoot };
  }
}

function entry(path: string): { id: string; name: string; path: string } {
  const folder = basename(path);
  const name = folder.endsWith('.git') && folder.length > 4 ? folder.slice(0, -4) : folder;
  return { id: repoIdFor(path), name, path };
}

async function isFolder(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}
