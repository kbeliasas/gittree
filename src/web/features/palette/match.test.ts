import { describe, expect, it } from 'vitest';

import { fuzzyMatch, hashPrefix, startsWord, subjectMatch, substringMatch } from './match.ts';

describe('fuzzyMatch', () => {
  it('ranks a substring above scattered letters, and a word start or the whole text above the rest', () => {
    const exact = fuzzyMatch('main', 'main')!;
    const prefix = fuzzyMatch('main', 'main-old')!;
    const word = fuzzyMatch('main', 'origin/main')!;
    const inside = fuzzyMatch('main', 'domains')!;
    const scattered = fuzzyMatch('main', 'my-awesome-integration')!;
    expect(exact.score).toBeGreaterThan(prefix.score);
    expect(prefix.score).toBeGreaterThan(word.score);
    expect(word.score).toBeGreaterThan(inside.score);
    expect(inside.score).toBeGreaterThan(scattered.score);
    expect(word.positions).toEqual([7, 8, 9, 10]);
  });

  it('prefers the occurrence of a substring that starts a word', () => {
    expect(fuzzyMatch('log', 'catalog/login.ts')!.positions).toEqual([8, 9, 10]);
  });

  it('matches letters that start words: fsl finds feature/SHOP-12-login', () => {
    const match = fuzzyMatch('fsl', 'feature/SHOP-12-login');
    expect(match?.positions).toEqual([0, 8, 16]);
    expect(fuzzyMatch('fsl', 'fossil')!.score).toBeLessThan(match!.score);
  });

  it('falls back to the first letters when preferring word starts would miss', () => {
    expect(fuzzyMatch('ab', 'xa-yab')?.positions).toEqual([4, 5]);
    expect(fuzzyMatch('ac', 'abc-a')?.positions).toEqual([0, 2]);
  });

  it('drops letters strewn over a long text', () => {
    expect(fuzzyMatch('cart', 'merges ~/Documents/CLAUDE/GIT_TREE/test/fixtures/.repos/merges')).toBeNull();
    expect(fuzzyMatch('cart', 'docs/scratch/martian.txt')).toBeNull();
    // Initials of words aren't strewn: c-omponents/a-dmin/r-outes/t-able.
    expect(fuzzyMatch('cart', 'src/components/admin/routes/table.tsx')).not.toBeNull();
    expect(fuzzyMatch('smain', 'src/main.ts')).not.toBeNull();
  });

  it('matches a substring only, when asked to', () => {
    expect(substringMatch('code/sh', '~/code/shop')?.positions).toEqual([2, 3, 4, 5, 6, 7, 8]);
    expect(substringMatch('csh', '~/code/shop')).toBeNull();
  });

  it('needs every letter, in order', () => {
    expect(fuzzyMatch('mian', 'main')).toBeNull();
    expect(fuzzyMatch('x', 'main')).toBeNull();
    expect(fuzzyMatch('', 'main')).toEqual({ score: 0, positions: [] });
  });

  it('treats camelCase and separators as word starts', () => {
    expect(startsWord('readRepoInfo', 4)).toBe(true);
    expect(startsWord('readRepoInfo', 5)).toBe(false);
    expect(startsWord('src/api', 4)).toBe(true);
    expect(startsWord('README', 1)).toBe(false);
  });
});

describe('subjectMatch', () => {
  it('needs every word, in any order, and ranks word starts higher', () => {
    const start = subjectMatch(['login', 'fix'], 'Fix the login form')!;
    const inside = subjectMatch(['login', 'fix'], 'Prefix relogin flow')!;
    expect(start.positions).toEqual([0, 1, 2, 8, 9, 10, 11, 12]);
    expect(start.score).toBeGreaterThan(inside.score);
    expect(subjectMatch(['login', 'docs'], 'Fix the login form')).toBeNull();
  });
});

describe('hashPrefix', () => {
  it('takes 4 to 64 hex digits', () => {
    expect(hashPrefix('A0bF')).toBe('a0bf');
    expect(hashPrefix('a0b')).toBeNull();
    expect(hashPrefix('main')).toBeNull();
  });
});
