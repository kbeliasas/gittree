import type { HotspotNode, Hotspots } from '../../../shared/api.ts';

/** How File hotspots are ordered: most commits, most lines changed (added + removed), or by name. */
export type HotspotSort = 'commits' | 'lines' | 'name';

/** What a row's bar and its owners' shares measure: commits, or lines for the lines order. */
export function measureOf(node: Pick<HotspotNode, 'commits' | 'additions' | 'deletions'>, sort: HotspotSort): number {
  return sort === 'lines' ? node.additions + node.deletions : node.commits;
}

const collator = new Intl.Collator(undefined, { numeric: true });

export function sortNodes(nodes: readonly HotspotNode[], sort: HotspotSort): HotspotNode[] {
  return [...nodes].sort((a, b) =>
    sort === 'name'
      ? collator.compare(a.path, b.path)
      : measureOf(b, sort) - measureOf(a, sort) || measureOf(b, sort === 'lines' ? 'commits' : 'lines') - measureOf(a, sort === 'lines' ? 'commits' : 'lines') || collator.compare(a.path, b.path),
  );
}

/** The list: files only, in order. */
export function fileList(hotspots: Hotspots, sort: HotspotSort): HotspotNode[] {
  return sortNodes(
    hotspots.nodes.filter((node) => !node.folder),
    sort,
  );
}

/** The folder above a path; '' for the top folder's own entries. */
export function parentOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? '' : path.slice(0, slash);
}

/** Each folder's files and folders, in order. */
export function childrenOf(hotspots: Hotspots, sort: HotspotSort): Map<string, HotspotNode[]> {
  const children = new Map<string, HotspotNode[]>();
  for (const node of hotspots.nodes) {
    if (node.path === '') continue;
    const parent = parentOf(node.path);
    let list = children.get(parent);
    if (!list) children.set(parent, (list = []));
    list.push(node);
  }
  for (const [parent, list] of children) children.set(parent, sortNodes(list, sort));
  return children;
}

export interface TreeRow {
  node: HotspotNode;
  /** 0 for the top folder's entries. */
  depth: number;
  /** A folder whose entries are shown. */
  open: boolean;
}

/** The rows the folder tree shows: the top folder's entries, and the entries of every open folder under them. */
export function treeRows(children: ReadonlyMap<string, readonly HotspotNode[]>, open: ReadonlySet<string>): TreeRow[] {
  const rows: TreeRow[] = [];
  const walk = (folder: string, depth: number) => {
    for (const node of children.get(folder) ?? []) {
      const isOpen = node.folder && open.has(node.path);
      rows.push({ node, depth, open: isOpen });
      if (isOpen) walk(node.path, depth + 1);
    }
  };
  walk('', 0);
  return rows;
}

export interface Owner {
  author: number;
  /** Of the node's commits or lines, by the measure. */
  share: number;
}

/**
 * Who changed a file or folder most, by the measure (lines: by lines, unless no lines changed), and
 * how many more people did.
 */
export function ownersOf(node: HotspotNode, sort: HotspotSort, shown = 2): { owners: Owner[]; more: number } {
  const byLines = sort === 'lines' && node.additions + node.deletions > 0;
  const total = byLines ? node.additions + node.deletions : node.commits;
  const ranked = [...node.owners].sort((a, b) => (byLines ? b[2] - a[2] || b[1] - a[1] : b[1] - a[1] || b[2] - a[2]) || a[0] - b[0]);
  const owners = ranked.slice(0, shown).map(([author, commits, lines]) => ({ author, share: total > 0 ? (byLines ? lines : commits) / total : 0 }));
  return { owners, more: Math.max(0, node.people - owners.length) };
}
