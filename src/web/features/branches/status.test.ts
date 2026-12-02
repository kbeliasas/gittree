import { describe, expect, it } from 'vitest';

import type { GraphModel } from '../../graph/model.ts';
import { cleanupOf, commandsFor, deletionOf, names, shellQuote } from './cleanup.ts';
import type { BranchInfo } from './rows.ts';
import { flagsOf, validateBranchesSearch } from './search.ts';
import type { RowChecks } from './hints.ts';
import { ageOf, matchesFilter, sortRows, statusOf, type Sortable } from './status.ts';

const NONE: RowChecks = { state: 'none' };

const DAY = 86_400;
const NOW = 1_000 * DAY;
const STALENESS = { agingAfterDays: 30, staleAfterDays: 90 };
/** Commit rows 0..n with commit times `days` ago. */
const modelOf = (...days: number[]) => ({ commits: days.map((d, i) => ({ sha: String(i), commitTime: NOW - d * DAY })) }) as unknown as GraphModel;

const vs = (ahead: number, unmerged = ahead, merge = -1) => ({ ahead, behind: 1, unmerged, own: ahead, fork: -1, merge });

function info(key: string, patch: Partial<BranchInfo> = {}): BranchInfo {
  return {
    key,
    local: { name: key, row: 0 },
    remote: null,
    upstream: { kind: 'none' },
    isBase: false,
    isDefault: false,
    isHead: false,
    tip: 0,
    last: 0,
    vs: vs(0),
    sync: null,
    ...patch,
  };
}

describe('ageOf', () => {
  it('is active below the aging threshold, aging up to the stale one, stale beyond', () => {
    const age = (days: number) => ageOf(NOW - days * DAY, NOW, STALENESS);
    expect([age(0), age(29.9), age(30), age(90), age(90.1), age(400)]).toEqual(['active', 'active', 'aging', 'aging', 'stale', 'stale']);
  });
});

describe('statusOf', () => {
  const model = modelOf(5, 200);
  it('takes the age from the last commit, merged from every tip, gone from the upstream', () => {
    expect(statusOf(info('a', { last: 1, vs: vs(0) }), model, NOW, STALENESS, NONE)).toEqual({ age: 'stale', merged: true, maybe: false, gone: false });
    expect(statusOf(info('b', { vs: vs(0, 2) }), model, NOW, STALENESS, NONE)).toMatchObject({ age: 'active', merged: false });
    expect(statusOf(info('c', { vs: null, upstream: { kind: 'gone', name: 'origin/c' } }), model, NOW, STALENESS, NONE)).toMatchObject({
      merged: false,
      gone: true,
    });
  });
});

describe('filters and order', () => {
  const model = modelOf(1, 40, 100, 300);
  const entry = (row: BranchInfo): Sortable & { key: string } => ({
    key: row.key,
    info: row,
    status: statusOf(row, model, NOW, STALENESS, NONE),
    author: row.key === 'b' ? 'Bob Jones' : 'Alice',
  });
  const rows = [
    entry(info('main', { isBase: true, vs: null, remote: { name: 'origin/main', row: 0, remote: 'origin', branch: 'main' } })),
    entry(info('a', { last: 1, vs: vs(3) })),
    entry(info('b', { last: 2, vs: vs(0, 0, 0) })),
    entry(info('origin/c', { local: null, remote: { name: 'origin/c', row: 3, remote: 'origin', branch: 'c' }, upstream: { kind: 'remote' }, tip: 3, last: 3, vs: vs(1) })),
    entry(info('d', { last: 3, vs: vs(2), upstream: { kind: 'gone', name: 'origin/d' } })),
  ];

  it('filters by local or remote, status (any of them) and text in names or the author', () => {
    const keys = (show: 'all' | 'local' | 'remote', flags: string, text = '') =>
      rows.filter((r) => matchesFilter(r.info, r.status, { show, flags: flagsOf(flags), text }, r.author)).map((r) => r.key);
    expect(keys('local', '')).toEqual(['main', 'a', 'b', 'd']);
    expect(keys('remote', '')).toEqual(['main', 'origin/c']);
    expect(keys('all', 'stale')).toEqual(['b', 'origin/c', 'd']);
    expect(keys('all', 'merged gone')).toEqual(['b', 'd']);
    expect(keys('all', '', 'BOB')).toEqual(['b']);
    expect(keys('all', '', 'origin/')).toEqual(['main', 'origin/c']);
  });

  it('keeps the base branch first and sorts the rest, reversed on request', () => {
    const order = (key: Parameters<typeof sortRows>[1], reverse = false) => sortRows(rows, key, reverse, model).map((r) => r.key);
    expect(order('last')).toEqual(['main', 'a', 'b', 'd', 'origin/c']);
    expect(order('last', true)).toEqual(['main', 'origin/c', 'd', 'b', 'a']);
    expect(order('name')).toEqual(['main', 'a', 'b', 'd', 'origin/c']);
    expect(order('ahead')).toEqual(['main', 'a', 'd', 'origin/c', 'b']);
    expect(order('status')).toEqual(['main', 'b', 'd', 'origin/c', 'a']);
    expect(order('upstream')).toEqual(['main', 'd', 'a', 'b', 'origin/c']);
  });
});

describe('cleanupOf', () => {
  const remote = { name: 'origin/topic', row: 1, remote: 'origin', branch: 'topic' };

  it('deletes a merged branch with -d, and the remote branch shown with it', () => {
    expect(cleanupOf(info('topic', { remote, vs: vs(0) }))).toEqual({
      commands: ['git branch -d topic', 'git push origin --delete topic'],
      drops: 0,
      notes: [],
    });
  });

  it('needs -D for commits the base branch lacks, and counts what the remote branch drops too', () => {
    expect(cleanupOf(info('topic', { remote, vs: vs(2, 3) }))).toMatchObject({ commands: ['git branch -D topic', 'git push origin --delete topic'], drops: 3 });
    expect(cleanupOf(info('topic', { remote, vs: vs(0, 1) }))).toMatchObject({ commands: ['git branch -d topic', 'git push origin --delete topic'], drops: 1 });
  });

  it("doesn't delete the checked-out branch, nor anything of the base branch", () => {
    expect(cleanupOf(info('topic', { remote, isHead: true }))).toEqual({
      commands: ['git push origin --delete topic'],
      drops: 0,
      notes: [expect.stringContaining('checked out')],
    });
    expect(cleanupOf(info('main', { isBase: true }))).toBeNull();
    expect(cleanupOf(info('topic', { vs: null }))).toBeNull();
  });

  it('deletes a remote branch on its own, on its remote', () => {
    expect(cleanupOf(info('up/x', { local: null, remote: { name: 'up/x', row: 0, remote: 'up', branch: 'x' }, vs: vs(1) }))).toMatchObject({
      commands: ['git push up --delete x'],
      drops: 1,
    });
  });
});

describe('commandsFor', () => {
  it('deletes several rows with one command per kind of delete and per remote', () => {
    const remote = (name: string, at = 'origin') => ({ name: `${at}/${name}`, row: 1, remote: at, branch: name });
    const deletions = [
      info('a', { remote: remote('a'), vs: vs(0) }),
      info('b', { vs: vs(2) }),
      info('c', { remote: remote('c', 'fork'), vs: vs(0) }),
      info('origin/d', { local: null, remote: remote('d'), vs: vs(1) }),
      info('e', { remote: remote('e'), isHead: true }),
      info('main', { isDefault: true }),
    ].map(deletionOf);
    expect(deletions.at(-1)).toBeNull();
    expect(commandsFor(deletions.filter((d) => d !== null))).toEqual([
      'git branch -d a c',
      'git branch -D b',
      'git push origin --delete a d e',
      'git push fork --delete c',
    ]);
  });
});

describe('shell quoting', () => {
  it('leaves plain names alone and quotes everything else', () => {
    expect(shellQuote('feature/SHOP-12_login.v2+x@y')).toBe('feature/SHOP-12_login.v2+x@y');
    expect(shellQuote('a;rm$IFS-rf')).toBe("'a;rm$IFS-rf'");
    expect(shellQuote("it's")).toBe("'it'\\''s'");
    expect(shellQuote('=cmd')).toBe("'=cmd'");
    expect(shellQuote('ünïcode')).toBe("'ünïcode'");
  });

  it('ends options before a name that starts with a dash', () => {
    expect(names(['a', '-x'])).toBe('-- a -x');
    expect(names(['a', 'b'])).toBe('a b');
  });
});

describe('validateBranchesSearch', () => {
  it('keeps known values and drops defaults and junk', () => {
    expect(validateBranchesSearch({ sel: 'main', show: 'remote', status: 'gone stale nope gone', q: ' x ', sort: 'ahead', rev: '1' })).toEqual({
      sel: 'main',
      show: 'remote',
      status: 'stale gone',
      q: ' x ',
      sort: 'ahead',
      rev: true,
    });
    expect(validateBranchesSearch({ show: 'all', status: 'nope', q: '  ', sort: 'last', rev: 'yes', sel: '' })).toEqual({});
  });
});
