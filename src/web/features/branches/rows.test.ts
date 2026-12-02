import { describe, expect, it } from 'vitest';

import type { GraphRef } from '../../../shared/api.ts';
import { divergenceRequest, groupBranches, splitRemote, tipsOf, type BranchRow } from './rows.ts';

const ref = (name: string, kind: GraphRef['kind'], commit: number, extra: Partial<GraphRef> = {}): GraphRef => ({ name, kind, commit, ...extra });

const REFS: GraphRef[] = [
  ref('main', 'local', 10, { upstream: 'origin/main' }),
  ref('origin/main', 'remote', 11),
  ref('main-copy', 'local', 11, { upstream: 'origin/main' }),
  ref('feature/a', 'local', 12, { upstream: 'origin/feature/a' }),
  ref('origin/feature/a', 'remote', 12),
  ref('feature/b', 'local', 13),
  ref('origin/feature/b', 'remote', 14),
  ref('fix/gone', 'local', 15, { upstream: 'origin/fix/gone', upstreamGone: true }),
  ref('solo', 'local', 16),
  ref('tracks-main', 'local', 16, { upstream: 'main' }),
  ref('elsewhere', 'local', 16, { upstream: 'origin/not-loaded' }),
  ref('origin/remote-only', 'remote', 17),
  ref('up/stream/topic', 'remote', 18),
  ref('origin/hotfix', 'remote', 19),
  ref('origin/hotfix', 'local', 19),
  ref('hotfix', 'local', 19),
  ref('v1.0', 'tag', 10),
];

describe('groupBranches', () => {
  const rows = groupBranches(REFS, { offset: 10, remotes: ['origin', 'up', 'up/stream'], base: 'main', defaultBranch: 'main', headBranch: 'feature/a' });
  const row = (key: string) => rows.find((r) => r.key === key)!;

  it('makes one row per branch: a local branch with the remote branch it tracks, even when they differ', () => {
    expect(rows.map((r) => r.key)).toEqual([
      'main',
      'main-copy',
      'feature/a',
      'feature/b',
      'fix/gone',
      'solo',
      'tracks-main',
      'elsewhere',
      'origin/hotfix',
      'hotfix',
      'origin/remote-only',
      'up/stream/topic',
    ]);
    expect(row('main')).toEqual<BranchRow>({
      key: 'main',
      local: { name: 'main', row: 0 },
      remote: { name: 'origin/main', row: 1, remote: 'origin', branch: 'main' },
      upstream: { kind: 'tracking', name: 'origin/main', row: 1, configured: true },
      isBase: true,
      isDefault: true,
      isHead: false,
    });
    expect(row('feature/a')).toMatchObject({ remote: { name: 'origin/feature/a' }, isHead: true, isBase: false });
  });

  it('gives a remote branch to the local branch of the same name; others that track it only compare with it', () => {
    expect(row('main-copy')).toMatchObject({ remote: null, upstream: { kind: 'tracking', name: 'origin/main', configured: true } });
  });

  it('pairs a branch that tracks nothing with origin/<same name>', () => {
    expect(row('feature/b')).toMatchObject({
      remote: { name: 'origin/feature/b', row: 4 },
      upstream: { kind: 'tracking', name: 'origin/feature/b', configured: false },
    });
  });

  it('says when the upstream is gone, missing, a local branch, or not there at all', () => {
    expect(row('fix/gone')).toMatchObject({ remote: null, upstream: { kind: 'gone', name: 'origin/fix/gone' } });
    expect(row('solo').upstream).toEqual({ kind: 'none' });
    expect(row('tracks-main')).toMatchObject({ remote: null, upstream: { kind: 'tracking', name: 'main', row: 0, configured: true } });
    expect(row('elsewhere').upstream).toEqual({ kind: 'unknown', name: 'origin/not-loaded' });
  });

  it('lists remote branches nobody tracks on their own, by the configured remotes', () => {
    expect(row('origin/remote-only')).toMatchObject({ local: null, remote: { remote: 'origin', branch: 'remote-only' }, upstream: { kind: 'remote' } });
    expect(row('up/stream/topic').remote).toMatchObject({ remote: 'up/stream', branch: 'topic' });
    // A local branch called "origin/hotfix" doesn't stand in for the remote branch origin/hotfix.
    expect(row('origin/hotfix')).toMatchObject({ local: { name: 'origin/hotfix' }, remote: null, upstream: { kind: 'none' } });
    expect(row('hotfix')).toMatchObject({ local: { name: 'hotfix' }, remote: { name: 'origin/hotfix' } });
    const clash = groupBranches([ref('origin/x', 'local', 0), ref('origin/x', 'remote', 1)], { offset: 0, remotes: ['origin'], base: null, defaultBranch: null, headBranch: null });
    expect(clash.map((r) => r.key)).toEqual(['origin/x', 'remotes/origin/x']);
  });

  it('finds the base branch as a remote branch too', () => {
    const remoteBase = groupBranches([ref('origin/main', 'remote', 0), ref('topic', 'local', 1)], {
      offset: 0,
      remotes: ['origin'],
      base: 'origin/main',
      defaultBranch: 'origin/main',
      headBranch: null,
    });
    expect(remoteBase.map((r) => [r.key, r.isBase])).toEqual([
      ['topic', false],
      ['origin/main', true],
    ]);
  });
});

describe('the base branch', () => {
  const options = { offset: 10, remotes: ['origin'], defaultBranch: 'main', headBranch: null };
  const flags = (rows: ReturnType<typeof groupBranches>) => rows.filter((r) => r.isBase || r.isDefault).map((r) => [r.key, r.isBase, r.isDefault]);

  it('can be another branch than the default one, by its row key or a branch shown in a row', () => {
    expect(flags(groupBranches(REFS, { ...options, base: 'feature/b' }))).toEqual([
      ['main', false, true],
      ['feature/b', true, false],
    ]);
    expect(flags(groupBranches(REFS, { ...options, base: 'origin/feature/b' }))).toEqual([
      ['main', false, true],
      ['feature/b', true, false],
    ]);
  });

  it('falls back to the default branch when the picked one is gone', () => {
    expect(flags(groupBranches(REFS, { ...options, base: 'no/such' }))).toEqual([['main', true, true]]);
  });
});

describe('splitRemote', () => {
  it('takes the longest configured remote that matches, else the first folder', () => {
    expect(splitRemote('origin/feature/x', ['origin'])).toEqual({ remote: 'origin', branch: 'feature/x' });
    expect(splitRemote('up/stream/topic', ['up', 'up/stream'])).toEqual({ remote: 'up/stream', branch: 'topic' });
    expect(splitRemote('removed/topic', ['origin'])).toEqual({ remote: 'removed', branch: 'topic' });
  });
});

describe('divergenceRequest', () => {
  it('compares every row with the base and its twin, and local branches with their upstream', () => {
    const rows = groupBranches(REFS.slice(0, 7), { offset: 10, remotes: ['origin'], base: 'main', defaultBranch: 'main', headBranch: null });
    expect(rows.map(tipsOf)).toEqual([[0, 1], [1], [2, 2], [3, 4]]);
    expect(divergenceRequest(rows)).toEqual({
      base: 0,
      baseTwin: 1,
      branches: [[0, 1], [1], [2, 2], [3, 4]],
      pairs: [
        [0, 1],
        [1, 1],
        [2, 2],
        [3, 4],
      ],
    });
  });

  it('has nothing to count without a base branch', () => {
    expect(divergenceRequest(groupBranches(REFS, { offset: 10, remotes: ['origin'], base: null, defaultBranch: null, headBranch: null }))).toBeNull();
  });
});
