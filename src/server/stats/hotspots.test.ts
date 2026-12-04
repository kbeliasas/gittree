import { describe, expect, it } from 'vitest';

import type { HotspotNode } from '../../shared/api.ts';
import { compileExcludes } from './exclude.ts';
import { hotspots, type HotspotCommit } from './hotspots.ts';
import type { FileChange } from './numstat.ts';

const change = (path: string, additions: number | null, deletions: number | null, oldPath?: string): FileChange => ({
  path,
  additions,
  deletions,
  ...(oldPath !== undefined ? { oldPath } : {}),
});
const commit = (author: number, changes: FileChange[], inRange = true): HotspotCommit => ({ inRange, author, changes });
const byPath = (nodes: readonly HotspotNode[]) => Object.fromEntries(nodes.map((node) => [node.path, node]));

describe('File hotspots', () => {
  it('counts files and folders, a folder once per commit, with who changed them', () => {
    const result = hotspots(
      [
        commit(0, [change('src/a.ts', 3, 1), change('src/b.ts', 2, 0)]),
        commit(1, [change('src/a.ts', 5, 5), change('README.md', 1, 0)]),
        commit(1, [change('src/lib/c.ts', 10, 0)]),
      ],
      { at: 'x', exists: new Set(['src/a.ts', 'src/b.ts', 'README.md', 'src/lib/c.ts']), filter: compileExcludes([]) },
    );
    const nodes = byPath(result.nodes);
    expect(result.nodes.map((node) => node.path)).toEqual(['', 'README.md', 'src', 'src/a.ts', 'src/b.ts', 'src/lib', 'src/lib/c.ts']);
    // Equal commits: more lines first.
    expect(nodes['src/a.ts']).toMatchObject({ folder: false, commits: 2, additions: 8, deletions: 6, owners: [[1, 1, 10], [0, 1, 4]] });
    expect(nodes.src).toMatchObject({ folder: true, commits: 3, additions: 20, deletions: 6 });
    expect(nodes['']).toMatchObject({ folder: true, commits: 3, additions: 21, deletions: 6, owners: [[1, 2, 21], [0, 1, 6]] });
    expect(result.deleted).toEqual({ files: 0, commits: 0, additions: 0, deletions: 0 });
  });

  it('counts a renamed file’s older changes under its name at the tip, also when the rename comes after the range', () => {
    const result = hotspots(
      [
        // Newest first: after the range, util.ts moves to lib/; in the range it was renamed from helpers.ts.
        commit(-1, [change('lib/util.ts', 0, 0, 'util.ts')], false),
        commit(0, [change('util.ts', 2, 1)]),
        commit(0, [change('util.ts', 1, 1, 'helpers.ts')]),
        commit(1, [change('helpers.ts', 20, 0)]),
      ],
      { at: 'x', exists: new Set(['lib/util.ts']), filter: compileExcludes([]) },
    );
    const nodes = byPath(result.nodes);
    expect(nodes['lib/util.ts']).toMatchObject({ commits: 3, additions: 23, deletions: 2, names: ['helpers.ts', 'util.ts'] });
    expect(nodes['util.ts']).toBeUndefined();
    expect(nodes.lib).toMatchObject({ commits: 3 });
  });

  it('keeps a file created later under a name another file had before (renames apply to older commits only)', () => {
    const result = hotspots(
      [
        commit(0, [change('a.ts', 5, 0)]), // a new a.ts
        commit(0, [change('b.ts', 0, 0, 'a.ts')]), // the old a.ts became b.ts
        commit(1, [change('a.ts', 7, 0)]), // the old a.ts
      ],
      { at: 'x', exists: new Set(['a.ts', 'b.ts']), filter: compileExcludes([]) },
    );
    const nodes = byPath(result.nodes);
    expect(nodes['a.ts']).toMatchObject({ commits: 1, additions: 5 });
    expect(nodes['b.ts']).toMatchObject({ commits: 2, additions: 7, names: ['a.ts'] });
  });

  it('leaves out files that aren’t there any more, and excluded paths', () => {
    const result = hotspots(
      [commit(0, [change('gone.ts', 0, 30)]), commit(0, [change('gone.ts', 30, 0), change('kept.ts', 1, 0), change('dist/app.js', 99, 0)]), commit(1, [change('yarn.lock', 4, 0)])],
      { at: 'x', exists: new Set(['kept.ts', 'dist/app.js', 'yarn.lock']), filter: compileExcludes(['*.lock', 'dist/']) },
    );
    expect(result.nodes.map((node) => node.path)).toEqual(['', 'kept.ts']);
    expect(result.deleted).toEqual({ files: 1, commits: 2, additions: 30, deletions: 30 });
    expect(byPath(result.nodes)['']).toMatchObject({ commits: 1 });
  });

  it('counts binary files and names without counts as changes without lines', () => {
    const result = hotspots([commit(0, [change('logo.png', null, null)])], { at: 'x', exists: new Set(['logo.png']), filter: compileExcludes([]) });
    expect(byPath(result.nodes)['logo.png']).toMatchObject({ commits: 1, additions: 0, deletions: 0, owners: [[0, 1, 0]] });
  });

  it('lists the top owners by commits and by lines', () => {
    // Seven people: 0–4 commit most, 6 changes the most lines in one commit.
    const commits: HotspotCommit[] = [];
    for (let author = 0; author < 5; author++) for (let n = 0; n < 3; n++) commits.push(commit(author, [change('f.ts', 1, 0)]));
    commits.push(commit(5, [change('f.ts', 1, 0)]), commit(6, [change('f.ts', 500, 0)]));
    const owners = byPath(hotspots(commits, { at: 'x', exists: new Set(['f.ts']), filter: compileExcludes([]) }).nodes)['f.ts']!.owners;
    expect(owners.map(([author]) => author)).toEqual([0, 1, 2, 3, 4, 6]);
  });
});
