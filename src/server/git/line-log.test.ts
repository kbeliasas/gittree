import { describe, expect, it } from 'vitest';

import { parseLineLog } from './line-log.ts';

const C1 = '1'.repeat(40);
const C2 = '2'.repeat(40);
const M = '3'.repeat(40);
const ROOT = '4'.repeat(40);

const header = (sha: string, parents: string, subject: string) =>
  `\x01${sha}\x00${parents}\x00Alice Smith\x00alice@example.com\x00100\x00${subject}\x00\n`;

describe('parseLineLog', () => {
  it('reads each commit with its patch: renames, merges without one, an added file', () => {
    const output = [
      header(C1, C2, 'Change a line'),
      '\ndiff --git a/src/cart.ts b/src/cart.ts\n--- a/src/cart.ts\n+++ b/src/cart.ts\n@@ -2,3 +2,3 @@\n keep\n-old\n+new\n keep\n',
      header(M, `${C2} ${ROOT}`, "Merge branch 'x'"),
      '\n',
      header(C2, ROOT, 'Rename it'),
      '\ndiff --git a/src/basket.ts b/src/cart.ts\n--- a/src/basket.ts\n+++ b/src/cart.ts\n@@ -2,3 +2,3 @@\n keep\n-older\n+old\n keep\n',
      header(ROOT, '', 'Start'),
      '\ndiff --git a/src/basket.ts b/src/basket.ts\n--- /dev/null\n+++ b/src/basket.ts\n@@ -0,0 +2,3 @@\n+keep\n+older\n+keep\n',
    ].join('');
    const records = parseLineLog(output);
    expect(records.map((r) => [r.sha, r.parents.length, r.subject, r.patch?.oldPath, r.patch?.path])).toEqual([
      [C1, 1, 'Change a line', 'src/cart.ts', 'src/cart.ts'],
      [M, 2, "Merge branch 'x'", undefined, undefined],
      [C2, 1, 'Rename it', 'src/basket.ts', 'src/cart.ts'],
      [ROOT, 0, 'Start', null, 'src/basket.ts'],
    ]);
    expect(records[1]!.patch).toBeNull();
    expect(records[0]!).toMatchObject({ authorName: 'Alice Smith', authorEmail: 'alice@example.com', authorTime: 100 });
    expect(records[0]!.patch!.hunks).toEqual([{ old: [{ start: 2, count: 3 }], new: { start: 2, count: 3 }, heading: '', lines: [' keep', '-old', '+new', ' keep'] }]);
    expect(records[3]!.patch!.hunks[0]!.old).toEqual([{ start: 0, count: 0 }]);
  });

  it('unquotes names and drops the tab git puts after names with spaces', () => {
    const output = [
      header(C1, C2, 'Odd names'),
      '\ndiff --git "a/tab\\there.ts" "b/with space.ts"\n--- "a/tab\\there.ts"\n+++ b/with space.ts\t\n@@ -1 +1 @@\n-a\n+b\n',
    ].join('');
    expect(parseLineLog(output)[0]!.patch).toMatchObject({ oldPath: 'tab\there.ts', path: 'with space.ts' });
  });

  it('keeps lines that look like headers inside a hunk', () => {
    const output = `${header(C1, C2, 'Tricky')}\ndiff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n-@@ -1 +1 @@\n+--- a/y\n \x01not a commit\n`;
    const [record] = parseLineLog(output);
    expect(record!.patch!.hunks[0]!.lines).toEqual(['-@@ -1 +1 @@', '+--- a/y', ' \x01not a commit']);
  });

  it('reads no output as no commits, and refuses output it doesn’t understand', () => {
    expect(parseLineLog('')).toEqual([]);
    expect(() => parseLineLog('fatal: There is no path x in the commit\n')).toThrow(/unexpected git log -L output/);
    expect(() => parseLineLog('\x01nothex\0\0\0\0\0\0\n')).toThrow(/unexpected git log -L record/);
  });
});
