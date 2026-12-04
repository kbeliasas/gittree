import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import type { FixtureRepo } from '../../../test/fixtures/build.ts';
import { HOST, makeTestApp, signIn, type TestApp } from '../../../test/helpers/app.ts';
import { BlamePayload, BranchChecksPayload, GraphPayload, SearchEvent, StatsEvent } from '../../shared/api.ts';

/**
 * PLAN §13 "Unusual repositories": a SHA-256 repository, whose object ids have 64 hex characters.
 * The `sha256` fixture is the `stats` history rebuilt with --object-format=sha256, so every request
 * here goes to both, and the answers must match once object ids are replaced by commit labels.
 * `sha256` also has a branch of its own (chore/blame-ignore-revs), left out of the comparisons.
 */
const fixtures = inject('fixtures');
const { stats, sha256 } = fixtures.repos;
const OWN_BRANCH = 'chore/blame-ignore-revs';
const OWN_SUBJECT = 'Skip the cache tuning in blame';

let t: TestApp;
let cookie: string;

beforeAll(async () => {
  t = await makeTestApp([stats.dir, sha256.dir]);
  cookie = await signIn(t);
});
afterAll(() => t.app.close());

async function get(repo: FixtureRepo, path: string): Promise<string> {
  const id = t.repos.find((r) => r.path === repo.dir)!.id;
  const response = await t.app.inject({ url: `/api/repos/${id}${path}`, headers: { host: HOST, cookie } });
  expect(response.statusCode, `${path} in ${repo.dir}: ${response.body}`).toBe(200);
  return response.body;
}

/** Commit ids become their fixture label (`<head>`), any other object id `<object>`. */
function labelled(repo: FixtureRepo, text: string): string {
  const labels = new Map(Object.entries(repo.shas).map(([label, sha]) => [sha, label]));
  return text.replace(/\b(?:[0-9a-f]{64}|[0-9a-f]{40})\b/g, (id) => `<${labels.get(id) ?? 'object'}>`);
}

/** Asks both repositories and returns both answers, labelled. */
async function both(path: (repo: FixtureRepo) => string): Promise<[unknown, unknown]> {
  const answer = async (repo: FixtureRepo) => JSON.parse(labelled(repo, await get(repo, path(repo)))) as unknown;
  return [await answer(sha256), await answer(stats)];
}

const at = (repo: FixtureRepo, label: string) => repo.shas[label]!;

describe('a SHA-256 repository answers like its SHA-1 twin', () => {
  const requests: Array<[string, (repo: FixtureRepo) => string]> = [
    ['commit details', (r) => `/commits/${at(r, 'head')}`],
    ['a root commit', (r) => `/commits/${at(r, 'root')}`],
    ['a merge against its second parent', (r) => `/commits/${at(r, 'merge-login')}?parent=2`],
    ['a merge’s conflict resolutions', (r) => `/commits/${at(r, 'merge-cart')}?parent=cc`],
    ['a rename', (r) => `/commits/${at(r, 'rename')}`],
    ['a diff', (r) => `/diff?sha=${at(r, 'head')}&path=src/api/client.ts`],
    ['a binary file’s diff', (r) => `/diff?sha=${at(r, 'binary')}&path=assets/logo.png`],
    ['a renamed file’s diff', (r) => `/diff?sha=${at(r, 'rename')}&path=src/lib/util.ts`],
    ['the files at a commit', (r) => `/tree?at=${at(r, 'head')}`],
    ['a file’s history across a rename', (r) => `/file-history?at=${at(r, 'head')}&path=src/lib/util.ts`],
    ['a folder’s history', (r) => `/file-history?at=${at(r, 'head')}&path=src/api`],
    ['blame', (r) => `/blame?at=${at(r, 'head')}&path=src/app.ts`],
    ['blame with whitespace and moves', (r) => `/blame?at=${at(r, 'head')}&path=src/app.ts&ws=1&moves=1`],
    ['line history', (r) => `/line-history?at=${at(r, 'head')}&path=src/app.ts&start=1&end=12`],
  ];
  for (const [what, path] of requests) {
    it(what, async () => {
      const [ours, theirs] = await both(path);
      expect(ours).toEqual(theirs);
    });
  }

  it('the graph', async () => {
    const shape = async (repo: FixtureRepo, order: string) => {
      const graph = GraphPayload.parse(JSON.parse(await get(repo, `/graph?order=${order}`)));
      const subject = (parent: number | string) => (typeof parent === 'number' ? graph.commits[parent]!.subject : '<later page>');
      return {
        commits: graph.commits
          .filter((commit) => commit.subject !== OWN_SUBJECT)
          .map((commit) => ({
            subject: commit.subject,
            parents: commit.parents.map(subject),
            author: graph.authors[commit.author],
            at: commit.authorTime,
            sha: labelled(repo, commit.sha),
          })),
        refs: graph.refs.filter((ref) => ref.name !== OWN_BRANCH).map((ref) => ({ ...ref, commit: subject(ref.commit) })),
        head: labelled(repo, JSON.stringify(graph.head)),
        defaultBranch: graph.defaultBranch,
      };
    };
    for (const order of ['date', 'topo']) expect(await shape(sha256, order)).toEqual(await shape(stats, order));
  });

  it('server searches', async () => {
    const matches = async (repo: FixtureRepo, query: string) =>
      (await get(repo, `/search?${query}`))
        .trimEnd()
        .split('\n')
        .map((line) => SearchEvent.parse(JSON.parse(line)))
        .flatMap((event) => (event.type === 'progress' ? event.matches.map((sha) => labelled(repo, sha)) : event.type === 'error' ? [event.message] : []))
        .sort();
    for (const query of ['kind=path&value=src/app.ts', 'kind=path&value=src/**/*.ts', 'kind=content&value=client', 'kind=regex&value=util%5B0-9%5D%2B']) {
      const ours = await matches(sha256, query);
      expect(ours.length, query).toBeGreaterThan(0);
      expect(ours, query).toEqual(await matches(stats, query));
    }
  });

  it('the checks of branches main doesn’t reach', async () => {
    const checks = async (repo: FixtureRepo) => {
      const payload = BranchChecksPayload.parse(JSON.parse(await get(repo, '/branches/checks')));
      return { ...payload, snapshot: undefined, branches: payload.branches.filter((branch) => branch.name !== OWN_BRANCH).map((branch) => JSON.parse(labelled(repo, JSON.stringify(branch)))) };
    };
    const ours = await checks(sha256);
    expect(ours.branches).not.toEqual([]);
    expect(ours).toEqual(await checks(stats));
  });

  it('stats', async () => {
    const done = async (repo: FixtureRepo) => {
      const last = (await get(repo, '/stats')).trimEnd().split('\n').map((line) => StatsEvent.parse(JSON.parse(line))).at(-1);
      if (last?.type !== 'done') throw new Error(`no stats: ${JSON.stringify(last)}`);
      const refs = last.stats.refs.filter((ref) => ref.name !== OWN_BRANCH);
      return JSON.parse(labelled(repo, JSON.stringify({ ...last.stats, refs, snapshot: undefined }))) as unknown;
    };
    expect(await done(sha256)).toEqual(await done(stats));
  });
});

describe('.git-blame-ignore-revs in a SHA-256 repository', () => {
  it('skips a commit listed by its 64-character hash', async () => {
    const blame = async (skip: string) =>
      BlamePayload.parse(JSON.parse(await get(sha256, `/blame?at=${at(sha256, 'ignore-revs')}&path=src/app.ts&skip=${skip}`)));
    const line13 = (payload: BlamePayload) => payload.chunks.find((chunk) => chunk.line <= 13 && 13 < chunk.line + chunk.count);
    // "Tune cache" added lines 13–15 below lines from "Build the app": skipped, git passes them on to it.
    const skipped = await blame('1');
    expect(skipped.ignoreRevs).toEqual({ listed: 1, found: 1 });
    expect(line13(skipped)).toMatchObject({ sha: at(sha256, 'mixed'), ignored: true });
    const kept = await blame('0');
    expect(line13(kept)).toMatchObject({ sha: at(sha256, 'late') });
    expect(kept.chunks.some((chunk) => chunk.unblamable || chunk.ignored)).toBe(false);
  });
});
