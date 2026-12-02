import { describe, expect, inject, it } from 'vitest';

import { checkBranches } from '../../src/server/branches/checks.ts';
import { GitRunner } from '../../src/server/git/runner.ts';
import { readGraph, readSnapshot } from '../../src/server/graph/graph.ts';
import { resolveRepo } from '../../src/server/repos/repo.ts';
import { DEFAULT_STALENESS, GRAPH_PAGE_SIZE } from '../../src/shared/api.ts';
import { cleanupOf } from '../../src/web/features/branches/cleanup.ts';
import { rowChecks } from '../../src/web/features/branches/hints.ts';
import { describeBranches, divergenceRequest, groupBranches } from '../../src/web/features/branches/rows.ts';
import { statusOf } from '../../src/web/features/branches/status.ts';
import { divergence } from '../../src/web/graph/divergence.ts';
import { toModel } from '../../src/web/graph/model.ts';
import { FIXTURE_NOW, fixtureGit } from '../fixtures/build.ts';

/** PLAN §11: the Branches view's numbers, computed from the graph, against git's own answers; with the server's checks. */
const fixtures = inject('fixtures');
const runner = new GitRunner();
const git = (...args: string[]) => fixtureGit(fixtures, fixtures.repos.branches.dir, args);
/** `git rev-list --left-right --count a...b`: commits only a has, commits only b has. */
const leftRight = (a: string, b: string) => git('rev-list', '--left-right', '--count', `${a}...${b}`).split(/\s+/).map(Number);

async function loadBranches() {
  const repo = await resolveRepo(runner, fixtures.repos.branches.dir);
  const snapshot = await readSnapshot(runner, repo);
  const model = toModel(await readGraph(runner, repo, snapshot, { order: 'date', offset: 0, limit: GRAPH_PAGE_SIZE }));
  const { refs, defaultBranch, head } = model.payload;
  const rows = groupBranches(refs, { offset: 0, remotes: ['origin'], base: defaultBranch, defaultBranch, headBranch: head.branch });
  const counts = divergence(model, divergenceRequest(rows)!);
  const checks = await checkBranches(runner, repo, snapshot, {});
  return { model, infos: describeBranches(rows, counts, model), checks };
}

describe('the branches fixture in the Branches view', () => {
  it('counts ahead/behind against main and against each upstream as git does', async () => {
    const { infos } = await loadBranches();
    for (const info of infos) {
      const tip = info.local?.name ?? info.remote!.name;
      if (!info.isBase) {
        const [behind, ahead] = leftRight('main', tip);
        expect(info.vs, tip).toMatchObject({ ahead, behind });
      }
      if (info.sync && info.upstream.kind === 'tracking') {
        const [ahead, behind] = leftRight(info.local!.name, info.upstream.name);
        expect(info.sync, tip).toEqual({ ahead, behind });
      }
    }
  });

  it('rates each branch as PLAN §8 says, at the fixture’s "now", with what the server’s checks found', async () => {
    const { model, infos, checks } = await loadBranches();
    const table = infos.map((info) => {
      const found = rowChecks(info, model, { data: checks, error: null });
      const status = statusOf(info, model, FIXTURE_NOW, DEFAULT_STALENESS, found);
      const hint = found.state === 'checked' && found.hint ? ` (${found.hint.kind})` : '';
      const flags = [status.merged && 'merged', status.maybe && `maybe${hint}`, status.gone && 'gone'].filter(Boolean).join(' ');
      return [info.key, info.isBase ? 'base' : `${status.age}${flags ? ` ${flags}` : ''}`, cleanupOf(info)?.commands ?? null, cleanupOf(info)?.drops ?? null];
    });
    expect(table).toEqual([
      ['bugfix/null-check', 'aging gone', ['git branch -D bugfix/null-check'], 1],
      ['chore/logging', 'aging', ['git branch -D chore/logging'], 2],
      ['feature/SHOP-3-search', 'stale merged', ['git branch -d feature/SHOP-3-search'], 0],
      ['feature/SHOP-7-export', 'stale', ['git branch -D feature/SHOP-7-export'], 2],
      ['feature/SHOP-8-filters', 'aging maybe (squashed) gone', ['git branch -D feature/SHOP-8-filters'], 2],
      ['feature/SHOP-9-tooltips', 'aging maybe (rebased)', ['git branch -D feature/SHOP-9-tooltips'], 2],
      ['feature/payments', 'active', ['git branch -D feature/payments', 'git push origin --delete feature/payments'], 3],
      ['main', 'base', null, null],
      ['release/1.x', 'stale', ['git branch -D release/1.x', 'git push origin --delete release/1.x'], 2],
      ['origin/hotfix/typo', 'aging', ['git push origin --delete hotfix/typo'], 1],
    ]);
  });

  it('finds where the merged branch forked and which merge brought it in', async () => {
    const { model, infos } = await loadBranches();
    const merged = infos.find((info) => info.key === 'feature/SHOP-3-search')!;
    expect(model.commits[merged.vs!.merge]?.subject).toBe("Merge branch 'feature/SHOP-3-search'");
    expect(model.commits[merged.vs!.fork]?.subject).toBe('Add order list');
    expect(merged.vs!.own).toBe(2);
    expect(git('branch', '--merged', 'main', '--format=%(refname:short)').split('\n')).toContain('feature/SHOP-3-search');
  });
});
