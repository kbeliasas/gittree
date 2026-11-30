import { describe, expect, it } from 'vitest';

import { rankPalette, type Candidate } from './rank.ts';

const run = () => {};
const candidates: Candidate[] = [
  { key: 'action:fetch', group: 'actions', title: 'Fetch', idle: true, run },
  { key: 'action:first-parent', group: 'actions', title: 'Turn on First-parent', hint: 'f', idle: true, run },
  { key: 'action:branches', group: 'actions', title: 'Branches…', text: 'Branches', hint: 'b', idle: true, run },
  { key: 'repo:c', group: 'repos', title: 'branches', run },
  { key: 'repo:a', group: 'repos', title: 'shop', idle: true, run },
  { key: 'repo:b', group: 'repos', title: 'mainframe', also: '~/work/legacy/mainframe', run },
  { key: 'ref:main', group: 'refs', title: 'main', run },
  { key: 'ref:feature/SHOP-12-login', group: 'refs', title: 'feature/SHOP-12-login', run },
  { key: 'ref:topic/a', group: 'refs', title: 'topic/a', run },
  { key: 'ref:topic/b', group: 'refs', title: 'topic/b', run },
  { key: 'commit:aaaa1111', group: 'commits', title: 'Merge main into feature', sha: 'aaaa1111', row: 0, run },
  { key: 'commit:bbbb2222', group: 'commits', title: 'Fix login on main', sha: 'bbbb2222', row: 1, run },
  { key: 'commit:cccc3333', group: 'commits', title: 'Fix login', sha: 'cccc3333', row: 2, run },
  { key: 'file:src/main.ts', group: 'files', title: 'main.ts', text: 'src/main.ts', titleOffset: 4, run },
  { key: 'file:src/api/login.ts', group: 'files', title: 'login.ts', text: 'src/api/login.ts', titleOffset: 8, run },
];

const keys = (query: string, recent: string[] = []) =>
  rankPalette(query, candidates, recent).map((section) => [section.group, section.items.map((item) => item.candidate.key)]);

describe('rankPalette', () => {
  it('lists recent picks, then the actions and recent repositories while nothing is typed', () => {
    expect(keys('', ['ref:main', 'commit:gone', 'action:fetch'])).toEqual([
      ['recent', ['ref:main', 'action:fetch']],
      ['actions', ['action:first-parent', 'action:branches']],
      ['repos', ['repo:a']],
    ]);
  });

  it('runs an action whose name is typed in full ahead of a repository with that name', () => {
    expect(keys('branches').map(([group]) => group)).toEqual(['actions', 'repos']);
    expect(rankPalette('branch', candidates, [])[0]?.items[0]?.highlight).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('puts the kind with the best match first', () => {
    const sections = keys('main');
    expect(sections[0]).toEqual(['refs', ['ref:main']]);
    expect(sections.map(([group]) => group)).toEqual(['refs', 'repos', 'files', 'commits']);
    expect(keys('fetch')[0]).toEqual(['actions', ['action:fetch']]);
    expect(keys('login.ts')[0]).toEqual(['files', ['file:src/api/login.ts']]);
  });

  it('finds commits by hash prefix, or by the words of their subject with the newer first', () => {
    expect(keys('bbbb2')).toEqual([['commits', ['commit:bbbb2222']]]);
    expect(keys('login fix').find(([group]) => group === 'commits')).toEqual(['commits', ['commit:bbbb2222', 'commit:cccc3333']]);
  });

  it('highlights the matched letters of the title, also when the whole path was matched', () => {
    const files = rankPalette('api/login', candidates, []).find((section) => section.group === 'files')!;
    expect(files.items[0]?.highlight).toEqual([0, 1, 2, 3, 4]);
  });

  it('finds a repository by a piece of its path, but not by letters strewn over it', () => {
    expect(keys('legacy')).toEqual([['repos', ['repo:b']]]);
    expect(keys('wlm')).toEqual([]);
  });

  it('lifts a recent pick above an equally good match', () => {
    expect(keys('topic')).toEqual([['refs', ['ref:topic/a', 'ref:topic/b']]]);
    expect(keys('topic', ['ref:topic/b'])).toEqual([['refs', ['ref:topic/b', 'ref:topic/a']]]);
  });
});
