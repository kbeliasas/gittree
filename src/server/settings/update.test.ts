import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, inject, it } from 'vitest';

import { DEFAULT_EXCLUDED_PATHS, type SettingsUpdate } from '../../shared/api.ts';
import { CONFIG_FILE, readSettings } from './settings.ts';
import { addScanRoot, saveSettings } from './update.ts';

const root = realpathSync(mkdtempSync(join(inject('scratch'), 'update-')));
const home = join(root, 'home');
mkdirSync(join(home, 'code'), { recursive: true });
mkdirSync(join(home, 'work'));
writeFileSync(join(home, 'notes.txt'), 'not a folder');

let n = 0;
/** A fresh config folder holding `content` as config.json (or nothing). */
function folder(content?: string): string {
  const dir = join(root, `config-${n++}`);
  mkdirSync(dir);
  if (content !== undefined) writeFileSync(join(dir, CONFIG_FILE), content);
  return dir;
}
const fileOf = (dir: string) => readFileSync(join(dir, CONFIG_FILE), 'utf8');
const update = (revision: string, patch: Partial<Omit<SettingsUpdate, 'revision'>> = {}): SettingsUpdate => ({
  revision,
  jira: { baseUrl: null, projectKeys: [] },
  scanRoots: [],
  staleness: { agingAfterDays: 30, staleAfterDays: 90 },
  stats: { excludedPaths: [...DEFAULT_EXCLUDED_PATHS] },
  ...patch,
});

describe('saveSettings', () => {
  it('writes what the Settings view edits and keeps everything else in the file', async () => {
    const dir = folder(JSON.stringify({ theme: 'dark', jira: { baseUrl: 'https://old.example', extra: 1 }, scanRoots: ['~/old'] }));
    const before = await readSettings(dir);
    const saved = await saveSettings(
      dir,
      update(before.revision, {
        jira: { baseUrl: ' https://acme.atlassian.net/ ', projectKeys: ['shop', ' OPS ', 'shop', ''] },
        scanRoots: ['~/code/', join(home, 'work'), `${home}/code`],
      }),
      home,
    );
    expect(saved).toMatchObject({ jira: { baseUrl: 'https://acme.atlassian.net', projectKeys: ['SHOP', 'OPS'] }, scanRoots: ['~/code', join(home, 'work')], problems: [] });
    expect(saved.revision).not.toBe(before.revision);
    expect(JSON.parse(fileOf(dir))).toEqual({
      theme: 'dark',
      jira: { baseUrl: 'https://acme.atlassian.net', extra: 1, projectKeys: ['SHOP', 'OPS'] },
      scanRoots: ['~/code', join(home, 'work')],
    });
  });

  it('creates the file and its folder, and leaves out what is empty', async () => {
    const dir = join(root, 'fresh', 'gittree');
    await saveSettings(dir, update('none', { scanRoots: ['~/code'] }), home);
    expect(fileOf(dir)).toBe('{\n  "scanRoots": [\n    "~/code"\n  ]\n}\n');
  });

  it('removes settings that were cleared', async () => {
    const dir = folder(JSON.stringify({ jira: { baseUrl: 'https://x.example', projectKeys: ['SHOP'] }, scanRoots: ['~/code'], theme: 'dark' }));
    await saveSettings(dir, update((await readSettings(dir)).revision), home);
    expect(JSON.parse(fileOf(dir))).toEqual({ theme: 'dark' });
  });

  it('writes excluded paths that differ from the defaults, and removes them when they are back', async () => {
    const dir = folder(JSON.stringify({ stats: { note: 'mine' } }));
    let saved = await saveSettings(dir, update((await readSettings(dir)).revision, { stats: { excludedPaths: [' *.lock', '', 'dist/', '*.lock'] } }), home);
    expect(saved.stats).toEqual({ excludedPaths: ['*.lock', 'dist/'] });
    expect(JSON.parse(fileOf(dir))).toEqual({ stats: { note: 'mine', excludedPaths: ['*.lock', 'dist/'] } });
    saved = await saveSettings(dir, update(saved.revision, { stats: { excludedPaths: [] } }), home);
    expect(saved.stats).toEqual({ excludedPaths: [] });
    expect(JSON.parse(fileOf(dir))).toEqual({ stats: { note: 'mine', excludedPaths: [] } });
    saved = await saveSettings(dir, update(saved.revision), home);
    expect(saved.stats).toEqual({ excludedPaths: [...DEFAULT_EXCLUDED_PATHS] });
    expect(JSON.parse(fileOf(dir))).toEqual({ stats: { note: 'mine' } });
  });

  it('refuses excluded paths it can’t use, naming each', async () => {
    const dir = folder();
    await expect(saveSettings(dir, update('none', { stats: { excludedPaths: ['ok/', '!keep', '#note'] } }), home)).rejects.toMatchObject({
      code: 'invalid_settings',
      fields: { 'stats.excludedPaths': expect.stringMatching(/^!keep starts with “!”.*; #note starts with “#”.*\.$/) },
    });
    await expect(
      saveSettings(dir, update('none', { stats: { excludedPaths: Array.from({ length: 101 }, (_, i) => `p${i}`) } }), home),
    ).rejects.toMatchObject({ fields: { 'stats.excludedPaths': 'Use at most 100 patterns.' } });
  });

  it('writes staleness thresholds that differ from the defaults, and removes them when they are back', async () => {
    const dir = folder(JSON.stringify({ staleness: { agingAfterDays: 10, note: 'mine' } }));
    const saved = await saveSettings(dir, update((await readSettings(dir)).revision, { staleness: { agingAfterDays: '45', staleAfterDays: 90 } }), home);
    expect(saved.staleness).toEqual({ agingAfterDays: 45, staleAfterDays: 90 });
    expect(JSON.parse(fileOf(dir))).toEqual({ staleness: { agingAfterDays: 45, note: 'mine' } });

    await saveSettings(dir, update(saved.revision), home);
    expect(JSON.parse(fileOf(dir))).toEqual({ staleness: { note: 'mine' } });
  });

  it('checks staleness thresholds: whole days, aging before stale', async () => {
    const dir = folder('{}');
    const revision = (await readSettings(dir)).revision;
    await expect(saveSettings(dir, update(revision, { staleness: { agingAfterDays: 'soon', staleAfterDays: 0 } }), home)).rejects.toMatchObject({
      fields: { 'staleness.agingAfterDays': expect.stringContaining('whole number'), 'staleness.staleAfterDays': expect.stringContaining('whole number') },
    });
    await expect(saveSettings(dir, update(revision, { staleness: { agingAfterDays: 2.5, staleAfterDays: 4000 } }), home)).rejects.toMatchObject({
      fields: { 'staleness.agingAfterDays': expect.any(String), 'staleness.staleAfterDays': expect.any(String) },
    });
    await expect(saveSettings(dir, update(revision, { staleness: { agingAfterDays: 60, staleAfterDays: 60 } }), home)).rejects.toMatchObject({
      fields: { 'staleness.staleAfterDays': 'Make it more than the 60 days after which a branch is aging.' },
    });
    expect(fileOf(dir)).toBe('{}');
  });

  it('reports every invalid field and writes nothing', async () => {
    const text = JSON.stringify({ theme: 'dark' });
    const dir = folder(text);
    const revision = (await readSettings(dir)).revision;
    const saving = saveSettings(
      dir,
      update(revision, { jira: { baseUrl: 'ftp://jira.example', projectKeys: ['1BAD', 'OK'] }, scanRoots: ['relative/path', '~/missing', '~/notes.txt', '~/code'] }),
      home,
    );
    await expect(saving).rejects.toMatchObject({
      statusCode: 400,
      code: 'invalid_settings',
      fields: {
        'jira.baseUrl': expect.stringContaining('http(s)'),
        'jira.projectKeys': expect.stringContaining('1BAD'),
        'scanRoots.0': expect.stringContaining('full path'),
        'scanRoots.1': 'There is no folder ~/missing.',
        'scanRoots.2': '~/notes.txt isn\'t a folder.',
      },
    });
    expect(fileOf(dir)).toBe(text);
  });

  it('refuses to overwrite a file that changed since it was read', async () => {
    const dir = folder('{}');
    const revision = (await readSettings(dir)).revision;
    writeFileSync(join(dir, CONFIG_FILE), '{ "theme": "dark" }');
    await expect(saveSettings(dir, update(revision), home)).rejects.toMatchObject({ statusCode: 409, code: 'settings_changed' });
    expect(fileOf(dir)).toBe('{ "theme": "dark" }');
  });

  it("says so when the file can't be written", async () => {
    const dir = folder('{}');
    chmodSync(dir, 0o500);
    try {
      await expect(saveSettings(dir, update((await readSettings(dir)).revision), home)).rejects.toMatchObject({
        statusCode: 500,
        code: 'config_unwritable',
        message: expect.stringContaining('(EACCES)'),
      });
    } finally {
      chmodSync(dir, 0o700);
    }
  });

  it('refuses to overwrite a file that is not a JSON object', async () => {
    const dir = folder('{ "jira": ');
    const revision = (await readSettings(dir)).revision;
    await expect(saveSettings(dir, update(revision), home)).rejects.toMatchObject({ statusCode: 409, code: 'config_invalid' });
    expect(fileOf(dir)).toBe('{ "jira": ');
  });
});

describe('addScanRoot', () => {
  it('adds a folder once, written with ~ under the home folder, and keeps the rest of the file', async () => {
    const dir = folder(JSON.stringify({ jira: { baseUrl: 'https://x.example' } }));
    expect((await addScanRoot(dir, join(home, 'code'), home)).scanRoots).toEqual(['~/code']);
    expect((await addScanRoot(dir, '~/code/', home)).scanRoots).toEqual(['~/code']);
    expect((await addScanRoot(dir, '/', home)).scanRoots).toEqual(['~/code', '/']);
    expect(JSON.parse(fileOf(dir))).toEqual({ jira: { baseUrl: 'https://x.example' }, scanRoots: ['~/code', '/'] });
  });

  it('refuses a folder that is not there', async () => {
    await expect(addScanRoot(folder(), '~/missing', home)).rejects.toMatchObject({ statusCode: 400, code: 'invalid_scan_root' });
  });
});
