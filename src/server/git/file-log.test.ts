import { describe, expect, it } from 'vitest';

import { parseFileLog } from './file-log.ts';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);
const ID1 = '1'.repeat(40);
const ID2 = '2'.repeat(40);
const ID3 = '3'.repeat(40);
const ZERO = '0'.repeat(40);

/** One commit's header as FILE_LOG_FORMAT prints it, plus the NUL git adds after it. */
const header = (sha: string, parents: string, subject: string, time = '1736154000') =>
  `\x01${sha}\0${parents}\0Alice Smith\0alice@example.com\0${time}\0${subject}\0\0`;

describe('parseFileLog', () => {
  it('reads ordinary commits, renames and numstat records in order', () => {
    const output =
      header(A, B, 'Edit login') +
      `\n:100644 100644 ${ID1} ${ID2} M\0src/api/login.ts\0` +
      `3\t1\tsrc/api/login.ts\0` +
      header(B, C, 'Rename auth') +
      `\n:100644 100644 ${ID3} ${ID1} R094\0src/auth.ts\0src/api/login.ts\0` +
      `1\t1\t\0src/auth.ts\0src/api/login.ts\0` +
      header(C, '', '') +
      `\n:000000 100644 ${ZERO} ${ID3} A\0src/auth.ts\0` +
      `28\t0\tsrc/auth.ts\0`;
    const records = parseFileLog(output);
    expect(records.map((r) => [r.sha, r.parents, r.subject])).toEqual([
      [A, [B], 'Edit login'],
      [B, [C], 'Rename auth'],
      [C, [], ''],
    ]);
    expect(records[0]).toMatchObject({ authorName: 'Alice Smith', authorEmail: 'alice@example.com', authorTime: 1736154000 });
    expect(records[0]!.changes).toEqual([{ status: 'modified', path: 'src/api/login.ts' }]);
    expect(records[1]!.changes).toEqual([{ status: 'renamed', path: 'src/api/login.ts', oldPath: 'src/auth.ts', similarity: 94 }]);
    expect(records[1]!.counts.get('src/api/login.ts')).toEqual({ additions: 1, deletions: 1 });
    expect(records[2]!.counts.get('src/auth.ts')).toEqual({ additions: 28, deletions: 0 });
  });

  it('reads merges: numstat first, then combined records', () => {
    const output =
      header(A, `${B} ${C}`, "Merge branch 'feature'") +
      `\x001\t1\tsrc/limits.ts\0` +
      `::100644 100644 100644 ${ID1} ${ID2} ${ID3} MM\0src/limits.ts\0` +
      `::000000 000000 100644 ${ZERO} ${ZERO} ${ID3} AA\0src/new.ts\0`;
    const [merge] = parseFileLog(output);
    expect(merge!.parents).toEqual([B, C]);
    expect(merge!.changes).toEqual([
      { status: 'modified', path: 'src/limits.ts' },
      { status: 'added', path: 'src/new.ts' },
    ]);
    expect(merge!.counts.get('src/limits.ts')).toEqual({ additions: 1, deletions: 1 });
  });

  it('reads paths by position: tabs, newlines, colons and \\x01 in names stay names', () => {
    const odd = 'odd/\x01:tab\there\nline.txt';
    const output = header(A, '', 'Odd') + `\n:000000 100644 ${ZERO} ${ID1} A\0${odd}\0` + `-\t-\t${odd}\0`;
    const [record] = parseFileLog(output);
    expect(record!.changes).toEqual([{ status: 'added', path: odd }]);
    expect(record!.counts.get(odd)).toEqual({ additions: null, deletions: null });
  });

  it('keeps commits without records, and reads output without numstat', () => {
    const output = header(A, B, 'Nothing listed') + header(B, '', 'Root') + `\n:000000 100644 ${ZERO} ${ID1} A\0README.md\0`;
    const records = parseFileLog(output);
    expect(records.map((r) => r.changes.length)).toEqual([0, 1]);
    expect(records[1]!.counts.size).toBe(0);
    expect(parseFileLog('')).toEqual([]);
  });

  it('rejects output it doesn’t understand', () => {
    expect(() => parseFileLog(`\n:100644 100644 ${ID1} ${ID2} M\0a\0`)).toThrow(/before the first commit/);
    expect(() => parseFileLog(header('nothex', '', 'x'))).toThrow(/near commit/);
    expect(() => parseFileLog(header(A, '', 'x') + 'garbage\0')).toThrow(/unexpected git log output/);
    expect(() => parseFileLog(header(A, '', 'x') + `:100644 100644 ${ID1} M\0a\0`)).toThrow(/unexpected raw diff record/);
    expect(() => parseFileLog(`\x01${A}\0`)).toThrow(/ends before/);
  });
});
