import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, utimesSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { fixtureGit } from '../../test/fixtures/build.ts';
import { HOST, makeTestApp, signIn, tempConfigDir, type TestApp } from '../../test/helpers/app.ts';
import { NO_LAZY_FETCH_SUPPORTED } from '../../test/helpers/git.ts';
import type { ChangeArea } from '../shared/api.ts';
import { readChanges } from './changes/changes.ts';
import type { Repo } from './repos/repo.ts';
import { CONFIG_FILE } from './settings/settings.ts';

/**
 * PLAN.md §11: every endpoint except fetch must leave every file of every
 * repository byte-identical: refs, index, working tree and object store. That
 * includes partial clones, where git would download the file contents they lack
 * whenever a command needs them; routes that need those contents answer 409
 * `objects_missing` instead. Each new GET route needs a sample request here; the
 * coverage test fails until it has one.
 */
interface Sample {
  repo: Repo;
  /** HEAD's commit, a file it changed, and a merge commit — when the repository has them. */
  head: string | null;
  file: string | null;
  merge: string | null;
  /** A text file HEAD added or changed that has lines, for blame and line history. */
  text: string | null;
  /** Every uncommitted change, by area (none in bare repositories). */
  changes: Array<{ area: ChangeArea; path: string; old?: string }>;
}

/** A GET by its URL, or another method with a JSON body. */
type SampleRequest = string | { method: 'POST' | 'DELETE'; url: string; payload?: object };

const SAMPLES: Record<string, (sample: Sample) => SampleRequest[]> = {
  'GET /api/health': () => ['/api/health'],
  'GET /api/settings': () => ['/api/settings'],
  'GET /api/repos': () => ['/api/repos'],
  // Opening, recents and scans write gittree's own files (in the test's settings folder), never a repository.
  'POST /api/repos': ({ repo }) => [{ method: 'POST', url: '/api/repos', payload: { path: repo.path } }],
  'POST /api/repos/:id/open': ({ repo }) => [{ method: 'POST', url: `/api/repos/${repo.id}/open` }],
  'DELETE /api/recents/:id': ({ repo }) => [{ method: 'DELETE', url: `/api/recents/${repo.id}` }],
  'POST /api/scan': () => [{ method: 'POST', url: '/api/scan' }],
  'POST /api/settings/scan-roots': () => [{ method: 'POST', url: '/api/settings/scan-roots', payload: { path: fixtures.root } }],
  'GET /api/fs/dirs': ({ repo }) => [`/api/fs/dirs?path=${encodeURIComponent(`${repo.path}/`)}`],
  'GET /api/repos/:id': ({ repo }) => [`/api/repos/${repo.id}`],
  'GET /api/repos/:id/graph': ({ repo }) => [`/api/repos/${repo.id}/graph`, `/api/repos/${repo.id}/graph?order=topo&limit=3`],
  'GET /api/repos/:id/snapshot': ({ repo }) => [`/api/repos/${repo.id}/snapshot`],
  'GET /api/repos/:id/messages': ({ repo }) => [`/api/repos/${repo.id}/messages`, `/api/repos/${repo.id}/messages?order=topo&limit=3`],
  // Content and regex searches read file contents: partial clones answer 409 objects_missing.
  'GET /api/repos/:id/search': ({ repo, file }) => [
    `/api/repos/${repo.id}/search?kind=path&value=${encodeURIComponent(file ?? 'README.md')}`,
    `/api/repos/${repo.id}/search?kind=path&value=${encodeURIComponent('**/*.md')}&order=topo`,
    `/api/repos/${repo.id}/search?kind=content&value=the`,
    `/api/repos/${repo.id}/search?kind=regex&value=${encodeURIComponent('[a-z]+')}&flags=i`,
  ],
  'GET /api/repos/:id/tree': ({ repo, head }) => (head ? [`/api/repos/${repo.id}/tree?at=${head}`] : []),
  // Following renames and counting lines read file contents: partial clones list without them.
  'GET /api/repos/:id/file-history': ({ repo, head, file }) =>
    head
      ? [
          `/api/repos/${repo.id}/file-history?at=${head}&path=${encodeURIComponent(file ?? 'README.md')}`,
          ...(file?.includes('/') ? [`/api/repos/${repo.id}/file-history?at=${head}&path=${encodeURIComponent(file.slice(0, file.lastIndexOf('/')))}`] : []),
        ]
      : [],
  // Cherry and squash checks read file contents: in partial clones each branch says contents_missing.
  'GET /api/repos/:id/branches/checks': ({ repo }) => [`/api/repos/${repo.id}/branches/checks`],
  'GET /api/repos/:id/commits/:sha': ({ repo, head, merge }) => [
    ...(head ? [`/api/repos/${repo.id}/commits/${head}`] : []),
    ...(merge ? [`/api/repos/${repo.id}/commits/${merge}?parent=2`, `/api/repos/${repo.id}/commits/${merge}?parent=cc`] : []),
  ],
  // Blame and line history read older versions of the file: partial clones answer 409 objects_missing.
  'GET /api/repos/:id/blame': ({ repo, head, text }) =>
    head && text
      ? [
          `/api/repos/${repo.id}/blame?at=${head}&path=${encodeURIComponent(text)}`,
          `/api/repos/${repo.id}/blame?at=${head}&path=${encodeURIComponent(text)}&ws=1&moves=1&skip=0`,
        ]
      : [],
  'GET /api/repos/:id/line-history': ({ repo, head, text }) =>
    head && text ? [`/api/repos/${repo.id}/line-history?at=${head}&path=${encodeURIComponent(text)}&start=1&end=1`] : [],
  // Counting lines reads file contents: partial clones count the files they changed, without lines.
  // What was counted is written to gittree's cache folder (a scratch folder here), never a repository.
  'GET /api/repos/:id/stats': ({ repo }) => [`/api/repos/${repo.id}/stats`, `/api/repos/${repo.id}/stats?ref=*&excl=0&since=0&until=4102444800`],
  // A bare repository has no working tree: it answers 400 no_working_tree.
  'GET /api/repos/:id/changes': ({ repo }) => (repo.bare ? [] : [`/api/repos/${repo.id}/changes`]),
  // Untracked files are read from disk; the others through git diff against the index or HEAD.
  'GET /api/repos/:id/changes/diff': ({ repo, changes }) =>
    changes.map(({ area, path, old }, i) => {
      const query = new URLSearchParams({ area, path, ...(old !== undefined ? { old } : {}), ...(i === 0 ? { ws: '1' } : {}) });
      return `/api/repos/${repo.id}/changes/diff?${query}`;
    }),
  // The stash list comes from refs/stash's reflog (git log -g); its changes, from the commit endpoints.
  'GET /api/repos/:id/stashes': ({ repo }) => [`/api/repos/${repo.id}/stashes`],
  'GET /api/repos/:id/diff': ({ repo, head, file }) =>
    head && file
      ? [`/api/repos/${repo.id}/diff?sha=${head}&path=${encodeURIComponent(file)}`, `/api/repos/${repo.id}/diff?sha=${head}&path=${encodeURIComponent(file)}&ws=1`]
      : [],
};

/**
 * Routes that never touch a repository (sign-in; Settings' Save, which writes only config.json and
 * needs the file's revision: routes/settings.test.ts), and fetch: the one write, which updates
 * remote-tracking refs, tags and FETCH_HEAD (routes/fetch.test.ts runs it on throwaway clones).
 */
const EXEMPT = new Set(['GET /auth', 'PUT /api/settings', 'POST /api/repos/:id/fetch']);

const fixtures = inject('fixtures');
const PARTIAL_CLONES: ReadonlySet<string> = new Set([fixtures.repos.partial.dir, fixtures.repos.partialBare.dir]);

let t: TestApp;
let cookie: string;
let samples: Sample[];

beforeAll(async () => {
  // Older git ignores GIT_NO_LAZY_FETCH and would download into the partial clones.
  const dirs = Object.values(fixtures.repos).map((repo) => repo.dir);
  // The scan walks the fixtures too (POST /api/scan).
  const configDir = tempConfigDir();
  writeFileSync(join(configDir, CONFIG_FILE), JSON.stringify({ scanRoots: [fixtures.root] }));
  t = await makeTestApp(
    dirs.filter((dir) => NO_LAZY_FETCH_SUPPORTED || !PARTIAL_CLONES.has(dir)),
    { configDir, cacheDir: realpathSync(mkdtempSync(join(inject('scratch'), 'cache-'))) },
  );
  cookie = await signIn(t);
  samples = await Promise.all(t.repos.map(async (repo) => {
    const git = (...args: string[]) => fixtureGit(fixtures, repo.path, args);
    let head: string | null = null;
    try {
      head = git('rev-parse', '-q', '--verify', 'HEAD^{commit}');
    } catch {
      // no commits yet
    }
    const file = head ? (git('diff-tree', '-r', '-z', '--name-only', '--no-commit-id', '--root', head).split('\0')[0] ?? null) : null;
    const merge = git('rev-list', '-n1', '--min-parents=2', '--all') || null;
    return { repo, head, file: file || null, merge, text: head ? textFile(git, head) : null, changes: await changedFiles(repo) };
  }));
  // Tracked files whose timestamps changed but whose contents didn't: git diff against the working
  // tree would rewrite the index to record the new timestamps, but for diff.autoRefreshIndex=false.
  const later = new Date(Date.now() + 60_000);
  for (const path of [join(fixtures.repos.changes.dir, 'README.md'), join(fixtures.repos.merging.dir, 'src', 'feature.ts')]) {
    utimesSync(path, later, later);
  }
});
afterAll(() => t.app.close());

describe('read-only guarantee', () => {
  it('has a sample request for every API route', () => {
    const routes = t.app.gittreeRoutes.filter((r) => !r.startsWith('HEAD ') && !r.endsWith('*') && !EXEMPT.has(r));
    const uncovered = routes.filter((route) => !(route in SAMPLES));
    expect(uncovered, 'add a read-only sample for these routes').toEqual([]);
  });

  it('leaves every fixture repository byte-identical', async () => {
    const before = snapshot(fixtures.root);
    const missing: string[] = [];
    for (const sample of samples) {
      for (const requests of Object.values(SAMPLES)) {
        for (const request of requests(sample)) {
          const { method, url, payload } = typeof request === 'string' ? { method: 'GET' as const, url: request, payload: undefined } : request;
          const response = await t.app.inject({ method, url, payload, headers: { host: HOST, cookie } });
          const what = `${method} ${url} for ${sample.repo.name}`;
          if (PARTIAL_CLONES.has(sample.repo.path) && response.statusCode === 409) {
            expect(response.json<{ error: string }>().error, what).toBe('objects_missing');
            missing.push(what);
            continue;
          }
          expect([200, 204], what).toContain(response.statusCode);
        }
      }
    }
    expect(changes(before, snapshot(fixtures.root)), 'files written under the fixtures root').toEqual([]);
    // Some requests did need contents the partial clones lack, and git didn't download them.
    if (NO_LAZY_FETCH_SUPPORTED) expect(missing, 'requests answered 409 objects_missing').not.toEqual([]);
  }, 60_000); // every route on every fixture, while the other test files run too
});

async function changedFiles(repo: Repo): Promise<Sample['changes']> {
  if (repo.bare) return [];
  const payload = await readChanges(t.git, repo);
  return (['conflicts', 'staged', 'unstaged', 'untracked'] as const).flatMap((area) =>
    payload[area].map(({ path, oldPath }) => ({ area, path, ...(area === 'staged' && oldPath !== undefined ? { old: oldPath } : {}) })),
  );
}

/**
 * A regular, non-empty text file that `head` added or changed (numstat counts its lines). In a
 * partial clone, which can't count lines, any regular file: the routes answer 409 there anyway.
 */
function textFile(git: (...args: string[]) => string, head: string): string | null {
  const changes = ['diff-tree', '-r', '-z', '--no-commit-id', '--root', '--no-renames', '--diff-filter=AM', head];
  let records: string[];
  try {
    records = git(...changes, '--numstat').split('\0');
  } catch {
    const raw = git(...changes).split('\0');
    for (let i = 0; i + 1 < raw.length; i += 2) if (/^:\d+ 100(?:644|755) /.test(raw[i]!)) return raw[i + 1]!;
    return null;
  }
  for (const record of records) {
    const match = /^(\d+)\t\d+\t([\s\S]+)$/.exec(record);
    if (!match || match[1] === '0') continue;
    if (/^100(?:644|755) /.test(git('ls-tree', head, '--', match[2]!))) return match[2]!;
  }
  return null;
}

/** Content hash of every file, symlink target and directory under `root`. */
function snapshot(root: string): Map<string, string> {
  const entries = new Map<string, string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      const key = relative(root, full);
      if (entry.isSymbolicLink()) {
        entries.set(key, `symlink → ${readlinkSync(full)}`);
      } else if (entry.isDirectory()) {
        entries.set(`${key}/`, 'dir');
        walk(full);
      } else {
        entries.set(key, createHash('sha256').update(readFileSync(full)).digest('hex'));
      }
    }
  };
  walk(root);
  return entries;
}

/** Paths that differ between two snapshots: `+` added, `~` changed, `-` removed. */
function changes(before: Map<string, string>, after: Map<string, string>): string[] {
  const lines: string[] = [];
  for (const [path, hash] of after) {
    if (!before.has(path)) lines.push(`+ ${path}`);
    else if (before.get(path) !== hash) lines.push(`~ ${path}`);
  }
  for (const path of before.keys()) if (!after.has(path)) lines.push(`- ${path}`);
  return lines;
}
