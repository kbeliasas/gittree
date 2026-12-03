import { describe, expect, inject, it } from 'vitest';

import { fixtureGit } from '../../../test/fixtures/build.ts';
import { GitRunner } from '../git/runner.ts';
import { resolveRepo } from '../repos/repo.ts';
import { parseNames, parseNumstat, readChanges } from './numstat.ts';

const fixtures = inject('fixtures');
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);

describe('numstat parsing', () => {
  it('reads counts, binary files and renames by commit', () => {
    const output = `\x01${A}\0\n3\t1\tsrc/a.ts\0-\t-\tlogo.png\0\x01${B}\0\n0\t0\t\0old/x.js\0new/x.js\0`;
    expect(parseNumstat(output)).toEqual(
      new Map([
        [
          A,
          [
            { path: 'src/a.ts', additions: 3, deletions: 1 },
            { path: 'logo.png', additions: null, deletions: null },
          ],
        ],
        [B, [{ path: 'new/x.js', oldPath: 'old/x.js', additions: 0, deletions: 0 }]],
      ]),
    );
  });

  it('keeps odd file names whole: tabs, newlines, a newline first', () => {
    const output = `\x01${A}\0\n1\t0\todd/tab\there.txt\0` + `2\t0\t\nstarts with a newline\0` + `0\t0\t\0\nold\0\nnew\0`;
    expect(parseNumstat(output).get(A)).toEqual([
      { path: 'odd/tab\there.txt', additions: 1, deletions: 0 },
      { path: '\nstarts with a newline', additions: 2, deletions: 0 },
      { path: '\nnew', oldPath: '\nold', additions: 0, deletions: 0 },
    ]);
  });

  it('reads names without counts', () => {
    expect(parseNames(`\x01${A}\0\nsrc/a.ts\0\nb.ts\0`)).toEqual(
      new Map([
        [
          A,
          [
            { path: 'src/a.ts', additions: null, deletions: null },
            { path: '\nb.ts', additions: null, deletions: null },
          ],
        ],
      ]),
    );
    expect(parseNames('')).toEqual(new Map());
  });

  it('refuses output it doesn’t understand', () => {
    expect(() => parseNumstat('3\t1\ta.ts\0')).toThrow(/before the first commit/);
    expect(() => parseNumstat(`\x01${A}\0\n0\t0\t\0old.js\0`)).toThrow(/ends before a rename’s new name/);
  });
});

describe('readChanges', () => {
  const git = new GitRunner();
  const { files } = fixtures.repos;

  it('counts each commit’s lines against its first parent, renames detected', async () => {
    const repo = await resolveRepo(git, files.dir);
    const all = fixtureGit(fixtures, files.dir, ['rev-list', 'HEAD']).split('\n');
    const changes = await readChanges(git, repo, all, { contents: true });
    expect(changes.size).toBe(all.length);
    expect(changes.get(files.shas.rename!)).toEqual([{ path: 'src/api/login.ts', oldPath: 'src/auth.ts', additions: 1, deletions: 1 }]);
    expect(changes.get(files.shas.binary!)).toEqual([{ path: 'assets/logo.png', additions: null, deletions: null }]);
    // The root commit adds everything, odd names included.
    const root = changes.get(files.shas.root!)!;
    expect(root.map((change) => change.path)).toEqual(expect.arrayContaining(['odd/tab\there.txt', 'odd/new\nline.txt', 'docs/naïve café.md']));
    expect(root.every((change) => change.deletions === 0 || change.deletions === null)).toBe(true);
    // A mode change changes no lines.
    expect(changes.get(files.shas['mode-change']!)).toEqual([{ path: 'scripts/build.sh', additions: 0, deletions: 0 }]);
  });

  it('reads names only, without renames', async () => {
    const repo = await resolveRepo(git, files.dir);
    const changes = await readChanges(git, repo, [files.shas.rename!], { contents: false });
    expect(changes.get(files.shas.rename!)).toEqual([
      { path: 'src/api/login.ts', additions: null, deletions: null },
      { path: 'src/auth.ts', additions: null, deletions: null },
    ]);
  });
});
