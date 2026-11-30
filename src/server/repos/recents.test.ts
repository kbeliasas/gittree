import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, inject, it } from 'vitest';

import { RECENT_LIMIT } from '../../shared/api.ts';
import { Recents, RECENTS_FILE } from './recents.ts';

const folder = () => mkdtempSync(join(inject('scratch'), 'recents-'));

describe('Recents', () => {
  it('keeps the last 20, newest first, each path once', async () => {
    const recents = new Recents(folder());
    for (let i = 0; i < 25; i++) await recents.touch(`/repos/${i}`, 1_000 + i);
    await recents.touch('/repos/10', 2_000);

    const list = await recents.list();
    expect(list).toHaveLength(RECENT_LIMIT);
    expect(list.slice(0, 3)).toEqual([
      { path: '/repos/10', openedAt: 2_000 },
      { path: '/repos/24', openedAt: 1_024 },
      { path: '/repos/23', openedAt: 1_023 },
    ]);
    expect(list.filter((recent) => recent.path === '/repos/10')).toHaveLength(1);
  });

  it('writes recents.json, which another reader sees at once', async () => {
    const dir = folder();
    await new Recents(dir).touch('/repos/a', 5);
    expect(JSON.parse(readFileSync(join(dir, RECENTS_FILE), 'utf8'))).toEqual({ repos: [{ path: '/repos/a', openedAt: 5 }] });
    expect(await new Recents(dir).list()).toEqual([{ path: '/repos/a', openedAt: 5 }]);
  });

  it('removes a repository', async () => {
    const recents = new Recents(folder());
    await recents.touch('/repos/a', 1);
    await recents.touch('/repos/b', 2);
    await recents.remove('/repos/a');
    expect(await recents.list()).toEqual([{ path: '/repos/b', openedAt: 2 }]);
  });

  it('reads a damaged file as empty and drops entries that make no sense', async () => {
    const dir = folder();
    const items = [{ path: 'relative', openedAt: 1 }, { path: '/ok', openedAt: 5 }, { path: '/ok', openedAt: 9 }, { path: '/bad', openedAt: 'x' }, null];
    writeFileSync(join(dir, RECENTS_FILE), JSON.stringify({ repos: items }));
    expect(await new Recents(dir).list()).toEqual([{ path: '/ok', openedAt: 5 }]);
    writeFileSync(join(dir, RECENTS_FILE), '{');
    expect(await new Recents(dir).list()).toEqual([]);
  });

  it('applies changes made at the same time one after another', async () => {
    const recents = new Recents(folder());
    await Promise.all(['/a', '/b', '/c'].map((path, i) => recents.touch(path, i)));
    expect((await recents.list()).map((recent) => recent.path).sort()).toEqual(['/a', '/b', '/c']);
  });
});
