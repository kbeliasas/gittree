import { cpSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { fixtureGit } from '../../../test/fixtures/build.ts';
import { HOST, json, makeTestApp, signIn, tempConfigDir, type TestApp } from '../../../test/helpers/app.ts';
import type { OpenResponse, ReposResponse } from '../../shared/api.ts';
import { repoIdFor } from '../repos/repo.ts';
import { CONFIG_FILE } from '../settings/settings.ts';

const fixtures = inject('fixtures');
const { repos } = fixtures;
const fixtureCount = Object.keys(repos).length;

let t: TestApp;
let cookie: string;
let configDir: string;

const call = (app: TestApp, cookieValue: string, method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) =>
  app.app.inject({ method, url, payload, headers: { host: HOST, cookie: cookieValue } });
const get = (url: string) => call(t, cookie, 'GET', url);
const post = (url: string, payload?: object) => call(t, cookie, 'POST', url, payload);

beforeAll(async () => {
  configDir = tempConfigDir();
  writeFileSync(join(configDir, CONFIG_FILE), JSON.stringify({ scanRoots: [fixtures.root, '~/no-such-folder'] }));
  t = await makeTestApp([], { configDir });
  cookie = await signIn(t);
});
afterAll(() => t.app.close());

describe('repositories', () => {
  it('opens a typed path: the repository it is in, which becomes recent', async () => {
    const linear = await post('/api/repos', { path: repos.linear.dir });
    expect(linear.statusCode).toBe(200);
    expect(json<OpenResponse>(linear)).toEqual({
      kind: 'repo',
      repo: { id: repoIdFor(repos.linear.dir), name: 'linear', path: repos.linear.dir, bare: false },
    });
    // A folder inside a repository opens that repository.
    const merges = json<OpenResponse>(await post('/api/repos', { path: join(repos.merges.dir, '.git') }));
    expect(merges).toMatchObject({ kind: 'repo', repo: { name: 'merges' } });
  });

  it('lists the recent repositories, newest first, then the scan roots’ others by name', async () => {
    const list = json<ReposResponse>(await get('/api/repos'));
    expect(list.recent).toEqual([
      { id: repoIdFor(repos.merges.dir), name: 'merges', path: repos.merges.dir, openedAt: expect.any(Number), missing: false },
      { id: repoIdFor(repos.linear.dir), name: 'linear', path: repos.linear.dir, openedAt: expect.any(Number), missing: false },
    ]);
    expect(list.found).toHaveLength(fixtureCount - 2);
    expect(list.found.map((entry) => entry.name)).toEqual([...list.found.map((entry) => entry.name)].sort((a, b) => a.localeCompare(b)));
    expect(list.found).toContainEqual({ id: repoIdFor(repos.branchesOrigin.dir), name: 'branches-origin', path: repos.branchesOrigin.dir, openedAt: null, missing: false });
    expect(list.scan).toEqual({
      scannedAt: expect.any(Number),
      roots: [
        { path: fixtures.root, found: fixtureCount, problem: null },
        { path: '~/no-such-folder', found: 0, problem: 'not found' },
      ],
    });
  });

  it('reaches listed repositories by id, also from a server started later', async () => {
    const later = await makeTestApp([], { configDir });
    const laterCookie = await signIn(later);
    const info = (id: string) => call(later, laterCookie, 'GET', `/api/repos/${id}`);
    expect((await info(repoIdFor(repos.linear.dir))).statusCode).toBe(200); // recent
    expect((await info(repoIdFor(repos.people.dir))).statusCode).toBe(200); // in a scan root
    expect((await info(repoIdFor('/somewhere/else'))).statusCode).toBe(404); // neither
    await later.app.close();
  });

  it('says what a folder that is not a repository holds', async () => {
    expect(json<OpenResponse>(await post('/api/repos', { path: fixtures.root }))).toEqual({
      kind: 'folder',
      path: fixtures.root,
      found: fixtureCount,
      scanRoot: true,
    });
    const empty = realpathSync(mkdtempSync(join(inject('scratch'), 'empty-')));
    expect(json<OpenResponse>(await post('/api/repos', { path: empty }))).toEqual({ kind: 'folder', path: empty, found: 0, scanRoot: false });
  });

  it("doesn't search the home folder or a disk's root unasked", async () => {
    const home = realpathSync(mkdtempSync(join(inject('scratch'), 'home-')));
    const app = await makeTestApp([], { home });
    const homeCookie = await signIn(app);
    const open = (path: string) => call(app, homeCookie, 'POST', '/api/repos', { path });
    expect(json<OpenResponse>(await open('~'))).toEqual({ kind: 'folder', path: home, found: null, scanRoot: false });
    expect(json<OpenResponse>(await open('/'))).toMatchObject({ kind: 'folder', path: '/', found: null });
    await app.app.close();
  });

  it('answers a path that is not there, or not a folder, with 400', async () => {
    const missing = await post('/api/repos', { path: join(fixtures.root, 'nope') });
    expect(missing.statusCode).toBe(400);
    expect(json(missing)).toMatchObject({ error: 'path_not_found' });
    const file = await post('/api/repos', { path: join(repos.linear.dir, 'README.md') });
    expect(json(file)).toMatchObject({ error: 'not_a_directory' });
    expect((await post('/api/repos', { path: '  ' })).statusCode).toBe(400);
  });

  it('moves an opened repository to the top of Recent, and takes one off', async () => {
    const people = repoIdFor(repos.people.dir);
    expect((await post(`/api/repos/${people}/open`)).statusCode).toBe(204);
    expect(json<ReposResponse>(await get('/api/repos')).recent[0]?.name).toBe('people');

    const removed = await call(t, cookie, 'DELETE', `/api/recents/${people}`);
    expect(removed.statusCode).toBe(204);
    const list = json<ReposResponse>(await get('/api/repos'));
    expect(list.recent.map((entry) => entry.name)).toEqual(['merges', 'linear']);
    expect(list.found.map((entry) => entry.name)).toContain('people'); // still in the scan root
    expect((await call(t, cookie, 'DELETE', `/api/recents/${people}`)).statusCode).toBe(404);
    expect((await post(`/api/repos/${repoIdFor('/somewhere/else')}/open`)).statusCode).toBe(404);
  });

  it('marks recent repositories whose folder is gone', async () => {
    const dir = realpathSync(mkdtempSync(join(inject('scratch'), 'gone-')));
    const app = await makeTestApp([], { configDir: tempConfigDir() });
    const goneCookie = await signIn(app);
    fixtureGit(fixtures, dir, ['init', '-q']);
    await call(app, goneCookie, 'POST', '/api/repos', { path: dir });
    rmSync(dir, { recursive: true, force: true });
    expect(json<ReposResponse>(await call(app, goneCookie, 'GET', '/api/repos')).recent).toEqual([
      expect.objectContaining({ path: dir, missing: true }),
    ]);
    await app.app.close();
  });

  it('answers 410 repo_missing for a repository whose folder went away, and works again once it is back', async () => {
    const dir = join(realpathSync(mkdtempSync(join(inject('scratch'), 'moved-'))), 'linear');
    cpSync(repos.linear.dir, dir, { recursive: true });
    const app = await makeTestApp([dir], { configDir: tempConfigDir() });
    const movedCookie = await signIn(app);
    const id = repoIdFor(dir);
    const ask = (path: string) => call(app, movedCookie, 'GET', `/api/repos/${id}${path}`);
    expect((await ask('')).statusCode).toBe(200);

    renameSync(dir, `${dir}-moved`);
    for (const path of ['', '/graph', '/snapshot', `/commits/${repos.linear.shas.head}`]) {
      const response = await ask(path);
      expect(response.statusCode, path).toBe(410);
      expect(json(response), path).toEqual({ error: 'repo_missing', message: `The repository isn’t at ${dir} any more: it was moved or deleted.`, path: dir });
    }
    renameSync(`${dir}-moved`, dir);
    expect((await ask('/graph')).statusCode).toBe(200);

    // Only its git directory gone.
    renameSync(join(dir, '.git'), join(dir, '.git-gone'));
    expect((await ask('')).statusCode).toBe(410);
    await app.app.close();
  });

  it('answers 410 repo_missing, not 404, for a recent repository whose folder is gone', async () => {
    const dir = realpathSync(mkdtempSync(join(inject('scratch'), 'gone-recent-')));
    const config = tempConfigDir();
    fixtureGit(fixtures, dir, ['init', '-q']);
    // Recorded by another gittree; this one has never opened it.
    const before = await makeTestApp([], { configDir: config });
    await call(before, await signIn(before), 'POST', '/api/repos', { path: dir });
    await before.app.close();
    rmSync(dir, { recursive: true, force: true });

    const app = await makeTestApp([], { configDir: config });
    const response = await call(app, await signIn(app), 'GET', `/api/repos/${repoIdFor(dir)}`);
    expect(response.statusCode).toBe(410);
    expect(json(response)).toMatchObject({ error: 'repo_missing', path: dir });
    await app.app.close();
  });

  it('scans again on request', async () => {
    const root = realpathSync(mkdtempSync(join(inject('scratch'), 'root-')));
    const config = tempConfigDir();
    writeFileSync(join(config, CONFIG_FILE), JSON.stringify({ scanRoots: [root] }));
    const app = await makeTestApp([], { configDir: config });
    const scanCookie = await signIn(app);
    expect(json<ReposResponse>(await call(app, scanCookie, 'GET', '/api/repos')).found).toEqual([]);
    mkdirSync(join(root, 'new-repo', '.git'), { recursive: true });
    expect(json<ReposResponse>(await call(app, scanCookie, 'GET', '/api/repos')).found).toEqual([]); // kept
    const rescanned = json<ReposResponse>(await call(app, scanCookie, 'POST', '/api/scan'));
    expect(rescanned.found.map((entry) => entry.name)).toEqual(['new-repo']);
    await app.app.close();
  });
});
