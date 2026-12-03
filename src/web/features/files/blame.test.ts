import { describe, expect, it } from 'vitest';

import type { WebLink } from '../../../shared/api.ts';
import { findMatches, firstMatchFrom, MAX_MATCHES } from './find.ts';
import { contains, extendLines, formatLines, lineAnchor, linesLabel, parseLines } from './lines.ts';
import { validateFilesSearch } from './search.ts';
import { agePosition } from './tint.ts';

const DAY = 86_400;

describe('line spans', () => {
  it('reads one line or a range from the URL, and nothing else', () => {
    expect(parseLines('12')).toEqual({ start: 12, end: 12 });
    expect(parseLines('10-20')).toEqual({ start: 10, end: 20 });
    for (const bad of ['', '0', '20-10', '1-', '-3', 'a', '1.5', '12345678', 3, undefined]) expect(parseLines(bad), String(bad)).toBeNull();
    expect(formatLines({ start: 4, end: 4 })).toBe('4');
    expect(formatLines({ start: 4, end: 9 })).toBe('4-9');
    expect(linesLabel({ start: 4, end: 4 })).toBe('line 4');
    expect(linesLabel({ start: 4, end: 9 })).toBe('lines 4–9');
  });

  it('extends a pick from its first line with Shift, either way', () => {
    expect(extendLines(null, 7, true)).toEqual({ start: 7, end: 7 });
    expect(extendLines({ start: 7, end: 7 }, 12, true)).toEqual({ start: 7, end: 12 });
    expect(extendLines({ start: 7, end: 12 }, 3, true)).toEqual({ start: 3, end: 7 });
    expect(extendLines({ start: 7, end: 12 }, 9, false)).toEqual({ start: 9, end: 9 });
    expect(contains({ start: 3, end: 7 }, 7)).toBe(true);
    expect(contains({ start: 3, end: 7 }, 8)).toBe(false);
    expect(contains(null, 1)).toBe(false);
  });

  it('builds each host’s line anchor', () => {
    const web = { lineAnchor: '?plain=1#L{start}', rangeAnchor: '?plain=1#L{start}-L{end}' } as WebLink;
    expect(lineAnchor(web, { start: 5, end: 5 })).toBe('?plain=1#L5');
    expect(lineAnchor(web, { start: 5, end: 9 })).toBe('?plain=1#L5-L9');
    const azure = { lineAnchor: '&line={start}&lineEnd={after}', rangeAnchor: '&line={start}&lineEnd={after}' } as WebLink;
    expect(lineAnchor(azure, { start: 5, end: 9 })).toBe('&line=5&lineEnd=10');
  });
});

describe('agePosition', () => {
  const oldest = 0;
  const newest = 3650 * DAY; // a 10-year-old repository

  it('runs from the blamed commit (0) to the repository’s first commit (1), stretching the recent end', () => {
    expect(agePosition(newest, newest, oldest)).toBe(0);
    expect(agePosition(oldest, newest, oldest)).toBe(1);
    expect(agePosition(newest - 7 * DAY, newest, oldest)).toBeCloseTo(0.25, 1);
    expect(agePosition(newest - 365 * DAY, newest, oldest)).toBeCloseTo(0.72, 1);
  });

  it('clamps times outside the range, and treats a repository without a range as all new', () => {
    expect(agePosition(newest + DAY, newest, oldest)).toBe(0);
    expect(agePosition(oldest - DAY, newest, oldest)).toBe(1);
    expect(agePosition(5, 5, 5)).toBe(0);
  });
});

describe('findMatches', () => {
  const lines = ['const Total = total(items);', 'return TOTAL;', '', 'total total'];

  it('ignores case unless the query has a capital letter', () => {
    expect(findMatches(lines, 'total').map((m) => [m.line, m.start])).toEqual([
      [0, 6],
      [0, 14],
      [1, 7],
      [3, 0],
      [3, 6],
    ]);
    expect(findMatches(lines, 'Total')).toEqual([{ line: 0, start: 6, end: 11 }]);
    expect(findMatches(lines, '')).toEqual([]);
  });

  it('stops counting past the limit, and finds the first match from a line on, wrapping around', () => {
    expect(findMatches(Array(MAX_MATCHES + 5).fill('x'), 'x')).toHaveLength(MAX_MATCHES + 1);
    const matches = findMatches(lines, 'total');
    expect(firstMatchFrom(matches, 2)).toBe(3);
    expect(firstMatchFrom(matches, 4)).toBe(0);
    expect(firstMatchFrom([], 0)).toBe(-1);
  });
});

describe('validateFilesSearch: blame and line history', () => {
  it('keeps the view, blame options, picked lines and a traced range', () => {
    expect(validateFilesSearch({ path: 'src/a.ts', view: 'diff', moves: '1', skip: '0', lines: '3-9', L: '10-20' })).toEqual({
      path: 'src/a.ts',
      view: 'diff',
      moves: true,
      skip: '0',
      lines: '3-9',
      L: '10-20',
    });
  });

  it('drops values it doesn’t know, backwards ranges and traces that are too long', () => {
    expect(validateFilesSearch({ view: 'raw', moves: 'yes', skip: '1', lines: '9-3', L: '1-1001' })).toEqual({});
    expect(validateFilesSearch({ L: '1-1000' })).toEqual({ L: '1-1000' });
  });
});
