import { HOTSPOT_LIMIT, HOTSPOT_OWNERS, type HotspotNode, type Hotspots } from '../../shared/api.ts';
import type { PathFilter } from './exclude.ts';
import type { FileChange } from './numstat.ts';

/** A commit as File hotspots read it. */
export interface HotspotCommit {
  /** Counted in the range; commits newer than the range only tell where renames took files. */
  inRange: boolean;
  /** Index into the payload's authors (in-range commits). */
  author: number;
  changes: readonly FileChange[];
}

interface Tally {
  commits: number;
  additions: number;
  deletions: number;
  /** Per author: [commits, lines]. */
  owners: Map<number, [number, number]>;
}

/**
 * PLAN §8 File hotspots: commits and lines changed per file and per folder, with who changed each.
 * `commits` come newest first (children before their parents), from the tip down to the range's
 * oldest counted commit: a rename seen on the way tells that the old name's older changes belong to
 * the new one, so every change counts under the file's name at the tip (`at`). Files that aren't
 * there (`exists`) any more, and excluded paths, are left out; a folder counts a commit once,
 * however many of its files the commit changed.
 */
export function hotspots(commits: Iterable<HotspotCommit>, options: { at: string | null; exists: ReadonlySet<string>; filter: PathFilter }): Hotspots {
  const { at, exists, filter } = options;
  /** An older name → the name at the tip. */
  const renamed = new Map<string, string>();
  /** A file's names before renames. */
  const names = new Map<string, Set<string>>();
  const tallies = new Map<string, Tally>();
  const deletedFiles = new Set<string>();
  const deleted = { commits: 0, additions: 0, deletions: 0 };

  const tally = (path: string): Tally => {
    let entry = tallies.get(path);
    if (!entry) {
      entry = { commits: 0, additions: 0, deletions: 0, owners: new Map() };
      tallies.set(path, entry);
    }
    return entry;
  };
  const add = (entry: Tally, author: number, additions: number, deletions: number) => {
    entry.commits++;
    entry.additions += additions;
    entry.deletions += deletions;
    const owner = entry.owners.get(author);
    if (owner) {
      owner[0]++;
      owner[1] += additions + deletions;
    } else {
      entry.owners.set(author, [1, additions + deletions]);
    }
  };
  const alsoNamed = (path: string, name: string) => {
    if (name === path) return;
    let set = names.get(path);
    if (!set) names.set(path, (set = new Set()));
    set.add(name);
  };

  for (const commit of commits) {
    // The folders this commit changed something in, with its lines there.
    const folders = new Map<string, [number, number]>();
    let changedDeleted = false;
    for (const change of commit.changes) {
      const path = renamed.get(change.path) ?? change.path;
      alsoNamed(path, change.path);
      if (change.oldPath !== undefined && change.oldPath !== change.path) {
        renamed.set(change.oldPath, path);
        alsoNamed(path, change.oldPath);
      }
      if (!commit.inRange || filter.excludes(path)) continue;
      const additions = change.additions ?? 0;
      const deletions = change.deletions ?? 0;
      if (!exists.has(path)) {
        deletedFiles.add(path);
        deleted.additions += additions;
        deleted.deletions += deletions;
        changedDeleted = true;
        continue;
      }
      add(tally(path), commit.author, additions, deletions);
      for (let folder = path; folder !== ''; ) {
        const slash = folder.lastIndexOf('/');
        folder = slash === -1 ? '' : folder.slice(0, slash);
        const sums = folders.get(folder);
        if (sums) {
          sums[0] += additions;
          sums[1] += deletions;
        } else {
          folders.set(folder, [additions, deletions]);
        }
      }
    }
    if (changedDeleted) deleted.commits++;
    for (const [folder, [additions, deletions]] of folders) add(tally(folder), commit.author, additions, deletions);
  }

  const isFolder = new Set<string>();
  for (const path of tallies.keys()) {
    for (let folder = path; folder !== ''; ) {
      const slash = folder.lastIndexOf('/');
      folder = slash === -1 ? '' : folder.slice(0, slash);
      isFolder.add(folder);
    }
  }
  // A path is a folder when something is inside it; files compete for the list, folders are all kept.
  const files = [...tallies].filter(([path]) => !isFolder.has(path));
  files.sort(([, a], [, b]) => b.commits - a.commits || b.additions + b.deletions - (a.additions + a.deletions));
  const listed = new Set(files.slice(0, HOTSPOT_LIMIT).map(([path]) => path));
  const nodes: HotspotNode[] = [];
  for (const [path, entry] of tallies) {
    const folder = isFolder.has(path);
    if (!folder && !listed.has(path)) continue;
    const other = folder ? undefined : names.get(path);
    nodes.push({
      path,
      folder,
      commits: entry.commits,
      additions: entry.additions,
      deletions: entry.deletions,
      owners: topOwners(entry.owners),
      people: entry.owners.size,
      ...(other && other.size > 0 ? { names: [...other].sort() } : {}),
    });
  }
  nodes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return {
    at,
    nodes,
    deleted: { files: deletedFiles.size, ...deleted },
    ...(files.length > HOTSPOT_LIMIT ? { truncated: true as const } : {}),
  };
}

/** The top few by commits and the top few by lines, most commits first. */
function topOwners(owners: ReadonlyMap<number, [number, number]>): Array<[number, number, number]> {
  const all = [...owners].map(([author, [commits, lines]]): [number, number, number] => [author, commits, lines]);
  const byCommits = [...all].sort((a, b) => b[1] - a[1] || b[2] - a[2] || a[0] - b[0]).slice(0, HOTSPOT_OWNERS);
  const byLines = [...all].sort((a, b) => b[2] - a[2] || b[1] - a[1] || a[0] - b[0]).slice(0, HOTSPOT_OWNERS);
  const kept = new Set([...byCommits, ...byLines]);
  return [...kept].sort((a, b) => b[1] - a[1] || b[2] - a[2] || a[0] - b[0]);
}
