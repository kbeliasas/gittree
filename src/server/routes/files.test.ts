import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { fixtureGit } from '../../../test/fixtures/build.ts';
import { HOST, json, makeTestApp, signIn, type TestApp } from '../../../test/helpers/app.ts';
import { NO_LAZY_FETCH_SUPPORTED } from '../../../test/helpers/git.ts';
import { FileHistoryPayload, type ApiErrorBody } from '../../shared/api.ts';

const fixtures = inject('fixtures');
const { repos } = fixtures;

let t: TestApp;
let cookie: string;

beforeAll(async () => {
  const dirs = [repos.files, repos.conflicts, repos.partial].map((repo) => repo.dir);
  t = await makeTestApp(dirs.filter((dir) => NO_LAZY_FETCH_SUPPORTED || dir !== repos.partial.dir));
  cookie = await signIn(t);
});
afterAll(() => t.app.close());

type Name = 'files' | 'conflicts' | 'partial';
const idOf = (dir: string) => t.repos.find((r) => r.path === dir)!.id;
const sha = (name: Name, label: string) => repos[name].shas[label]!;

function get(name: Name, query: Record<string, string>) {
  return t.app.inject({ url: `/api/repos/${idOf(repos[name].dir)}/file-history?${new URLSearchParams(query)}`, headers: { host: HOST, cookie } });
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
