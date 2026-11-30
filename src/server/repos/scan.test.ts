import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, inject, it } from 'vitest';

import { repoIdFor } from './repo.ts';
import { scanFolder, Scanner } from './scan.ts';

const fixtures = inject('fixtures');
const allFixtures = Object.values(fixtures.repos)
  .map((repo) => repo.dir)
  .sort();

describe('scanFolder', () => {
  it('finds work trees, linked worktrees and bare repositories, but not what is inside them', async () => {
    // The submodule's checkout of `linear` sits inside `submodule`: not listed.
    expect(await scanFolder(fixtures.root)).toEqual({ repos: allFixtures, truncated: false });
  });

  it('skips hidden folders, dependencies and build output, stays 4 folders deep and follows no links', async () => {
    const root = realpathSync(mkdtempSync(join(inject('scratch'), 'scan-')));
    const repo = (path: string) => {
      mkdirSync(join(root, path, '.git'), { recursive: true });
      return join(root, path);
    };
    const shallow = repo('api');
    const deep = repo('a/b/c/d');
    repo('a/b/c/e/too-deep');
    repo('node_modules/pkg');
    repo('.cache/thing');
    repo('build/generated');
    repo('api/nested');
    mkdirSync(join(root, 'home', 'Library', 'repo', '.git'), { recursive: true });
    symlinkSync(join(root, 'a'), join(root, 'link-to-a'));

    expect(await scanFolder(root, { home: join(root, 'home') })).toEqual({ repos: [deep, shallow].sort(), truncated: false });
  });

  it('stops after the folder limit and says so', async () => {
    const scan = await scanFolder(fixtures.root, { maxFolders: 3 });
    expect(scan.truncated).toBe(true);
    expect(scan.repos).toHaveLength(2);
  });
});

describe('Scanner', () => {
  it('scans when first asked, keeps the results until told the roots changed, and reports roots it could not scan', async () => {
    let roots = [fixtures.root, join(fixtures.root, 'missing')];
    let reads = 0;
    const scanner = new Scanner(async () => {
      reads++;
      return roots;
    });

    const first = await scanner.results();
    expect(first.roots).toEqual([
      { root: fixtures.root, repos: allFixtures, problem: null },
      { root: join(fixtures.root, 'missing'), repos: [], problem: 'not found' },
    ]);
    expect(first.byId.get(repoIdFor(fixtures.repos.linear.dir))).toBe(fixtures.repos.linear.dir);
    expect(first.scannedAt).toEqual(expect.any(Number));
    expect(await scanner.results()).toBe(first);
    expect(reads).toBe(1);

    roots = [join(fixtures.repos.linear.dir, 'README.md')];
    scanner.invalidate();
    expect((await scanner.results()).roots).toEqual([{ root: roots[0], repos: [], problem: 'not a folder' }]);
    expect(reads).toBe(2);
  });

  it('expands ~ and scans again on request', async () => {
    const scanner = new Scanner(async () => ['~'], { home: fixtures.root });
    expect((await scanner.results()).byId.size).toBe(allFixtures.length);
    const again = await scanner.rescan();
    expect(again.byId.size).toBe(allFixtures.length);
  });
});
