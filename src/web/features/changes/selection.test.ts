import { describe, expect, it } from 'vitest';

import type { ChangesPayload, ConflictKind, WorkingFile } from '../../../shared/api.ts';
import { cleanChangesSearch, validateChangesSearch } from './search.ts';
import { emptyMessage, historyPath, listed, pick, upstreamText } from './selection.ts';

const file = (path: string, extra: Partial<WorkingFile> = {}): WorkingFile => ({
  path,
  status: 'modified',
  additions: 1,
  deletions: 0,
  oldMode: '100644',
  newMode: '100644',
  ...extra,
});
const added = (path: string) => file(path, { status: 'added', oldMode: '000000' });
const conflict = (path: string, kind: ConflictKind) => file(path, { status: 'unmerged', conflict: kind, additions: null, deletions: null });

type Groups = Partial<Pick<ChangesPayload, 'conflicts' | 'staged' | 'unstaged' | 'untracked'>>;
const payload = (groups: Groups, sha: string | null = 'a'.repeat(40)): ChangesPayload => ({
  head: { sha, branch: 'main' },
  upstream: null,
  operation: null,
  conflicts: [],
  staged: [],
  unstaged: [],
  untracked: [],
  untrackedTotal: groups.untracked?.length ?? 0,
  ...groups,
});

describe('pick', () => {
  const changes = payload({ staged: [file('a.ts'), file('both.ts')], unstaged: [file('both.ts'), file('c.ts')], untracked: [added('new.txt')] });

  it('opens the file the URL names, in its group', () => {
    expect(pick(changes, 'unstaged', 'both.ts')).toEqual({ area: 'unstaged', file: changes.unstaged[0] });
    expect(pick(changes, 'staged', 'both.ts')).toEqual({ area: 'staged', file: changes.staged[1] });
  });

  it('follows a file into the group it moved to (staged or unstaged since)', () => {
    expect(pick(changes, 'unstaged', 'a.ts')).toEqual({ area: 'staged', file: changes.staged[0] });
    expect(pick(changes, undefined, 'new.txt')).toEqual({ area: 'untracked', file: changes.untracked[0] });
  });

  it('opens the first file listed otherwise, conflicts first; none when nothing is uncommitted', () => {
    expect(pick(changes, 'staged', 'committed-since.ts')).toEqual({ area: 'staged', file: changes.staged[0] });
    expect(pick(payload({ conflicts: [conflict('x.ts', 'both-modified')], staged: [file('a.ts')] }), undefined, undefined)?.area).toBe('conflicts');
    expect(pick(payload({}), 'staged', 'a.ts')).toBeNull();
  });

  it('steps through every file, group by group', () => {
    expect(listed(changes).map(({ area, file }) => `${area}:${file.path}`)).toEqual([
      'staged:a.ts',
      'staged:both.ts',
      'unstaged:both.ts',
      'unstaged:c.ts',
      'untracked:new.txt',
    ]);
  });
});

describe('historyPath', () => {
  it('opens a staged rename’s history by its old name, and none for files HEAD doesn’t have', () => {
    const renamed = file('new-name.ts', { status: 'renamed', oldPath: 'old-name.ts' });
    const changes = payload({
      staged: [renamed, added('added.ts')],
      unstaged: [file('new-name.ts'), file('added.ts'), file('plain.ts'), added('intent-to-add.ts')],
      untracked: [added('u.txt')],
    });
    const [, ...rest] = changes.staged;
    expect(historyPath(changes, 'staged', renamed)).toBe('old-name.ts');
    expect(historyPath(changes, 'staged', rest[0]!)).toBeNull();
    expect(changes.unstaged.map((f) => historyPath(changes, 'unstaged', f))).toEqual(['old-name.ts', null, 'plain.ts', null]);
    expect(historyPath(changes, 'untracked', changes.untracked[0]!)).toBeNull();
    expect(historyPath(payload({ unstaged: [file('plain.ts')] }, null), 'unstaged', file('plain.ts'))).toBeNull();
  });

  it('opens a conflicted file’s history when HEAD (ours) has it', () => {
    const changes = payload({});
    const kinds: ConflictKind[] = ['both-modified', 'both-added', 'added-by-us', 'deleted-by-them', 'deleted-by-us', 'added-by-them', 'both-deleted'];
    expect(kinds.map((kind) => historyPath(changes, 'conflicts', conflict('c.ts', kind)))).toEqual(['c.ts', 'c.ts', 'c.ts', 'c.ts', null, null, null]);
  });
});

describe('labels', () => {
  it('says where the branch stands against its upstream', () => {
    expect(upstreamText({ name: 'origin/main', ahead: 0, behind: 0 })).toBe('Up to date with origin/main');
    expect(upstreamText({ name: 'origin/main', ahead: 1, behind: 0 })).toBe('1 commit ahead of origin/main');
    expect(upstreamText({ name: 'origin/main', ahead: 0, behind: 3 })).toBe('3 commits behind origin/main');
    expect(upstreamText({ name: 'origin/main', ahead: 2, behind: 3 })).toBe('2 ahead and 3 behind origin/main');
    expect(upstreamText({ name: 'origin/gone', ahead: 0, behind: 0, gone: true })).toBe('Its upstream origin/gone is gone');
  });

  it('explains a diff without lines where the usual wording would mislead', () => {
    expect(emptyMessage({ area: 'conflicts', file: conflict('c.ts', 'deleted-by-them') })).toBe(
      'Changed by us and deleted by them: git has no combined diff for this conflict.',
    );
    expect(emptyMessage({ area: 'untracked', file: { ...added('nested'), newMode: '160000', repository: true } })).toMatch(/^Another git repository/);
    expect(emptyMessage({ area: 'staged', file: file('a.ts') })).toBeUndefined();
  });
});

describe('the Changes view’s URL', () => {
  it('keeps known groups, repository paths and the whitespace flag; drops the rest', () => {
    expect(validateChangesSearch({ area: 'staged', file: 'src/a b.ts', ws: '1' })).toEqual({ area: 'staged', file: 'src/a b.ts', ws: true });
    expect(validateChangesSearch({ area: 'stashes', file: '../outside.txt', ws: 'yes' })).toEqual({});
    expect(cleanChangesSearch({ area: undefined, file: 'a.ts', ws: undefined })).toEqual({ file: 'a.ts' });
  });
});
