import { describe, expect, it } from 'vitest';

import { buildTree, filterTree, foldersAbove, parentRow, rowsOf, type TreeFilter, type TreeNode, type TreeRow } from './tree.ts';

// The `files` fixture's paths at HEAD, as `git ls-tree -r` sorts them, plus a few for ordering.
const PATHS = [
  'README.md',
  'assets/logo.png',
  'data/big.csv',
  'docs/file10.md',
  'docs/file2.md',
  'docs/naïve café.md',
  'docs/readme-link.md',
  'legacy/helpers.js',
  'odd/"quoted".txt',
  'odd/-leading-dash.md',
  'odd/new\nline.txt',
  'odd/tab\there.txt',
  'scripts/build.sh',
  'src/Api.md',
  'src/api/login.ts',
  'src/日本語/ファイル.ts',
  'with space/file name.txt',
];

const root = buildTree(PATHS);

/** Rows as "  name" lines: two spaces per level, a slash after folders, [the match] marked. */
function lines(rows: readonly TreeRow[]): string[] {
  return rows.map(({ node, depth, match }) => {
    const name = match ? `${node.name.slice(0, match[0])}[${node.name.slice(match[0], match[1])}]${node.name.slice(match[1])}` : node.name;
    return `${'  '.repeat(depth)}${name}${node.folder ? '/' : ''}`;
  });
}

const openPaths = (...paths: string[]) => (folder: TreeNode) => paths.includes(folder.path);
const filtered = (filter: TreeFilter, toggles: Record<string, boolean> = {}) =>
  lines(rowsOf(root, (folder) => toggles[folder.path] ?? filter.opened.has(folder), filter));

describe('file tree', () => {
  it('lists folders first, then files, by name with numbers in order and case aside', () => {
    expect(lines(rowsOf(root, () => false))).toEqual([
      'assets/',
      'data/',
      'docs/',
      'legacy/',
      'odd/',
      'scripts/',
      'src/',
      'with space/',
      'README.md',
    ]);
    expect(lines(rowsOf(root, openPaths('docs', 'src', 'src/api')))).toEqual([
      'assets/',
      'data/',
      'docs/',
      '  file2.md',
      '  file10.md',
      '  naïve café.md',
      '  readme-link.md',
      'legacy/',
      'odd/',
      'scripts/',
      'src/',
      '  api/',
      '    login.ts',
      '  日本語/',
      '  Api.md',
      'with space/',
      'README.md',
    ]);
  });

  it('keeps nodes’ names and paths, odd characters included', () => {
    const odd = root.children.find((node) => node.name === 'odd')!;
    expect(odd).toMatchObject({ path: 'odd', folder: true });
    expect(odd.children.map((node) => node.path)).toEqual(['odd/-leading-dash.md', 'odd/"quoted".txt', 'odd/new\nline.txt', 'odd/tab\there.txt']);
    expect(odd.children.every((node) => !node.folder && node.children.length === 0)).toBe(true);
    const nested = root.children.find((node) => node.name === 'src')!.children.find((node) => node.name === '日本語')!;
    expect(nested).toMatchObject({ path: 'src/日本語', folder: true });
    expect(nested.children[0]).toMatchObject({ name: 'ファイル.ts', path: 'src/日本語/ファイル.ts' });
    expect(buildTree([]).children).toEqual([]);
  });

  it('names the folders above a path and finds a row’s folder', () => {
    expect(foldersAbove('src/api/login.ts')).toEqual(['src', 'src/api']);
    expect(foldersAbove('README.md')).toEqual([]);
    const rows = rowsOf(root, openPaths('src', 'src/api'));
    const login = rows.findIndex((row) => row.node.path === 'src/api/login.ts');
    expect(rows[parentRow(rows, login)]!.node.path).toBe('src/api');
    expect(rows[parentRow(rows, login - 1)]!.node.path).toBe('src');
    expect(parentRow(rows, 0)).toBe(-1);
  });

  it('filters by name, keeping the folders on the way open', () => {
    const filter = filterTree(root, 'login');
    expect([...filter.matches.keys()].map((node) => node.path)).toEqual(['src/api/login.ts']);
    expect(filtered(filter)).toEqual(['src/', '  api/', '    [login].ts']);
    // A folder above the match can still be closed.
    expect(filtered(filter, { 'src/api': false })).toEqual(['src/', '  api/']);
  });

  it('ignores case unless the text has a capital letter', () => {
    expect(filtered(filterTree(root, 'api'))).toEqual(['src/', '  [api]/', '  [Api].md']);
    expect(filtered(filterTree(root, 'Api'))).toEqual(['src/', '  [Api].md']);
    expect(filtered(filterTree(root, 'CAFÉ'))).toEqual([]);
    expect(filtered(filterTree(root, 'café'))).toEqual(['docs/', '  naïve [café].md']);
  });

  it('lists everything in a matching folder, closed until opened', () => {
    const filter = filterTree(root, 'legacy');
    expect(filtered(filter)).toEqual(['[legacy]/']);
    expect(filtered(filter, { legacy: true })).toEqual(['[legacy]/', '  helpers.js']);
  });

  it('looks for text with a slash in the paths: the match ends in the name', () => {
    expect(filtered(filterTree(root, 'api/lo'))).toEqual(['src/', '  api/', '    [lo]gin.ts']);
    // Ending with a folder's slash opens it.
    expect(filtered(filterTree(root, 'src/'))).toEqual(['[src]/', '  api/', '  日本語/', '  Api.md']);
    expect(filtered(filterTree(root, 'c/a'))).toEqual(['src/', '  [a]pi/', '  [A]pi.md']);
    expect(filtered(filterTree(root, 'nothing/here'))).toEqual([]);
  });

  it('matches names with spaces, quotes and line breaks as they are', () => {
    expect(filtered(filterTree(root, 'e n'))).toEqual(['with space/', '  fil[e n]ame.txt']);
    expect(filtered(filterTree(root, '"q'))).toEqual(['odd/', '  ["q]uoted".txt']);
    expect(filtered(filterTree(root, 'w\nl'))).toEqual(['odd/', '  ne[w\nl]ine.txt']);
  });
});
