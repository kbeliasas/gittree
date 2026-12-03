/**
 * The Files view's tree (the user's pick after M6): a revision's files as folders, built in the
 * browser from the flat list the finder uses, so it costs no git call of its own.
 */

/** A folder or file of a revision. */
export interface TreeNode {
  /** The last part of the path. */
  name: string;
  /** From the top; '' for the top itself. */
  path: string;
  folder: boolean;
  /** Folders first, then files, each in name order; none for a file. */
  children: readonly TreeNode[];
}

/** A line of the tree as shown: an entry of an open folder. */
export interface TreeRow {
  node: TreeNode;
  /** 0 for the top folder's entries. */
  depth: number;
  /** A folder's entries are listed below it. */
  open: boolean;
  /** Where the filter's text is in the name: [start, end). */
  match: readonly [number, number] | null;
}

/** What a filter's text leaves in the tree. */
export interface TreeFilter {
  /** The files and folders whose names have the text, and where. */
  matches: ReadonlyMap<TreeNode, readonly [number, number]>;
  /** Folders with a match inside, and folders the text ends with ("api/"): open while filtering. */
  opened: ReadonlySet<TreeNode>;
  /** What is listed: the matches, the folders on their way, and everything in a matching folder. */
  listed: ReadonlySet<TreeNode>;
}

// Folder names in reading order: "file2" before "file10", "Readme" next to "readme".
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

function compareNodes(a: TreeNode, b: TreeNode): number {
  if (a.folder !== b.folder) return a.folder ? -1 : 1;
  return collator.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
}

interface Building extends TreeNode {
  children: Building[];
}

/** The tree of `paths` (files, symlinks and submodules, as `/tree` lists them). */
export function buildTree(paths: readonly string[]): TreeNode {
  const root: Building = { name: '', path: '', folder: true, children: [] };
  const folders = new Map<string, Building>([['', root]]);
  for (const path of paths) {
    let parent = root;
    for (let slash = path.indexOf('/'); slash !== -1; slash = path.indexOf('/', slash + 1)) {
      const folderPath = path.slice(0, slash);
      let folder = folders.get(folderPath);
      if (!folder) {
        folder = { name: path.slice(parent.path === '' ? 0 : parent.path.length + 1, slash), path: folderPath, folder: true, children: [] };
        folders.set(folderPath, folder);
        parent.children.push(folder);
      }
      parent = folder;
    }
    parent.children.push({ name: path.slice(path.lastIndexOf('/') + 1), path, folder: false, children: [] });
  }
  for (const folder of folders.values()) folder.children.sort(compareNodes);
  return root;
}

/** The folders holding `path`, outermost first: "src", "src/api" for "src/api/login.ts". */
export function foldersAbove(path: string): string[] {
  const folders: string[] = [];
  for (let slash = path.indexOf('/'); slash !== -1; slash = path.indexOf('/', slash + 1)) folders.push(path.slice(0, slash));
  return folders;
}

/**
 * Narrows the tree to the files and folders whose names have `text`. Plain text; it ignores case
 * unless the text has a capital letter (as find in file does). Text with a slash is looked for in
 * the paths: "api/lo" finds src/api/login.ts, and "api/" opens the api folders.
 */
export function filterTree(root: TreeNode, text: string): TreeFilter {
  const caseSensitive = text !== text.toLowerCase();
  const needle = caseSensitive ? text : text.toLowerCase();
  const matches = new Map<TreeNode, readonly [number, number]>();
  const opened = new Set<TreeNode>();
  const listed = new Set<TreeNode>();

  /** Whether the node or something in it matches; `inMatch`: a folder above it does. */
  const visit = (node: TreeNode, inMatch: boolean): boolean => {
    const found = find(node, needle, caseSensitive);
    if (found) matches.set(node, found.range);
    let inside = false;
    for (const child of node.children) {
      if (visit(child, inMatch || found !== null)) inside = true;
    }
    if (inside || found?.toEnd) opened.add(node);
    if (found || inside || inMatch) listed.add(node);
    return found !== null || inside;
  };
  for (const node of root.children) visit(node, false);
  return { matches, opened, listed };
}

/**
 * Where the text is in the node's name: the node matches when the text's last place in its path
 * (a folder's with its slash) ends inside its name. `toEnd`: it ends with the folder's slash.
 */
function find(node: TreeNode, needle: string, caseSensitive: boolean): { range: readonly [number, number]; toEnd: boolean } | null {
  const target = node.folder ? `${node.path}/` : node.path;
  const folded = caseSensitive ? target : target.toLowerCase();
  // toLowerCase can change a string's length (İ → i̇); such paths are searched as they are.
  const haystack = folded.length === target.length ? folded : target;
  const start = haystack.lastIndexOf(needle);
  if (start === -1) return null;
  const nameStart = node.path.length - node.name.length;
  const end = start + needle.length;
  if (end <= nameStart) return null;
  return {
    range: [Math.max(start, nameStart) - nameStart, Math.min(end - nameStart, node.name.length)],
    toEnd: node.folder && end === target.length,
  };
}

/** The rows shown: the entries of every open folder, depth first; with a filter, only what it lists. */
export function rowsOf(root: TreeNode, isOpen: (folder: TreeNode) => boolean, filter: TreeFilter | null = null): TreeRow[] {
  const rows: TreeRow[] = [];
  const visit = (folder: TreeNode, depth: number) => {
    for (const node of folder.children) {
      if (filter && !filter.listed.has(node)) continue;
      const open = node.folder && isOpen(node);
      rows.push({ node, depth, open, match: filter?.matches.get(node) ?? null });
      if (open) visit(node, depth + 1);
    }
  };
  visit(root, 0);
  return rows;
}

/** The row of the folder holding row `index`; -1 for the top folder's entries. */
export function parentRow(rows: readonly TreeRow[], index: number): number {
  const depth = rows[index]?.depth ?? 0;
  for (let i = index - 1; i >= 0; i--) {
    if (rows[i]!.depth < depth) return i;
  }
  return -1;
}
