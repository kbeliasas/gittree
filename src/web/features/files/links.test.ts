import { describe, expect, it } from 'vitest';

import type { FileHistoryCommit, WebLink } from '../../../shared/api.ts';
import { historyQueryFor, isInside, namesOf, webUrlFor } from './links.ts';

const SHA = 'a'.repeat(40);

const github: WebLink = {
  host: 'GitHub',
  commitUrl: 'https://github.com/o/r/commit/{sha}',
  branchUrl: 'https://github.com/o/r/tree/{branch}',
  fileUrl: 'https://github.com/o/r/blob/{sha}/{path}',
  folderUrl: 'https://github.com/o/r/tree/{sha}/{path}',
  lineAnchor: '?plain=1#L{start}',
  rangeAnchor: '?plain=1#L{start}-L{end}',
  remote: 'origin',
};

const commit = (path: string, oldPath?: string): FileHistoryCommit => ({
  sha: SHA,
  parents: [],
  author: { name: 'Alice', email: 'alice@example.com' },
  authorTime: 0,
  subject: '',
  path,
  status: oldPath ? 'renamed' : 'modified',
  ...(oldPath ? { oldPath } : {}),
  additions: 0,
  deletions: 0,
});

describe('webUrlFor', () => {
  it('encodes each part of the path, or the whole path for query templates', () => {
    expect(webUrlFor(github, SHA, 'docs/naïve café.md', false)).toBe(`https://github.com/o/r/blob/${SHA}/docs/na%C3%AFve%20caf%C3%A9.md`);
    expect(webUrlFor(github, SHA, 'src/a#b?.ts', false)).toBe(`https://github.com/o/r/blob/${SHA}/src/a%23b%3F.ts`);
    expect(webUrlFor(github, SHA, 'src/api', true)).toBe(`https://github.com/o/r/tree/${SHA}/src/api`);
    const azure = { ...github, fileUrl: 'https://dev.azure.com/o/p/_git/r?path=%2F{path:query}&version=GC{sha}' };
    expect(webUrlFor(azure, SHA, 'src/a b.ts', false)).toBe(`https://dev.azure.com/o/p/_git/r?path=%2Fsrc%2Fa%20b.ts&version=GC${SHA}`);
  });

  it('points at picked lines, for files only', () => {
    expect(webUrlFor(github, SHA, 'src/a.ts', false, { start: 3, end: 9 })).toBe(`https://github.com/o/r/blob/${SHA}/src/a.ts?plain=1#L3-L9`);
    expect(webUrlFor(github, SHA, 'src/a.ts', false, { start: 3, end: 3 })).toBe(`https://github.com/o/r/blob/${SHA}/src/a.ts?plain=1#L3`);
    expect(webUrlFor(github, SHA, 'src', true, { start: 3, end: 9 })).toBe(`https://github.com/o/r/tree/${SHA}/src`);
  });
});

describe('namesOf and historyQueryFor', () => {
  it('lists every name the file had, newest first, as path: terms', () => {
    const history = { path: 'src/api/login.ts', commits: [commit('src/api/login.ts'), commit('src/api/login.ts', 'src/auth.ts'), commit('src/auth.ts')] };
    expect(namesOf(history)).toEqual(['src/api/login.ts', 'src/auth.ts']);
    expect(historyQueryFor(history)).toBe('path:src/api/login.ts path:src/auth.ts');
  });

  it('quotes names with spaces, escapes glob characters, and falls back to the path itself', () => {
    expect(historyQueryFor({ path: 'with space/a[1].txt', commits: [] })).toBe('path:"with space/a\\\\[1\\\\].txt"');
  });
});

describe('isInside', () => {
  it('matches the folder and what is in it, not names that only start the same', () => {
    expect(isInside('src', 'src')).toBe(true);
    expect(isInside('src/a.ts', 'src')).toBe(true);
    expect(isInside('srcs/a.ts', 'src')).toBe(false);
  });
});
