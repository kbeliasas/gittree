import { describe, expect, it } from 'vitest';

import { parseStatus } from './status.ts';

const Z = '0'.repeat(40);
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);
/** NUL-terminated records, as `git status --porcelain=v2 -z` prints them. */
const output = (...records: string[]) => records.map((record) => `${record}\0`).join('');

describe('parseStatus', () => {
  it('reads the branch headers', () => {
    const { branch, entries } = parseStatus(
      output(`# branch.oid ${A}`, '# branch.head feature/x', '# branch.upstream origin/feature/x', '# branch.ab +2 -5', '# stash 3'),
    );
    expect(branch).toEqual({ oid: A, head: 'feature/x', upstream: 'origin/feature/x', ahead: 2, behind: 5 });
    expect(entries).toEqual([]);
  });

  it('reads an unborn branch, a detached HEAD and an upstream that is gone', () => {
    expect(parseStatus(output('# branch.oid (initial)', '# branch.head main')).branch).toEqual({
      oid: null,
      head: 'main',
      upstream: null,
      ahead: null,
      behind: null,
    });
    // An upstream without `branch.ab`: configured, but its remote branch isn't there.
    expect(parseStatus(output(`# branch.oid ${A}`, '# branch.head (detached)', '# branch.upstream origin/gone')).branch).toEqual({
      oid: A,
      head: null,
      upstream: 'origin/gone',
      ahead: null,
      behind: null,
    });
  });

  it('reads ordinary changes, with spaces and odd characters in paths kept as they are', () => {
    const { entries } = parseStatus(
      output(
        `1 M. N... 100644 100644 100644 ${A} ${B} src/app.ts`,
        `1 .D N... 100644 100644 000000 ${A} ${A} docs/with space.md`,
        `1 A. N... 000000 100644 100644 ${Z} ${B} tab\there "quoted" ü.txt`,
      ),
    );
    expect(entries).toEqual([
      {
        kind: 'tracked',
        x: 'M',
        y: '.',
        submodule: null,
        modes: { head: '100644', index: '100644', worktree: '100644' },
        objects: { head: A, index: B },
        path: 'src/app.ts',
      },
      expect.objectContaining({ x: '.', y: 'D', modes: { head: '100644', index: '100644', worktree: '000000' }, path: 'docs/with space.md' }),
      expect.objectContaining({ x: 'A', objects: { head: Z, index: B }, path: 'tab\there "quoted" ü.txt' }),
    ]);
  });

  it('reads a rename with its score and original path (the record after it)', () => {
    const { entries } = parseStatus(output(`2 RM N... 100644 100644 100644 ${A} ${B} R88 src/new name.ts`, 'src/old name.ts', '? after.txt'));
    expect(entries).toEqual([
      expect.objectContaining({ kind: 'tracked', x: 'R', y: 'M', path: 'src/new name.ts', origPath: 'src/old name.ts', score: 88 }),
      { kind: 'untracked', path: 'after.txt' },
    ]);
  });

  it('reads conflicts with their three stages', () => {
    const { entries } = parseStatus(output(`u UD N... 100644 100644 000000 100644 ${A} ${B} ${Z} docs/old.md`));
    expect(entries).toEqual([
      {
        kind: 'unmerged',
        xy: 'UD',
        submodule: null,
        modes: { base: '100644', ours: '100644', theirs: '000000', worktree: '100644' },
        objects: { base: A, ours: B, theirs: Z },
        path: 'docs/old.md',
      },
    ]);
  });

  it('reads submodule states', () => {
    const { entries } = parseStatus(
      output(`1 .M S.MU 160000 160000 160000 ${A} ${A} vendor/lib`, `1 M. SC.. 160000 160000 160000 ${A} ${C} vendor/other`),
    );
    expect(entries.map((entry) => ('submodule' in entry ? entry.submodule : null))).toEqual([
      { commit: false, modified: true, untracked: true },
      { commit: true, modified: false, untracked: false },
    ]);
  });

  it('reads untracked and ignored paths; a folder holding another repository ends with a slash', () => {
    expect(parseStatus(output('? nested/', '? a b.txt', '! build/out.js')).entries).toEqual([
      { kind: 'untracked', path: 'nested/' },
      { kind: 'untracked', path: 'a b.txt' },
      { kind: 'ignored', path: 'build/out.js' },
    ]);
  });

  it('accepts SHA-256 object ids', () => {
    const long = 'd'.repeat(64);
    const { branch, entries } = parseStatus(output(`# branch.oid ${long}`, `1 .M N... 100644 100644 100644 ${long} ${long} f.txt`));
    expect(branch.oid).toBe(long);
    expect(entries[0]).toMatchObject({ objects: { head: long, index: long } });
  });

  it('refuses output it doesn’t understand', () => {
    expect(() => parseStatus(output('1 M. N... 100644 100644'))).toThrow(/truncated/);
    expect(() => parseStatus(output(`1 M. N... 100644 100644 100644 ${A} nothex f.txt`))).toThrow(/unexpected/);
    expect(() => parseStatus(output(`2 R. N... 100644 100644 100644 ${A} ${B} R100 new.txt`))).toThrow(/original path/);
    expect(() => parseStatus(output(`1 M. X... 100644 100644 100644 ${A} ${B} f.txt`))).toThrow(/submodule/);
    expect(() => parseStatus(output('M  short-format.txt'))).toThrow(/unexpected/);
  });
});
