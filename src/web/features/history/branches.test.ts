import { describe, expect, it } from 'vitest';

import type { GraphRef } from '../../../shared/api.ts';
import { validateHistorySearch } from '../../lib/search.ts';
import { adjust, headBranch, isPicked, picksFrom, picksLabel, picksSearch, startsFor, type BranchPicks } from './branches.ts';

const REFS: GraphRef[] = [
  { name: 'main', kind: 'local', commit: 10, upstream: 'origin/main' },
  { name: 'feature/x', kind: 'local', commit: 11 },
  { name: 'origin/main', kind: 'remote', commit: 12 },
  { name: 'origin/feature/x', kind: 'remote', commit: 13 },
  { name: 'origin/hotfix', kind: 'remote', commit: 14 },
  { name: 'fork/experiment', kind: 'remote', commit: 15 },
  { name: 'v1.0', kind: 'tag', commit: 16 },
];
const BRANCHES = REFS.filter((ref) => ref.kind !== 'tag');
const HEAD = headBranch(REFS, 'main');
const picked = (picks: BranchPicks) => REFS.filter((ref) => isPicked(picks, ref, HEAD)).map((ref) => ref.name);
const preset = (value: BranchPicks['preset'], tags = true): BranchPicks => ({ preset: value, names: new Set(), tags });

describe('branch picks', () => {
  it('read and write the URL', () => {
    expect(picksFrom(validateHistorySearch({}))).toEqual(preset('all'));
    expect(picksFrom(validateHistorySearch({ refs: 'origin', tags: 'hide' }))).toEqual(preset('origin', false));
    const custom = picksFrom(validateHistorySearch({ show: ' main  origin/hotfix ', refs: 'local' }));
    expect(custom).toEqual({ preset: 'custom', names: new Set(['main', 'origin/hotfix']), tags: true });
    expect(picksSearch(custom)).toEqual({ refs: undefined, show: 'main origin/hotfix', tags: undefined });
    expect(picksSearch(preset('head', false))).toEqual({ refs: 'head', show: undefined, tags: 'hide' });
    expect(validateHistorySearch({ refs: 'everything', show: '   ', fp: '1', topology: '1' })).toEqual({ fp: true, topology: true });
  });

  it('pick branches by preset or by name; tags follow the switch', () => {
    expect(picked(preset('all'))).toEqual(REFS.map((ref) => ref.name));
    expect(picked(preset('local'))).toEqual(['main', 'feature/x', 'v1.0']);
    expect(picked(preset('origin', false))).toEqual(['main', 'feature/x', 'origin/main', 'origin/feature/x', 'origin/hotfix']);
    expect(picked(preset('head'))).toEqual(['main', 'origin/main', 'v1.0']);
    expect(picked({ preset: 'custom', names: new Set(['feature/x', 'fork/experiment']), tags: false })).toEqual(['feature/x', 'fork/experiment']);
  });

  it('start from picked branches and HEAD; tags reach commits only when everything is shown', () => {
    const head = { ...HEAD, row: 3 };
    expect(startsFor(preset('all'), REFS, head, 0)).toEqual([10, 11, 12, 13, 14, 15, 16, 3]);
    expect(startsFor(preset('all', false), REFS, head, 0)).toEqual([10, 11, 12, 13, 14, 15, 3]);
    expect(startsFor(preset('local'), REFS, head, 0)).toEqual([10, 11, 3]);
    expect(startsFor({ preset: 'custom', names: new Set(['feature/x']), tags: true }, REFS, head, 10)).toEqual([1]);
  });

  it('find the current branch’s upstream, or origin’s branch of the same name', () => {
    expect(headBranch(REFS, 'main')).toEqual({ branch: 'main', upstream: 'origin/main' });
    expect(headBranch(REFS, 'feature/x')).toEqual({ branch: 'feature/x', upstream: 'origin/feature/x' });
    expect(headBranch(REFS, null)).toEqual({ branch: null, upstream: null });
  });

  it('describe themselves', () => {
    expect(picksLabel(preset('all'), BRANCHES, HEAD)).toBe('All');
    expect(picksLabel(preset('head', false), BRANCHES, HEAD)).toBe('Current (main) · no tags');
    expect(picksLabel({ preset: 'custom', names: new Set(['feature/x']), tags: true }, BRANCHES, HEAD)).toBe('feature/x');
    expect(picksLabel({ preset: 'custom', names: new Set(['main', 'feature/x']), tags: true }, BRANCHES, HEAD)).toBe('2 of 6 branches');
  });

  it('turn a preset into a custom pick when a branch is added or removed', () => {
    expect(adjust(preset('local'), BRANCHES, HEAD, { add: ['origin/hotfix'] })).toEqual({
      preset: 'custom',
      names: new Set(['main', 'feature/x', 'origin/hotfix']),
      tags: true,
    });
    expect([...adjust(preset('all', false), BRANCHES, HEAD, { remove: ['fork/experiment'] }).names]).toHaveLength(5);
  });
});
