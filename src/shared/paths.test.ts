import { describe, expect, it } from 'vitest';

import { isRepoPath, trimSlashes } from './paths.ts';

describe('isRepoPath', () => {
  it('takes relative paths with any characters in their parts', () => {
    for (const path of ['README.md', 'src/api/login.ts', 'with space/file name.txt', 'odd/new\nline.txt', 'odd/-leading-dash.md', '.github/x.yml', '...']) {
      expect(isRepoPath(path), JSON.stringify(path)).toBe(true);
    }
  });

  it('refuses empty parts, . and .. and NUL', () => {
    for (const path of ['', '/', '/src', 'src/', 'src//a', '.', 'src/./a', '..', 'src/../a', 'a\0b']) {
      expect(isRepoPath(path), JSON.stringify(path)).toBe(false);
    }
  });
});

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
