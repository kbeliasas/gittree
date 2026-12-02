import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { HOST, json, makeTestApp, signIn, type TestApp } from '../../../test/helpers/app.ts';
import { NO_LAZY_FETCH_SUPPORTED } from '../../../test/helpers/git.ts';
import { BranchChecksPayload, type BranchCheck } from '../../shared/api.ts';

const fixtures = inject('fixtures');
const { repos } = fixtures;

let t: TestApp;
let cookie: string;

beforeAll(async () => {
  const dirs = [repos.branches, repos.empty, repos.partial].map((repo) => repo.dir);
  t = await makeTestApp(dirs.filter((dir) => NO_LAZY_FETCH_SUPPORTED || dir !== repos.partial.dir));
  cookie = await signIn(t);
});
afterAll(() => t.app.close());

const idOf = (dir: string) => t.repos.find((r) => r.path === dir)!.id;
const get = (dir: string, query: Record<string, string> = {}) =>
  t.app.inject({ url: `/api/repos/${idOf(dir)}/branches/checks?${new URLSearchParams(query)}`, headers: { host: HOST, cookie } });

async function checks(dir: string, query: Record<string, string> = {}): Promise<BranchChecksPayload> {
  const response = await get(dir, query);
  expect(response.statusCode, response.body).toBe(200);
  return BranchChecksPayload.parse(json(response));
}

/** name → what the check found, in a few words. */
function summary(payload: BranchChecksPayload, labels: Record<string, string>): Record<string, string> {
  const labelOf = new Map(Object.entries(labels).map(([label, sha]) => [sha, label]));
  const describe = (check: BranchCheck): string => {
    if (check.state !== 'checked') return check.state;
    const squash = check.squashedIn ? ` squashed in ${labelOf.get(check.squashedIn) ?? check.squashedIn}` : '';
    return `${check.equivalent}/${check.commits} in base${check.changes ? '' : ', no changes'}${squash}`;
  };
  return Object.fromEntries(payload.branches.map((check) => [`${check.kind === 'remote' ? '(remote) ' : ''}${check.name}`, describe(check)]));
}

describe('GET /api/repos/:id/branches/checks', () => {
  it('finds rebased, partly cherry-picked and squash-merged branches among those main doesn’t reach', async () => {
    const payload = await checks(repos.branches.dir);
    expect(payload).toMatchObject({ base: 'main', against: 'main' });
    expect(summary(payload, repos.branches.shas)).toEqual({
      'bugfix/null-check': '0/1 in base',
      'chore/logging': '1/2 in base',
      'feature/SHOP-7-export': '0/2 in base',
      'feature/SHOP-8-filters': '0/2 in base squashed in squash-commit',
      'feature/SHOP-9-tooltips': '2/2 in base',
      'feature/payments': '0/3 in base',
      'release/1.x': '0/1 in base',
      '(remote) origin/feature/payments': '0/2 in base',
      '(remote) origin/hotfix/typo': '0/1 in base',
      '(remote) origin/release/1.x': '0/2 in base',
    });
    const squashed = payload.branches.find((check) => check.name === 'feature/SHOP-8-filters');
    expect(squashed).toMatchObject({ tip: repos.branches.shas['squashed-tip'] });
  });

  it('compares with another base branch, and says which one it ran against', async () => {
    const payload = await checks(repos.branches.dir, { base: 'origin/main', kind: 'remote' });
    expect(payload).toMatchObject({ base: 'origin/main', against: 'origin/main' });
    // main is one commit ahead of origin/main: unmerged as seen from there, with nothing in it.
    expect(summary(payload, repos.branches.shas)).toMatchObject({ main: '0/1 in base', 'feature/SHOP-9-tooltips': '2/2 in base' });
  });

  it('refuses a base that isn’t a branch, and has nothing to check without branches', async () => {
    const response = await get(repos.branches.dir, { base: 'no/such-branch' });
    expect(response.statusCode).toBe(400);
    expect(json(response)).toMatchObject({ error: 'unknown_branch' });
    expect((await get(repos.branches.dir, { base: 'v1.0.0' })).statusCode).toBe(400); // tags aren't branches
    expect(await checks(repos.empty.dir)).toMatchObject({ base: null, against: null, branches: [] });
  });

  it.runIf(NO_LAZY_FETCH_SUPPORTED)('runs in a partial clone with what it stores (git downloads nothing: readonly.test.ts)', async () => {
    // The feature branch is merged into main, so nothing on main needs comparing file contents with it.
    const payload = await checks(repos.partial.dir, { base: 'origin/feature/SHOP-31-retries' });
    expect(payload.branches.map((check) => [check.name, check.state])).toEqual([
      ['main', 'checked'],
      ['origin/main', 'checked'],
    ]);
  });
});
