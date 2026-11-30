import { describe, expect, it } from 'vitest';

import { parseQuery } from '../../lib/query.ts';
import { pathTerm } from './terms.ts';

describe('pathTerm', () => {
  it('is a plain path: term for ordinary file names', () => {
    expect(pathTerm('src/app.ts')).toBe('path:src/app.ts');
  });

  it('escapes glob characters, so git matches the name itself', () => {
    expect(pathTerm('app/[id]/page.tsx')).toBe('path:app/\\[id\\]/page.tsx');
    expect(pathTerm('docs/a*b?.md')).toBe('path:docs/a\\*b\\?.md');
  });

  it('quotes names with spaces, and the search bar reads the same value back', () => {
    const term = pathTerm('my notes/[draft].md');
    expect(term).toBe('path:"my notes/\\\\[draft\\\\].md"');
    expect(parseQuery(term)[0]).toMatchObject({ key: 'path', value: 'my notes/\\[draft\\].md' });
  });
});
