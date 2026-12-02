import { describe, expect, it } from 'vitest';

import type { BranchCheck, BranchChecksPayload } from '../../../shared/api.ts';
import type { GraphModel } from '../../graph/model.ts';
import { hintOf, rowChecks } from './hints.ts';
import type { BranchInfo } from './rows.ts';

const SHA = (c: string) => c.repeat(40);
const model = { payload: { snapshot: 's1' }, commits: [{ sha: SHA('a') }, { sha: SHA('b') }] } as unknown as GraphModel;
const vs = (unmerged: number) => ({ ahead: unmerged, behind: 0, unmerged, own: unmerged, fork: -1, merge: -1 });

function info(patch: Partial<BranchInfo> = {}): BranchInfo {
  return {
    key: 'topic',
    local: { name: 'topic', row: 0 },
    remote: { name: 'origin/topic', row: 1, remote: 'origin', branch: 'topic' },
    upstream: { kind: 'tracking', name: 'origin/topic', row: 1, configured: true },
    isBase: false,
    isDefault: false,
    isHead: false,
    tip: 0,
    last: 0,
    vs: vs(2),
    sync: null,
    ...patch,
  };
}

type Checked = Extract<BranchCheck, { state: 'checked' }>;
const checked = (name: string, kind: 'local' | 'remote', tip: string, result: { commits: number; equivalent: number; changes?: boolean; squashedIn?: string }): Checked => ({
  name,
  kind,
  tip,
  state: 'checked',
  changes: true,
  ...result,
});
const payload = (branches: BranchCheck[], snapshot = 's1'): { data: BranchChecksPayload; error: null } => ({
  data: { snapshot, base: 'main', against: 'main', branches },
  error: null,
});

describe('hintOf', () => {
  it('prefers "no changes", then a squash merge, then copies of every commit', () => {
    expect(hintOf(checked('x', 'local', SHA('a'), { commits: 2, equivalent: 0, changes: false }))).toEqual({ kind: 'empty' });
    expect(hintOf(checked('x', 'local', SHA('a'), { commits: 2, equivalent: 1, squashedIn: SHA('c') }))).toEqual({ kind: 'squashed', commit: SHA('c') });
    expect(hintOf(checked('x', 'local', SHA('a'), { commits: 2, equivalent: 2 }))).toEqual({ kind: 'rebased', commits: 2 });
    expect(hintOf(checked('x', 'local', SHA('a'), { commits: 2, equivalent: 1 }))).toBeNull();
    expect(hintOf(checked('x', 'local', SHA('a'), { commits: 0, equivalent: 0 }))).toBeNull();
  });
});

describe('rowChecks', () => {
  it('has nothing to say about merged rows and the base, and waits for the checks', () => {
    expect(rowChecks(info({ vs: vs(0) }), model, payload([]))).toEqual({ state: 'none' });
    expect(rowChecks(info({ isBase: true, vs: null }), model, payload([]))).toEqual({ state: 'none' });
    expect(rowChecks(info(), model, { error: null })).toEqual({ state: 'pending' });
    expect(rowChecks(info(), model, { error: new Error('offline') })).toEqual({ state: 'failed', message: 'offline' });
  });

  it('is maybe merged only when every branch of the row is', () => {
    const both = payload([
      checked('topic', 'local', SHA('a'), { commits: 2, equivalent: 2 }),
      checked('origin/topic', 'remote', SHA('b'), { commits: 3, equivalent: 3 }),
    ]);
    expect(rowChecks(info(), model, both)).toEqual({ state: 'checked', hint: { kind: 'rebased', commits: 2 }, copies: 2, commits: 2 });
    const remoteMore = payload([
      checked('topic', 'local', SHA('a'), { commits: 2, equivalent: 2 }),
      checked('origin/topic', 'remote', SHA('b'), { commits: 3, equivalent: 2 }),
    ]);
    expect(rowChecks(info(), model, remoteMore)).toMatchObject({ state: 'checked', hint: null });
  });

  it('ignores checks of a branch that pointed elsewhere, and a whole set from older refs', () => {
    const moved = payload([checked('topic', 'local', SHA('f'), { commits: 2, equivalent: 2 })]);
    expect(rowChecks(info(), model, moved)).toEqual({ state: 'none' });
    expect(rowChecks(info(), model, payload([], 'older'))).toMatchObject({ state: 'failed' });
  });

  it('passes on missing contents and failures', () => {
    expect(rowChecks(info(), model, payload([{ name: 'topic', kind: 'local', tip: SHA('a'), state: 'contents_missing' }]))).toEqual({ state: 'contents_missing' });
    expect(rowChecks(info(), model, payload([{ name: 'topic', kind: 'local', tip: SHA('a'), state: 'failed', message: 'timeout' }]))).toEqual({
      state: 'failed',
      message: 'timeout',
    });
  });
});
