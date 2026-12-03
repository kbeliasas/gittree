import { describe, expect, it } from 'vitest';

import { DEFAULT_EXCLUDED_PATHS } from '../../shared/api.ts';
import { compileExcludes, patternProblem } from './exclude.ts';

const excluded = (patterns: string[], paths: string[]) => {
  const filter = compileExcludes(patterns);
  return paths.filter((path) => filter.excludes(path));
};

describe('excluded paths', () => {
  it('matches a name without a slash at any depth, files and folders alike', () => {
    expect(excluded(['*.lock'], ['yarn.lock', 'web/Cargo.lock', 'lock', 'a.locked', 'x.lock/y.ts'])).toEqual([
      'yarn.lock',
      'web/Cargo.lock',
      'x.lock/y.ts',
    ]);
    expect(excluded(['vendor'], ['vendor', 'vendor/a.go', 'lib/vendor/b.go', 'vendors/c.go'])).toEqual(['vendor', 'vendor/a.go', 'lib/vendor/b.go']);
  });

  it('matches folders only with a trailing slash', () => {
    expect(excluded(['dist/'], ['dist/app.js', 'web/dist/x/y.js', 'dist', 'distribution/a.js', 'src/dist.ts'])).toEqual([
      'dist/app.js',
      'web/dist/x/y.js',
    ]);
  });

  it('anchors a pattern with a slash elsewhere at the top folder', () => {
    expect(excluded(['/docs/api/'], ['docs/api/a.md', 'docs/api/v1/b.md', 'src/docs/api/c.md', 'docs/api', 'docs/apis/d.md'])).toEqual([
      'docs/api/a.md',
      'docs/api/v1/b.md',
    ]);
    expect(excluded(['src/*.gen.ts'], ['src/a.gen.ts', 'src/sub/b.gen.ts', 'lib/src/c.gen.ts', 'src/d.ts'])).toEqual(['src/a.gen.ts']);
    expect(excluded(['./dist'], ['dist/a.js', 'web/dist/b.js'])).toEqual(['dist/a.js']);
  });

  it('spans folders with **', () => {
    expect(excluded(['**/generated/**'], ['generated/a.ts', 'x/generated/y/z.ts', 'generatedx/a.ts'])).toEqual([
      'generated/a.ts',
      'x/generated/y/z.ts',
    ]);
    expect(excluded(['docs/**/*.png'], ['docs/a.png', 'docs/x/y/b.png', 'docs.png', 'img/docs/c.png'])).toEqual(['docs/a.png', 'docs/x/y/b.png']);
    expect(excluded(['**/snapshots'], ['snapshots/a', 'test/snapshots/b', 'test/snapshotsx'])).toEqual(['snapshots/a', 'test/snapshots/b']);
  });

  it('knows ?, sets, escapes and characters beyond ASCII', () => {
    expect(excluded(['file[0-9].txt'], ['file1.txt', 'filea.txt'])).toEqual(['file1.txt']);
    expect(excluded(['[!a]bc'], ['xbc', 'abc'])).toEqual(['xbc']);
    expect(excluded(['a\\*b'], ['a*b', 'axb'])).toEqual(['a*b']);
    expect(excluded(['a[b'], ['a[b', 'ab'])).toEqual(['a[b']);
    expect(excluded(['caf?.md', 'naïve*'], ['docs/café.md', 'docs/naïve café.md', 'docs/cafe.mdx'])).toEqual(['docs/café.md', 'docs/naïve café.md']);
  });

  it('stays quick on patterns that would make a regular expression backtrack', () => {
    const started = performance.now();
    expect(excluded(['*a*a*a*a*a*a*a*b', '**/**/**/**/**/x'], ['a'.repeat(2_000), `${'d/'.repeat(200)}y`])).toEqual([]);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('leaves out what PLAN §14 names by default, and nothing else', () => {
    const paths = [
      'package-lock.json',
      'pnpm-lock.yaml',
      'web/yarn.lock',
      'bun.lockb',
      'gradle.lockfile',
      'go.sum',
      'build/out.js',
      'app/dist/index.js',
      'vendor/lib/x.go',
      'public/app.min.js',
      'public/app.js.map',
      'src/app.ts',
      'src/build.ts',
      'README.md',
      'go.mod',
    ];
    expect(excluded([...DEFAULT_EXCLUDED_PATHS], paths)).toEqual(paths.slice(0, 11));
    expect(compileExcludes([]).empty).toBe(true);
    expect(compileExcludes(['  ', '']).excludes('a')).toBe(false);
  });

  it('says why a pattern can’t be used', () => {
    expect(patternProblem('*.lock')).toBeNull();
    expect(patternProblem('')).toBeNull();
    expect(patternProblem('!keep.lock')).toMatch(/“!”/);
    expect(patternProblem('# lockfiles')).toMatch(/comments/);
    expect(patternProblem('/')).toMatch(/names no file/);
    expect(patternProblem('a\tb')).toMatch(/control characters/);
    expect(patternProblem('x'.repeat(201))).toMatch(/longer than 200/);
  });
});
