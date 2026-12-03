import { describe, expect, it } from 'vitest';

import { parseBlamePorcelain } from './blame.ts';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const P = 'c'.repeat(40);

/** The details git prints the first time it names a commit. */
function details(name: string, time: number, summary: string): string[] {
  return [
    `author ${name}`,
    `author-mail <${name.toLowerCase()}@example.com>`,
    `author-time ${time}`,
    'author-tz +0200',
    `committer ${name}`,
    `committer-mail <${name.toLowerCase()}@example.com>`,
    `committer-time ${time}`,
    'committer-tz +0200',
    `summary ${summary}`,
  ];
}

describe('parseBlamePorcelain', () => {
  it('reads groups, commit details once per commit, and the file’s lines', () => {
    const output = [
      `${A} 1 1 2`,
      ...details('Alice', 100, 'Add it'),
      'filename src/a.ts',
      '\tfirst',
      `${A} 2 2`,
      '\t\tindented with a tab',
      `${B} 7 3 1`,
      ...details('Bob', 200, 'Change it'),
      `previous ${A} src/a.ts`,
      'filename src/a.ts',
      'ignored',
      '\tthird',
      `${A} 3 4 1`,
      '\t',
      '',
    ].join('\n');
    const blame = parseBlamePorcelain(output);
    expect(blame.lines).toEqual(['first', '\tindented with a tab', 'third', '']);
    expect(blame.groups).toEqual([
      { sha: A, line: 1, count: 2, sourceLine: 1, path: 'src/a.ts' },
      { sha: B, line: 3, count: 1, sourceLine: 7, path: 'src/a.ts', previous: { sha: A, path: 'src/a.ts' }, ignored: true },
      // A group of a commit seen before: no details, no file name.
      { sha: A, line: 4, count: 1, sourceLine: 3, path: 'src/a.ts' },
    ]);
    expect(blame.commits.get(A)).toEqual({ authorName: 'Alice', authorEmail: 'alice@example.com', authorTime: 100, summary: 'Add it', boundary: false });
    expect(blame.commits.get(B)?.summary).toBe('Change it');
  });

  it('keeps each group’s own file name when a commit’s lines come from several files, and unquotes them', () => {
    const output = [
      `${A} 1 1 1`,
      ...details('Alice', 100, 'Move code'),
      'boundary',
      'filename "src/tab\\there.ts"',
      '\tone',
      `${A} 5 2 1`,
      'filename src/money.ts',
      'unblamable',
      '\ttwo',
      `${P} 2 3 1`,
      ...details('Carol', 300, ''),
      `previous ${A} "caf\\303\\251.ts"`,
      'filename café.ts',
      '\tthree',
    ].join('\n');
    const blame = parseBlamePorcelain(`${output}\n`);
    expect(blame.groups.map((group) => [group.path, group.previous?.path, group.unblamable])).toEqual([
      ['src/tab\there.ts', undefined, undefined],
      ['src/money.ts', undefined, true],
      ['café.ts', 'café.ts', undefined],
    ]);
    expect(blame.commits.get(A)?.boundary).toBe(true);
    expect(blame.commits.get(P)?.summary).toBe('');
  });

  it('reads an empty file as no lines', () => {
    expect(parseBlamePorcelain('')).toEqual({ lines: [], groups: [], commits: new Map() });
  });

  it('refuses output it doesn’t understand rather than guessing', () => {
    expect(() => parseBlamePorcelain('fatal: no such path\n')).toThrow(/unexpected git blame output/);
    expect(() => parseBlamePorcelain(`${A} 1 1 1\n${details('Alice', 1, 'x').join('\n')}\nfilename a\n`)).toThrow(/ends before/);
    expect(() => parseBlamePorcelain(`${A} 1 1 1\nfilename a\n\tx\n`)).toThrow(/before describing it/);
    expect(() => parseBlamePorcelain(`${A} 1 2 1\n${details('Alice', 1, 'x').join('\n')}\nfilename a\n\tx\n`)).toThrow(/skips to line 2/);
  });
});
