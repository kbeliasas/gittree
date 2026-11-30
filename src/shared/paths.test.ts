import { describe, expect, it } from 'vitest';

import { trimSlashes } from './paths.ts';

describe('trimSlashes', () => {
  it('drops trailing slashes but keeps a path that is only slashes as "/"', () => {
    expect(trimSlashes('~/code/')).toBe('~/code');
    expect(trimSlashes('/work///')).toBe('/work');
    expect(trimSlashes('~/')).toBe('~');
    expect(trimSlashes('/')).toBe('/');
    expect(trimSlashes('///')).toBe('/');
    expect(trimSlashes('code')).toBe('code');
    expect(trimSlashes('')).toBe('');
  });

  it('stays fast on a long run of slashes that is not at the end', () => {
    const text = `${'/'.repeat(200_000)}x`;
    const started = performance.now();
    expect(trimSlashes(text)).toBe(text);
    expect(trimSlashes(`${text}/`)).toBe(text);
    expect(performance.now() - started).toBeLessThan(50);
  });
});
