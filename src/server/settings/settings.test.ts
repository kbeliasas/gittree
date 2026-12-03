import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { DEFAULT_EXCLUDED_PATHS } from '../../shared/api.ts';
import { CONFIG_FILE, defaultConfigDir, readSettings } from './settings.ts';

const root = mkdtempSync(join(tmpdir(), 'gittree-settings-'));
let n = 0;
/** A fresh config folder holding `content` as config.json (or nothing). */
function folder(content?: string): string {
  const dir = join(root, String(n++));
  mkdirSync(dir);
  if (content !== undefined) writeFileSync(join(dir, CONFIG_FILE), content);
  return dir;
}
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('defaultConfigDir', () => {
  it('follows XDG_CONFIG_HOME, else ~/.config, always as a full path', () => {
    expect(defaultConfigDir({ XDG_CONFIG_HOME: '/x/config' })).toBe('/x/config/gittree');
    expect(defaultConfigDir({})).toBe(join(homedir(), '.config', 'gittree'));
    expect(defaultConfigDir({ XDG_CONFIG_HOME: 'rel/config' })).toBe(join(process.cwd(), 'rel', 'config', 'gittree'));
  });
});

describe('readSettings', () => {
  it('uses defaults when there is no config file', async () => {
    const dir = folder();
    expect(await readSettings(dir)).toEqual({
      path: join(dir, CONFIG_FILE),
      revision: 'none',
      jira: { baseUrl: null, projectKeys: [] },
      scanRoots: [],
      staleness: { agingAfterDays: 30, staleAfterDays: 90 },
      stats: { excludedPaths: [...DEFAULT_EXCLUDED_PATHS] },
      problems: [],
    });
  });

  it('reads excluded paths, skipping the ones it can’t use; an empty list excludes nothing', async () => {
    const read = async (stats: unknown) => readSettings(folder(JSON.stringify({ stats })));
    expect((await read({ excludedPaths: [' *.lock ', 'dist/', '*.lock', ''] })).stats).toEqual({ excludedPaths: ['*.lock', 'dist/'] });
    expect((await read({ excludedPaths: [] })).stats).toEqual({ excludedPaths: [] });
    expect((await read({})).stats).toEqual({ excludedPaths: [...DEFAULT_EXCLUDED_PATHS] });
    const invalid = await read({ excludedPaths: ['!keep.lock', 3, 'docs/'] });
    expect(invalid.stats).toEqual({ excludedPaths: ['docs/'] });
    expect(invalid.problems).toEqual([expect.stringContaining('"!keep.lock"'), expect.stringContaining('3: it isn’t text')]);
    expect((await read({ excludedPaths: 'dist/' })).problems).toEqual([expect.stringContaining('should be a list')]);
    expect((await read([])).problems).toEqual([expect.stringContaining('"stats" should be an object')]);
  });

  it('reads staleness thresholds, keeping the defaults for what is invalid', async () => {
    expect((await readSettings(folder(JSON.stringify({ staleness: { agingAfterDays: 14 } })))).staleness).toEqual({ agingAfterDays: 14, staleAfterDays: 90 });
    expect((await readSettings(folder(JSON.stringify({ staleness: { agingAfterDays: '7', staleAfterDays: 30 } })))).staleness).toEqual({
      agingAfterDays: 7,
      staleAfterDays: 30,
    });
    const invalid = await readSettings(folder(JSON.stringify({ staleness: { agingAfterDays: -1, staleAfterDays: 'old' } })));
    expect(invalid.staleness).toEqual({ agingAfterDays: 30, staleAfterDays: 90 });
    expect(invalid.problems).toEqual([expect.stringContaining('"staleness.agingAfterDays"'), expect.stringContaining('"staleness.staleAfterDays"')]);
    const reversed = await readSettings(folder(JSON.stringify({ staleness: { agingAfterDays: 100 } })));
    expect(reversed.staleness).toEqual({ agingAfterDays: 30, staleAfterDays: 90 });
    expect(reversed.problems).toEqual([expect.stringContaining('less than')]);
    expect((await readSettings(folder(JSON.stringify({ staleness: 90 })))).problems).toEqual([expect.stringContaining('"staleness" should be an object')]);
  });

  it('names each version of the file with a revision', async () => {
    const a = await readSettings(folder('{}'));
    const b = await readSettings(folder('{ }'));
    expect(a.revision).toMatch(/^[0-9a-f]{16}$/);
    expect(b.revision).not.toBe(a.revision);
    expect((await readSettings(folder('{}'))).revision).toBe(a.revision);
  });

  it('reads scan roots: full paths or ~, without trailing slashes, each once', async () => {
    const dir = folder(JSON.stringify({ scanRoots: ['~/code/', '/work', '~/code', 'relative', 7, '~'] }));
    const settings = await readSettings(dir);
    expect(settings.scanRoots).toEqual(['~/code', '/work', '~']);
    expect(settings.problems).toEqual(['Ignored scan roots that aren\'t full paths: "relative", 7.']);
    expect((await readSettings(folder(JSON.stringify({ scanRoots: '~/code' })))).problems).toEqual([
      expect.stringMatching(/"scanRoots" should be a list/),
    ]);
  });

  it('reads the Jira base URL and project keys', async () => {
    const dir = folder(JSON.stringify({ jira: { baseUrl: 'https://acme.atlassian.net/', projectKeys: ['SHOP', 'ops', 'SHOP'] } }));
    expect(await readSettings(dir)).toMatchObject({
      jira: { baseUrl: 'https://acme.atlassian.net', projectKeys: ['SHOP', 'OPS'] },
      problems: [],
    });
  });

  it('accepts keys as one comma-separated string, and settings it does not know yet', async () => {
    const dir = folder(JSON.stringify({ theme: 'dark', jira: { projectKeys: 'SHOP, OPS' } }));
    expect(await readSettings(dir)).toMatchObject({ jira: { baseUrl: null, projectKeys: ['SHOP', 'OPS'] }, problems: [] });
  });

  it('reports what it could not use and keeps the rest', async () => {
    const dir = folder(JSON.stringify({ jira: { baseUrl: 'javascript:alert(1)', projectKeys: ['SHOP', '1BAD', 'X', 7] } }));
    const settings = await readSettings(dir);
    expect(settings.jira).toEqual({ baseUrl: null, projectKeys: ['SHOP'] });
    expect(settings.problems).toEqual([
      expect.stringContaining('"jira.baseUrl" should be an http(s) URL'),
      'Ignored invalid Jira project keys: "1BAD", "X", 7.',
    ]);
  });

  it('refuses base URLs with credentials', async () => {
    const dir = folder(JSON.stringify({ jira: { baseUrl: 'https://me:secret@acme.atlassian.net' } }));
    expect((await readSettings(dir)).jira.baseUrl).toBeNull();
  });

  it('reports invalid JSON and a non-object file', async () => {
    expect((await readSettings(folder('{ "jira": '))).problems).toEqual([expect.stringMatching(/^The file isn't valid JSON/)]);
    expect((await readSettings(folder('[]'))).problems).toEqual(['The file should contain a JSON object.']);
    expect((await readSettings(folder('{ "jira": "SHOP" }'))).problems).toEqual([expect.stringMatching(/"jira" should be an object/)]);
  });
});
