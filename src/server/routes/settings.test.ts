import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { HOST, json, makeTestApp, signIn, tempConfigDir, type TestApp } from '../../../test/helpers/app.ts';
import { DEFAULT_EXCLUDED_PATHS, type ReposResponse, type SettingsResponse } from '../../shared/api.ts';
import { CONFIG_FILE } from '../settings/settings.ts';

const fixtures = inject('fixtures');
let t: TestApp;
let cookie: string;
let configDir: string;
const root = realpathSync(mkdtempSync(join(inject('scratch'), 'settings-root-')));
mkdirSync(join(root, 'one', '.git'), { recursive: true });

const STALENESS = { agingAfterDays: 30, staleAfterDays: 90 };
const STATS = { excludedPaths: [...DEFAULT_EXCLUDED_PATHS] };
const call = (method: 'GET' | 'PUT' | 'POST', url: string, payload?: object) =>
  t.app.inject({ method, url, payload, headers: { host: HOST, cookie } });

beforeAll(async () => {
  configDir = tempConfigDir();
  writeFileSync(join(configDir, CONFIG_FILE), JSON.stringify({ theme: 'dark', jira: { baseUrl: 'https://jira.example.com' } }));
  t = await makeTestApp([], { configDir });
  cookie = await signIn(t);
});
afterAll(() => t.app.close());

describe('settings', () => {
  it('GET /api/settings reads the file with its revision', async () => {
    expect(json<SettingsResponse>(await call('GET', '/api/settings'))).toEqual({
      path: join(configDir, CONFIG_FILE),
      revision: expect.stringMatching(/^[0-9a-f]{16}$/),
      jira: { baseUrl: 'https://jira.example.com', projectKeys: [] },
      scanRoots: [],
      staleness: { agingAfterDays: 30, staleAfterDays: 90 },
      stats: { excludedPaths: [...DEFAULT_EXCLUDED_PATHS] },
      problems: [],
    });
  });

  it('PUT /api/settings saves, and changed scan roots are scanned again', async () => {
    expect(json<ReposResponse>(await call('GET', '/api/repos')).found).toEqual([]);
    const { revision } = json<SettingsResponse>(await call('GET', '/api/settings'));
    const saved = await call('PUT', '/api/settings', { revision, jira: { baseUrl: '', projectKeys: ['shop'] }, scanRoots: [root], staleness: STALENESS, stats: STATS });
    expect(saved.statusCode).toBe(200);
    expect(json<SettingsResponse>(saved)).toMatchObject({ jira: { baseUrl: null, projectKeys: ['SHOP'] }, scanRoots: [root] });
    expect(JSON.parse(readFileSync(join(configDir, CONFIG_FILE), 'utf8'))).toEqual({ theme: 'dark', jira: { projectKeys: ['SHOP'] }, scanRoots: [root] });
    expect(json<ReposResponse>(await call('GET', '/api/repos')).found.map((entry) => entry.name)).toEqual(['one']);
  });

  it('answers invalid values with a message per field', async () => {
    const { revision } = json<SettingsResponse>(await call('GET', '/api/settings'));
    const response = await call('PUT', '/api/settings', {
      revision,
      jira: { baseUrl: 'nope', projectKeys: [] },
      scanRoots: ['~/surely-not-there'],
      staleness: { agingAfterDays: 30, staleAfterDays: 'x' },
      stats: { excludedPaths: ['!x'] },
    });
    expect(response.statusCode).toBe(400);
    expect(json(response)).toEqual({
      error: 'invalid_settings',
      message: expect.any(String),
      fields: {
        'jira.baseUrl': expect.any(String),
        'scanRoots.0': 'There is no folder ~/surely-not-there.',
        'staleness.staleAfterDays': expect.stringContaining('whole number'),
        'stats.excludedPaths': expect.stringContaining('!x starts with'),
      },
    });
  });

  it('refuses to save over changes made to the file meanwhile', async () => {
    const { revision } = json<SettingsResponse>(await call('GET', '/api/settings'));
    writeFileSync(join(configDir, CONFIG_FILE), JSON.stringify({ theme: 'light' }));
    const response = await call('PUT', '/api/settings', { revision, jira: { baseUrl: null, projectKeys: [] }, scanRoots: [], staleness: STALENESS, stats: STATS });
    expect(response.statusCode).toBe(409);
    expect(json(response)).toMatchObject({ error: 'settings_changed' });
  });

  it('POST /api/settings/scan-roots adds a root and scans it before answering', async () => {
    const response = await call('POST', '/api/settings/scan-roots', { path: fixtures.root });
    expect(response.statusCode).toBe(200);
    expect(json<SettingsResponse>(response).scanRoots).toEqual([fixtures.root]);
    const list = json<ReposResponse>(await call('GET', '/api/repos'));
    expect(list.found).toHaveLength(Object.keys(fixtures.repos).length);
    expect((await call('POST', '/api/settings/scan-roots', { path: join(root, 'missing') })).statusCode).toBe(400);
  });
});

describe('a settings folder that is new', () => {
  it('is created on the first save', async () => {
    const dir = join(tempConfigDir(), 'nested', 'gittree');
    const app = await makeTestApp([], { configDir: dir });
    const appCookie = await signIn(app);
    const response = await app.app.inject({
      method: 'PUT',
      url: '/api/settings',
      payload: { revision: 'none', jira: { baseUrl: 'https://acme.atlassian.net', projectKeys: [] }, scanRoots: [], staleness: STALENESS, stats: STATS },
      headers: { host: HOST, cookie: appCookie },
    });
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(readFileSync(join(dir, CONFIG_FILE), 'utf8'))).toEqual({ jira: { baseUrl: 'https://acme.atlassian.net' } });
    await app.app.close();
  });
});
