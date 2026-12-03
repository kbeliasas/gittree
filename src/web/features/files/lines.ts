import type { WebLink } from '../../../shared/api.ts';

/** Lines `start` to `end` of a file, 1-based and inclusive. */
export interface LineSpan {
  start: number;
  end: number;
}

const SPAN = /^(\d{1,7})(?:-(\d{1,7}))?$/;

/** "12" or "10-20" from the URL; null for anything else, backwards ranges included. */
export function parseLines(value: unknown): LineSpan | null {
  if (typeof value !== 'string') return null;
  const match = SPAN.exec(value);
  if (!match) return null;
  const start = Number(match[1]);
  const end = match[2] === undefined ? start : Number(match[2]);
  return start >= 1 && end >= start ? { start, end } : null;
}

/** The URL form: "12" for one line, "10-20" for a range. */
export function formatLines(span: LineSpan): string {
  return span.start === span.end ? `${span.start}` : `${span.start}-${span.end}`;
}

/** "line 12", "lines 10–20". */
export function linesLabel(span: LineSpan): string {
  return span.start === span.end ? `line ${span.start}` : `lines ${span.start}–${span.end}`;
}

/** A click on a line number picks it; with Shift, the range from the picked lines' first line to it. */
export function extendLines(current: LineSpan | null, line: number, extend: boolean): LineSpan {
  if (!extend || !current) return { start: line, end: line };
  const anchor = current.start;
  return { start: Math.min(anchor, line), end: Math.max(anchor, line) };
}

export function contains(span: LineSpan | null, line: number): boolean {
  return span !== null && span.start <= line && line <= span.end;
}

/** The hosting service's anchor for the lines (PLAN §8 extra: `#L10-L20` and each host's equivalent). */
export function lineAnchor(web: WebLink, span: LineSpan): string {
  const template = span.start === span.end ? web.lineAnchor : web.rangeAnchor;
  return template.replaceAll('{start}', String(span.start)).replaceAll('{end}', String(span.end)).replaceAll('{after}', String(span.end + 1));
}
