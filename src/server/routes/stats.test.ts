import { mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { DAY, T0 } from '../../../test/fixtures/build.ts';
import { HOST, makeTestApp, signIn, tempConfigDir, type TestApp } from '../../../test/helpers/app.ts';
import { NO_LAZY_FETCH_SUPPORTED } from '../../../test/helpers/git.ts';
import { DEFAULT_EXCLUDED_PATHS, StatsEvent, type StatsPayload } from '../../shared/api.ts';
import { CONFIG_FILE } from '../settings/settings.ts';

const fixtures = inject('fixtures');
const { repos } = fixtures;
const cacheDir = realpathSync(mkdtempSync(join(inject('scratch'), 'cache-')));
const TUNING = { firstBatch: 2, batch: 3, parallel: 2 };

let t: TestApp;
let cookie: string;

beforeAll(async () => {
  const dirs = [repos.stats, repos.empty, repos.shallow, repos.partial, repos.people].map((repo) => repo.dir);
  t = await makeTestApp(
    dirs.filter((dir) => NO_LAZY_FETCH_SUPPORTED || dir !== repos.partial.dir),
    { cacheDir, statsTuning: TUNING },
  );
  cookie = await signIn(t);
});
afterAll(() => t.app.close());

const idOf = (app: TestApp, dir: string) => app.repos.find((r) => r.path === dir)!.id;

/** The stream's events, checked against the shared schema. */
async function events(dir: string, query: Record<string, string> = {}, app = t, appCookie = cookie): Promise<StatsEvent[]> {
  const response = await app.app.inject({ url: `/api/repos/${idOf(app, dir)}/stats?${new URLSearchParams(query)}`, headers: { host: HOST, cookie: appCookie } });
  expect(response.statusCode, response.body).toBe(200);
  expect(response.headers['content-type']).toBe('application/x-ndjson; charset=utf-8');
  return response.body
    .trimEnd()
    .split('\n')
    .map((line) => StatsEvent.parse(JSON.parse(line)));
}

async function stats(dir: string, query: Record<string, string> = {}): Promise<StatsPayload> {
  const last = (await events(dir, query)).at(-1);
  if (last?.type !== 'done') throw new Error(`no stats: ${JSON.stringify(last)}`);
  return last.stats;
}

/** Commits, lines added and removed per person. */
function perAuthor(payload: StatsPayload): Record<string, [number, number, number]> {
  const totals: Record<string, [number, number, number]> = {};
  payload.commits.author.forEach((author, i) => {
    const entry = (totals[payload.authors[author]!.name] ??= [0, 0, 0]);
    entry[0]++;
    entry[1] += payload.commits.additions[i]!;
    entry[2] += payload.commits.deletions[i]!;
  });
  return totals;
}

describe('GET /api/repos/:id/stats', () => {
  it('counts the default branch’s commits, merges left out and people folded by .mailmap; excluded paths count no lines', async () => {
    const all = await events(repos.stats.dir);
    // A first run counts every commit, in batches, and says so.
    expect(all.filter((event) => event.type === 'progress').map((event) => event.type === 'progress' && event.done)).toEqual([0, 2, 5, 8, 11, 14, 17]);
    const payload = (all.at(-1) as Extract<StatsEvent, { type: 'done' }>).stats;
    expect(payload).toMatchObject({
      ref: 'main',
      defaultBranch: 'main',
      since: null,
      until: null,
      history: { commits: 17, first: T0, last: T0 + 150 * DAY },
      excluded: { patterns: [...DEFAULT_EXCLUDED_PATHS], commits: 1, additions: 70, deletions: 0 },
    });
    expect(payload.contentsMissing).toBeUndefined();
    expect(perAuthor(payload)).toEqual({
      'Alice Smith': [4, 32, 0],
      'Bob Jones': [5, 23, 1],
      'Carol Nguyen': [5, 44, 0],
      'Zoë Ångström': [3, 30, 30],
    });
    expect(payload.authors.find((author) => author.name === 'Alice Smith')!.email).toBe('alice@example.com');
    // Newest first; each with the author's own UTC offset (bob's late commit: UTC-5).
    const late = payload.commits.time.indexOf(T0 + 63 * DAY + 18 * 3600);
    expect(payload.commits.tz[late]).toBe(-300);
    expect(payload.commits.time[0]).toBe(T0 + 150 * DAY);
    // The binary logo is a file without lines; the rename counts the one line it changed.
    const logo = payload.commits.time.indexOf(T0 + 5 * DAY + 3 * 3600);
    expect([payload.commits.files[logo], payload.commits.additions[logo]]).toEqual([1, 0]);
    expect(payload.refs).toEqual([
      { name: 'feature/cart', kind: 'local' },
      { name: 'feature/login', kind: 'local' },
      { name: 'feature/wip', kind: 'local' },
      { name: 'main', kind: 'local' },
      { name: 'v1.0.0', kind: 'tag' },
    ]);
  });

  it('lists hotspots under each file’s name at the tip, and the first-parent line with its merges', async () => {
    const payload = await stats(repos.stats.dir);
    const nodes = Object.fromEntries(payload.hotspots.nodes.map((node) => [node.path, node]));
    const named = (owners: Array<[number, number, number]>) => owners.map(([author, commits, lines]) => [payload.authors[author]!.name, commits, lines]);
    expect(payload.hotspots.at).toBe(repos.stats.shas.head);
    // "Add helpers" changed src/util.ts, which "Move helpers to lib" renamed.
    expect(nodes['src/lib/util.ts']).toMatchObject({ folder: false, commits: 2, additions: 21, deletions: 0, names: ['src/util.ts'] });
    expect(nodes['src/app.ts']).toMatchObject({ commits: 3, additions: 15, deletions: 0 });
    expect(named(nodes['src/app.ts']!.owners)).toEqual([
      ['Bob Jones', 2, 13],
      ['Carol Nguyen', 1, 2],
    ]);
    expect(named(nodes['src/api/login.ts']!.owners)).toEqual([['Alice Smith', 1, 6]]);
    expect(nodes['assets/logo.png']).toMatchObject({ commits: 1, additions: 0, deletions: 0 });
    // A folder counts a commit once; the lockfile update and the search file's commits change nothing listed.
    expect(nodes.src).toMatchObject({ folder: true, commits: 11 });
    expect(nodes['']).toMatchObject({ folder: true, commits: 14 });
    for (const path of ['package-lock.json', 'dist/app.js', 'dist', 'src/search.ts', 'src/util.ts']) expect(nodes[path], path).toBeUndefined();
    expect(payload.hotspots.deleted).toEqual({ files: 1, commits: 2, additions: 30, deletions: 30 });

    const habits = payload.habits!;
    expect(habits.branch).toBe('main');
    const kinds = habits.line.kind.reduce<Record<string, number>>((sum, kind) => ({ ...sum, [kind]: (sum[kind] ?? 0) + 1 }), {});
    expect(kinds).toEqual({ merge: 2, squash: 1, direct: 12 });
    expect(habits.merges).toEqual([
      { sha: repos.stats.shas['merge-cart'], time: T0 + 50 * DAY, subject: 'Merged in feature/cart (pull request #4)', branch: 'feature/cart', commits: 2, first: T0 + 40 * DAY },
      { sha: repos.stats.shas['merge-login'], time: T0 + 11 * DAY, subject: "Merge branch 'feature/login'", branch: 'feature/login', commits: 2, first: T0 + 8 * DAY },
    ]);
  });

  it('counts nothing twice: a repeated request is the stored result, another range uses the cached counts', async () => {
    expect((await events(repos.stats.dir)).map((event) => event.type)).toEqual(['done']);
    const january = await events(repos.stats.dir, { since: String(T0), until: String(T0 + 26 * DAY) });
    expect(january.map((event) => event.type)).toEqual(['done']);
    const payload = (january[0] as Extract<StatsEvent, { type: 'done' }>).stats;
    expect(payload).toMatchObject({ since: T0, until: T0 + 26 * DAY, history: { commits: 17 }, excluded: { commits: 1, additions: 64 } });
    // Ten commits; the lockfile-only one counts without lines.
    expect(payload.commits.time).toHaveLength(10);
  });

  it('covers another branch, or every ref', async () => {
    expect(perAuthor(await stats(repos.stats.dir, { ref: 'feature/wip' }))['Zoë Ångström']).toEqual([4, 35, 30]);
    const everything = await stats(repos.stats.dir, { ref: '*' });
    expect(everything).toMatchObject({ ref: null, history: { commits: 18 } });
    // Every ref: hotspots list main's files, and the habits follow main's line.
    expect(everything.hotspots.at).toBe(repos.stats.shas.head);
    expect(everything.habits?.branch).toBe('main');
    expect(everything.hotspots.nodes.find((node) => node.path === 'src/export.ts')).toBeUndefined();
    expect(everything.hotspots.deleted.files).toBe(2);
    expect(everything.commits.time).toHaveLength(18);
    expect(await stats(repos.stats.dir, { ref: 'v1.0.0' })).toMatchObject({ ref: 'v1.0.0', history: { commits: 15 } });
  });

  it('counts the excluded paths too on request', async () => {
    const payload = await stats(repos.stats.dir, { excl: '0' });
    expect(payload.excluded).toEqual({ patterns: [], commits: 0, additions: 0, deletions: 0 });
    expect(payload.commits.time).toHaveLength(17);
    expect(perAuthor(payload)['Bob Jones']).toEqual([5, 23 + 30, 1]);
  });

  it('answers 404 for a ref that isn’t there, and 400 for a range that ends before it starts', async () => {
    const id = idOf(t, repos.stats.dir);
    const missing = await t.app.inject({ url: `/api/repos/${id}/stats?ref=nope`, headers: { host: HOST, cookie } });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ error: 'ref_not_found' });
    const backwards = await t.app.inject({ url: `/api/repos/${id}/stats?since=10&until=5`, headers: { host: HOST, cookie } });
    expect(backwards.statusCode).toBe(400);
  });

  it('keeps the counts in the cache folder, where another server finds them', async () => {
    const file = join(cacheDir, 'changes', `${idOf(t, repos.stats.dir)}.json`);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ format: 1, repo: repos.stats.dir });
    const other = await makeTestApp([repos.stats.dir], { cacheDir, statsTuning: TUNING });
    try {
      const otherCookie = await signIn(other);
      // Nothing to count: every commit of every ref was counted above, and saved.
      expect((await events(repos.stats.dir, { ref: '*' }, other, otherCookie)).map((event) => event.type)).toEqual(['done']);
    } finally {
      await other.app.close();
    }
  });

  it('applies the excluded paths in config.json', async () => {
    const configDir = tempConfigDir();
    writeFileSync(join(configDir, CONFIG_FILE), JSON.stringify({ stats: { excludedPaths: ['src/api/'] } }));
    const other = await makeTestApp([repos.stats.dir], { configDir, cacheDir });
    try {
      const otherCookie = await signIn(other);
      const last = (await events(repos.stats.dir, {}, other, otherCookie)).at(-1) as Extract<StatsEvent, { type: 'done' }>;
      // Alice's API client commits and her old identity's login API commit change src/api/ only.
      expect(last.stats.excluded).toEqual({ patterns: ['src/api/'], commits: 3, additions: 24, deletions: 0 });
      expect(perAuthor(last.stats)['Alice Smith']).toEqual([4, 8, 0]);
    } finally {
      await other.app.close();
    }
  });

  it('has nothing to count in an empty repository', async () => {
    expect(await stats(repos.empty.dir)).toMatchObject({ ref: 'HEAD', history: { commits: 0, first: null, last: null }, authors: [], commits: { time: [] } });
  });

  it('leaves out what a shallow clone’s oldest commits changed', async () => {
    const payload = await stats(repos.shallow.dir);
    expect(payload.shallow).toBe(true);
    expect(Math.min(...payload.commits.files)).toBe(0);
  });

  it.skipIf(!NO_LAZY_FETCH_SUPPORTED)('counts files without lines in a partial clone, and downloads nothing', async () => {
    const payload = await stats(repos.partial.dir);
    expect(payload.contentsMissing).toBe(true);
    expect(payload.commits.additions.every((n) => n === 0) && payload.commits.deletions.every((n) => n === 0)).toBe(true);
    expect(payload.commits.files.some((n) => n > 0)).toBe(true);
  });
});
