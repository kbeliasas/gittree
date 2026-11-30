import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, inject, it } from 'vitest';

import { suggestFolders } from './suggest.ts';

const home = realpathSync(mkdtempSync(join(inject('scratch'), 'suggest-')));
mkdirSync(join(home, 'code', 'shop', '.git'), { recursive: true });
mkdirSync(join(home, 'code', 'Scratch'));
mkdirSync(join(home, 'code', '.hidden'));
writeFileSync(join(home, 'code', 'notes.txt'), '');
symlinkSync(join(home, 'code', 'shop'), join(home, 'code', 'link'));
symlinkSync(join(home, 'code', 'notes.txt'), join(home, 'code', 'link-to-file'));

describe('suggestFolders', () => {
  it('completes the last part of a path, ignoring case: folders only, repositories marked', async () => {
    expect(await suggestFolders('~/code/s', home)).toEqual([
      { name: 'Scratch', path: '~/code/Scratch', repo: false },
      { name: 'shop', path: '~/code/shop', repo: true },
    ]);
  });

  it("lists a folder's folders after a slash, hidden ones once their dot is typed", async () => {
    expect((await suggestFolders(`${home}/code/`, home)).map((dir) => dir.path)).toEqual([
      `${home}/code/link`,
      `${home}/code/Scratch`,
      `${home}/code/shop`,
    ]);
    expect((await suggestFolders('~/code/.', home)).map((dir) => dir.name)).toEqual(['.hidden']);
  });

  it("doesn't look inside the home folder's own folders (macOS would ask about Documents and the like)", async () => {
    expect(await suggestFolders('~/', home)).toEqual([{ name: 'code', path: '~/code', repo: false }]);
  });

  it('suggests nothing for text that is not a full path, or a folder that is not there', async () => {
    expect(await suggestFolders('code', home)).toEqual([]);
    expect(await suggestFolders('~', home)).toEqual([]);
    expect(await suggestFolders('~/missing/', home)).toEqual([]);
  });
});
