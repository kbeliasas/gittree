import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { DAY, fixtureGit, T0 } from '../../../test/fixtures/build.ts';
import { HOST, json, makeTestApp, signIn, type TestApp } from '../../../test/helpers/app.ts';
import { NO_LAZY_FETCH_SUPPORTED } from '../../../test/helpers/git.ts';
import { BlamePayload, FileHistoryPayload, LineHistoryPayload, type ApiErrorBody } from '../../shared/api.ts';

const fixtures = inject('fixtures');
const { repos } = fixtures;

let t: TestApp;
let cookie: string;

beforeAll(async () => {
  const dirs = [repos.files, repos.conflicts, repos.partial, repos.blame, repos.submodule].map((repo) => repo.dir);
  t = await makeTestApp(dirs.filter((dir) => NO_LAZY_FETCH_SUPPORTED || dir !== repos.partial.dir));
  cookie = await signIn(t);
});
afterAll(() => t.app.close());

type Name = 'files' | 'conflicts' | 'partial' | 'blame' | 'submodule';
const idOf = (dir: string) => t.repos.find((r) => r.path === dir)!.id;
const sha = (name: Name, label: string) => repos[name].shas[label]!;

function get(name: Name, query: Record<string, string>, route = 'file-history') {
  return t.app.inject({ url: `/api/repos/${idOf(repos[name].dir)}/${route}?${new URLSearchParams(query)}`, headers: { host: HOST, cookie } });
}

/** The history at the fixture's HEAD (or another commit), checked against the shared schema. */
async function history(name: Name, path: string, at = sha(name, 'head')): Promise<FileHistoryPayload> {
  const response = await get(name, { path, at });
  expect(response.statusCode, response.body).toBe(200);
  return FileHistoryPayload.parse(json(response));
}

/** The listed commits by fixture label (by hash where they have none). */
function labels(name: Name, payload: FileHistoryPayload): string[] {
  const labelOf = new Map(Object.entries(repos[name].shas).map(([label, hash]) => [hash, label]));
  return payload.commits.map((commit) => labelOf.get(commit.sha) ?? commit.sha);
}

describe('GET /api/repos/:id/file-history — files', () => {
  it('follows a file across renames, newest first, with each change and its line counts', async () => {
    const login = await history('files', 'src/api/login.ts');
    expect(login).toMatchObject({ at: sha('files', 'head'), path: 'src/api/login.ts', kind: 'file', followed: true });
    expect(login).not.toHaveProperty('contentsMissing');
    expect(labels('files', login)).toEqual(['head', 'rename', 'root']);
    const [edit, rename, added] = login.commits;
    expect(edit).toMatchObject({ path: 'src/api/login.ts', status: 'modified', additions: expect.any(Number), subject: 'Edit login and data' });
    expect(edit!.additions! + edit!.deletions!).toBeGreaterThan(0);
    expect(rename).toMatchObject({ path: 'src/api/login.ts', status: 'renamed', oldPath: 'src/auth.ts', similarity: expect.any(Number) });
    expect(added).toMatchObject({ path: 'src/auth.ts', status: 'added', author: { name: 'Bob Jones', email: 'bob@example.com' }, parents: [] });
    expect(added!.deletions).toBe(0);
  });

  it('stops at the given commit', async () => {
    expect(labels('files', await history('files', 'src/api/login.ts', sha('files', 'rename')))).toEqual(['rename', 'root']);
  });

  it('lists a deleted file, including where it came from, and says it is missing', async () => {
    const format = await history('files', 'legacy/format.js');
    expect(format.kind).toBe('missing');
    expect(labels('files', format)).toEqual(['delete', 'move', 'root']);
    expect(format.commits.map((c) => [c.status, c.path, c.oldPath])).toEqual([
      ['deleted', 'legacy/format.js', undefined],
      ['renamed', 'legacy/format.js', 'old/format.js'],
      ['added', 'old/format.js', undefined],
    ]);
  });

  it('calls binary files binary, and tells symlinks and odd names apart', async () => {
    const logo = await history('files', 'assets/logo.png');
    expect(labels('files', logo)).toEqual(['binary', 'root']);
    expect(logo.commits[0]).toMatchObject({ binary: true, additions: null, deletions: null });

    expect(await history('files', 'docs/readme-link.md')).toMatchObject({ kind: 'symlink', commits: [{ status: 'added' }] });
    for (const odd of ['odd/new\nline.txt', 'odd/tab\there.txt', 'odd/-leading-dash.md', 'src/日本語/ファイル.ts', 'with space/file name.txt']) {
      expect(await history('files', odd), JSON.stringify(odd)).toMatchObject({ kind: 'file', commits: [{ path: odd, status: 'added' }] });
    }
  });

  it('lists merges only where the file differs from every parent', async () => {
    // The merge resolved a conflict in retry.ts, merged limits.ts from both sides and edited NOTES.md itself.
    const retry = await history('conflicts', 'src/retry.ts');
    expect(labels('conflicts', retry).sort()).toEqual(['conflict-merge', 'feature-tip', 'main-side', 'root']);
    expect(retry.commits.find((c) => c.sha === sha('conflicts', 'conflict-merge'))).toMatchObject({
      status: 'modified',
      parents: [sha('conflicts', 'main-side'), sha('conflicts', 'feature-tip')],
      additions: expect.any(Number),
    });
    expect(labels('conflicts', await history('conflicts', 'src/limits.ts')).sort()).toEqual(['conflict-merge', 'feature-tip', 'head', 'main-side', 'root']);
    expect(labels('conflicts', await history('conflicts', 'NOTES.md'))).toEqual(['conflict-merge', 'root']);
  });

  it('answers an empty list for a path that never existed', async () => {
    expect(await history('files', 'no/such/file.txt')).toMatchObject({ kind: 'missing', commits: [], followed: true });
  });
});

describe('GET /api/repos/:id/file-history — folders', () => {
  it('lists the commits that changed something inside, with how many files and lines', async () => {
    const legacy = await history('files', 'legacy');
    expect(legacy).toMatchObject({ kind: 'folder', followed: false });
    expect(labels('files', legacy)).toEqual(['delete', 'move']);
    expect(legacy.commits[0]).toMatchObject({ path: 'legacy', files: 1, additions: 0, deletions: 8 });
    expect(legacy.commits[1]).toMatchObject({ path: 'legacy', files: 2, additions: 20, deletions: 0 });
    expect(legacy.commits[0]).not.toHaveProperty('status');

    // A rename inside the folder is one change.
    expect((await history('files', 'src')).commits.find((c) => c.sha === sha('files', 'rename'))).toMatchObject({ files: 1 });
  });

  it('lists a folder that is gone as a folder', async () => {
    const old = await history('files', 'old');
    expect(old.kind).toBe('missing');
    expect(labels('files', old)).toEqual(['move', 'root']);
    expect(old.commits.map((c) => c.files)).toEqual([2, 2]);
  });

  it('counts a merge only with files that differ from every parent', async () => {
    const src = await history('conflicts', 'src');
    expect(src.commits.find((c) => c.sha === sha('conflicts', 'conflict-merge'))).toMatchObject({ files: 2 });
  });
});

describe('GET /api/repos/:id/file-history — refusals', () => {
  it('answers 404 for commits it doesn’t have, trees included', async () => {
    const tree = fixtureGit(fixtures, repos.files.dir, ['rev-parse', 'HEAD^{tree}']);
    for (const at of ['a'.repeat(40), tree]) {
      const response = await get('files', { path: 'README.md', at });
      expect(response.statusCode, at).toBe(404);
      expect(json<ApiErrorBody>(response).error).toBe('commit_not_found');
    }
  });

  it('answers 400 for paths that aren’t plain repository paths, and for abbreviated hashes', async () => {
    const at = sha('files', 'head');
    for (const path of ['', '/README.md', 'src/', 'src//api', './README.md', '../x', 'src/../README.md']) {
      expect((await get('files', { path, at })).statusCode, JSON.stringify(path)).toBe(400);
    }
    expect((await get('files', { path: 'README.md', at: at.slice(0, 12) })).statusCode).toBe(400);
    expect((await get('files', { path: 'README.md', at: 'HEAD' })).statusCode).toBe(400);
  });
});

describe.skipIf(!NO_LAZY_FETCH_SUPPORTED)('GET /api/repos/:id/file-history — partial clones', () => {
  it('lists the commits without line counts or renames instead of downloading the contents', async () => {
    const retry = await history('partial', 'src/retry.ts');
    expect(retry).toMatchObject({ kind: 'file', followed: false, contentsMissing: true });
    expect(labels('partial', retry).sort()).toEqual(['conflict-merge', 'feature-tip', 'main-side', 'root']);
    expect(retry.commits.every((c) => c.additions === null && c.deletions === null)).toBe(true);
  });

  describe('in a clone of the files fixture', () => {
    let dir: string;
    let local: TestApp;
    let localCookie: string;
    beforeAll(async () => {
      dir = mkdtempSync(join(tmpdir(), 'gittree-partial-history-'));
      // Without a checkout no file contents are stored at all (and fixtureGit never downloads any).
      fixtureGit(fixtures, dir, ['clone', '-q', '--no-checkout', '--filter=blob:none', `file://${repos.files.dir}`, 'files']);
      local = await makeTestApp([join(dir, 'files')]);
      localCookie = await signIn(local);
    });
    afterAll(async () => {
      await local.app.close();
      rmSync(dir, { recursive: true, force: true });
    });

    it('lists a renamed file under its current name only', async () => {
      const url = `/api/repos/${local.repos[0]!.id}/file-history?${new URLSearchParams({ path: 'src/api/login.ts', at: sha('files', 'head') })}`;
      const response = await local.app.inject({ url, headers: { host: HOST, cookie: localCookie } });
      expect(response.statusCode, response.body).toBe(200);
      const payload = FileHistoryPayload.parse(json(response));
      expect(payload).toMatchObject({ followed: false, contentsMissing: true });
      expect(payload.commits.map((c) => [c.status, c.path])).toEqual([
        ['modified', 'src/api/login.ts'],
        ['added', 'src/api/login.ts'],
      ]);
      // Nothing was downloaded: HEAD's version still isn't stored.
      const clone = join(dir, 'files');
      const blob = fixtureGit(fixtures, clone, ['rev-parse', `${sha('files', 'head')}:src/api/login.ts`]);
      expect(() => fixtureGit(fixtures, clone, ['cat-file', '-e', blob])).toThrow();
    });
  });
});

/** Blame at the fixture's HEAD (or `query.at`), checked against the shared schema. */
async function blame(name: Name, path: string, query: Record<string, string> = {}): Promise<BlamePayload> {
  const response = await get(name, { path, at: sha(name, 'head'), ...query }, 'blame');
  expect(response.statusCode, response.body).toBe(200);
  return BlamePayload.parse(json(response));
}

/** Each line's commit, by fixture label; `?` marks lines blamed past a skipped commit. */
function owners(name: Name, payload: BlamePayload): string[] {
  const labelOf = new Map(Object.entries(repos[name].shas).map(([label, hash]) => [hash, label]));
  const result: string[] = [];
  for (const chunk of payload.chunks) {
    for (let k = 0; k < chunk.count; k++) result.push(`${labelOf.get(chunk.sha) ?? chunk.sha}${chunk.ignored ? '?' : ''}`);
  }
  return result;
}

describe('GET /api/repos/:id/blame', () => {
  it('blames every line, skipping the commits .git-blame-ignore-revs lists and marking their lines', async () => {
    const cart = await blame('blame', 'src/cart.ts');
    expect(cart).toMatchObject({ at: sha('blame', 'head'), path: 'src/cart.ts', since: T0, ignoreRevs: { listed: 2, found: 1 } });
    expect(cart.lines).toHaveLength(35);
    expect(cart.lines[13]).toBe('        sum += item.price * Math.max(0, item.quantity);');
    const lines = owners('blame', cart);
    expect(lines).toHaveLength(35);
    expect(lines.slice(0, 7)).toEqual(['move-in', 'root', 'root', 'root?', 'root?', 'root?', 'root']);
    expect(lines.slice(8, 17)).toEqual(['tax', 'tax', 'root', 'root?', 'root?', 'head', 'root?', 'round?', 'root']);
    expect(lines).not.toContain('reindent');
    // Chunks cover the file in order, each with where the lines are in its commit's version.
    expect(cart.chunks.map((chunk) => chunk.line)).toEqual([...cart.chunks.keys()].map((k) => 1 + cart.chunks.slice(0, k).reduce((n, c) => n + c.count, 0)));
    const head = cart.chunks.find((chunk) => chunk.sha === sha('blame', 'head'));
    expect(head).toEqual({ sha: sha('blame', 'head'), line: 14, count: 1, sourceLine: 14, path: 'src/cart.ts', previous: { sha: sha('blame', 'ignore-revs'), path: 'src/cart.ts' } });
    // Lines from before the rename carry the old name; the root commit added them, so there's nothing before.
    const root = cart.chunks.find((chunk) => chunk.sha === sha('blame', 'root'))!;
    expect(root.path).toBe('src/basket.ts');
    expect(root).not.toHaveProperty('previous');
    expect(cart.commits[sha('blame', 'root')]).toEqual({ author: { name: 'Bob Jones', email: 'bob@example.com' }, authorTime: T0, summary: 'Start the basket' });
    expect(cart.commits[sha('blame', 'head')]).toMatchObject({ author: { name: 'Alice Smith' }, authorTime: T0 + 200 * DAY });
    expect(Object.keys(cart.commits).sort()).toEqual([...new Set(cart.chunks.map((chunk) => chunk.sha))].sort());
  });

  it('blames the listed commits too with skip=0, and passes over whitespace-only changes with ws=1', async () => {
    const plain = owners('blame', await blame('blame', 'src/cart.ts', { skip: '0' }));
    expect(plain.slice(3, 6)).toEqual(['reindent', 'reindent', 'reindent']);
    expect(plain.some((line) => line.endsWith('?'))).toBe(false);
    const ws = owners('blame', await blame('blame', 'src/cart.ts', { skip: '0', ws: '1' }));
    expect(ws).not.toContain('reindent');
    expect(ws[15]).toBe('round');
  });

  it('follows lines moved within the file and copied from another file with moves=1', async () => {
    const without = await blame('blame', 'src/cart.ts');
    expect(owners('blame', without)[26]).toBe('move-in'); // export function formatPrice…
    expect(owners('blame', without)[32]).toBe('reorder'); // export function describe…
    const moved = await blame('blame', 'src/cart.ts', { moves: '1' });
    expect(owners('blame', moved)[26]).toBe('root');
    expect(moved.chunks.find((chunk) => chunk.line <= 27 && 27 < chunk.line + chunk.count)?.path).toBe('src/money.ts');
    expect(owners('blame', moved)[32]).toBe('root');
  });

  it('says binary for binary files, and blames a symlink’s target', async () => {
    const logo = await blame('files', 'assets/logo.png');
    expect(logo).toMatchObject({ binary: true, lines: [], chunks: [], commits: {} });
    expect(logo).not.toHaveProperty('ignoreRevs');
    const link = await blame('files', 'docs/readme-link.md');
    expect(link.lines).toEqual(['../README.md']);
    expect(owners('files', link)).toEqual(['symlink']);
  });

  it('blames an older commit’s version, and lines with odd file names', async () => {
    const old = await blame('blame', 'src/basket.ts', { at: sha('blame', 'discounts') });
    expect(owners('blame', old)).toEqual([...Array(16).fill('root'), ...Array(4).fill('discounts'), ...Array(3).fill('root')]);
    expect(old).not.toHaveProperty('ignoreRevs');
    expect((await blame('files', 'odd/tab\there.txt')).lines).toEqual(['has a tab']);
  });

  it('answers 404 for paths and commits that aren’t there, 400 for folders, submodules and bad queries', async () => {
    const status = async (name: Name, query: Record<string, string>) => (await get(name, query, 'blame')).statusCode;
    const at = sha('blame', 'head');
    expect(await status('blame', { path: 'src/basket.ts', at })).toBe(404);
    expect(json<ApiErrorBody>(await get('blame', { path: 'src/basket.ts', at }, 'blame')).error).toBe('path_not_found');
    expect(await status('blame', { path: 'src/cart.ts', at: 'f'.repeat(40) })).toBe(404);
    expect(await status('blame', { path: 'src', at })).toBe(400);
    expect(await status('submodule', { path: 'vendor/linear', at: sha('submodule', 'add-submodule') })).toBe(400);
    expect(await status('blame', { path: '../x', at })).toBe(400);
    expect(await status('blame', { path: 'src/cart.ts', at, moves: 'yes' })).toBe(400);
  });
});

describe('GET /api/repos/:id/line-history', () => {
  async function lineHistory(name: Name, path: string, start: number, end: number): Promise<LineHistoryPayload> {
    const response = await get(name, { path, at: sha(name, 'head'), start: String(start), end: String(end) }, 'line-history');
    expect(response.statusCode, response.body).toBe(200);
    return LineHistoryPayload.parse(json(response));
  }
  const labelsOf = (payload: LineHistoryPayload) => {
    const labelOf = new Map(Object.entries(repos.blame.shas).map(([label, hash]) => [hash, label]));
    return payload.commits.map((commit) => labelOf.get(commit.sha) ?? commit.sha);
  };

  it('lists the commits that changed the lines, across the rename, each with its change to them', async () => {
    const total = await lineHistory('blame', 'src/cart.ts', 11, 17);
    expect(total).toMatchObject({ at: sha('blame', 'head'), path: 'src/cart.ts', start: 11, end: 17 });
    expect(labelsOf(total)).toEqual(['head', 'reindent', 'round', 'root']);
    const [head, , round, root] = total.commits;
    expect(head).toMatchObject({ path: 'src/cart.ts', status: 'modified', range: { start: 11, end: 17 }, additions: 1, deletions: 1, subject: 'Clamp negative quantities' });
    expect(head!.hunks).toHaveLength(1);
    expect(head!.hunks[0]!.lines).toContain('+        sum += item.price * Math.max(0, item.quantity);');
    expect(round).toMatchObject({ path: 'src/cart.ts', range: { start: 9, end: 15 } });
    expect(root).toMatchObject({ path: 'src/basket.ts', status: 'added', parents: [], range: { start: 9, end: 15 }, additions: 7, deletions: 0 });
    expect(root).not.toHaveProperty('oldPath');
  });

  it('lists a merge that brought the lines together from both sides, without a change of its own', async () => {
    const lines = await lineHistory('blame', 'src/cart.ts', 9, 17);
    expect(labelsOf(lines)).toEqual(['head', 'reindent', 'merge', 'tax', 'round', 'root']);
    const merge = lines.commits[2]!;
    expect(merge).toMatchObject({ path: 'src/cart.ts', range: null, hunks: [], additions: 0, deletions: 0 });
    expect(merge).not.toHaveProperty('status');
    expect(merge.parents).toHaveLength(2);
  });

  it('answers 400 for ranges past the end, backwards or too long, and 404 for missing files', async () => {
    const at = sha('blame', 'head');
    const status = async (query: Record<string, string>) => (await get('blame', { path: 'src/cart.ts', at, ...query }, 'line-history')).statusCode;
    const pastEnd = await get('blame', { path: 'src/cart.ts', at, start: '40', end: '50' }, 'line-history');
    expect(pastEnd.statusCode).toBe(400);
    expect(json<ApiErrorBody>(pastEnd)).toMatchObject({ error: 'bad_range', message: expect.stringContaining('only 35 lines') });
    expect(await status({ start: '5', end: '4' })).toBe(400);
    expect(await status({ start: '0', end: '4' })).toBe(400);
    expect(await status({ start: '1', end: '1001' })).toBe(400);
    expect(await status({ start: '1', end: '1000' })).toBe(200);
    expect(await status({ path: 'src/basket.ts', start: '1', end: '2' })).toBe(404);
  });
});

describe.skipIf(!NO_LAZY_FETCH_SUPPORTED)('blame and line history — partial clones', () => {
  it('answer 409 objects_missing instead of downloading older versions', async () => {
    for (const route of ['blame', 'line-history']) {
      const response = await get('partial', { path: 'src/retry.ts', at: sha('partial', 'head'), start: '1', end: '3' }, route);
      expect(response.statusCode, `${route}: ${response.body}`).toBe(409);
      expect(json<ApiErrorBody>(response).error).toBe('objects_missing');
    }
  });
});
