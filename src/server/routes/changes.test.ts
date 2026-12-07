import { mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { DAY, fixtureGit, HOUR, T0 } from '../../../test/fixtures/build.ts';
import { HOST, json, makeTestApp, signIn, type TestApp } from '../../../test/helpers/app.ts';
import { ChangesPayload, CommitDetails, FileDiff, MAX_UNTRACKED_BYTES, StashesPayload, type ApiErrorBody, type WorkingFile } from '../../shared/api.ts';
import { readChanges } from '../changes/changes.ts';
import { resolveRepo } from '../repos/repo.ts';

const fixtures = inject('fixtures');
const { repos } = fixtures;

let t: TestApp;
let cookie: string;
/** Scratch repositories, each in one state. */
const scratch: Record<'ops' | 'rebase' | 'pick' | 'revert' | 'am' | 'bisect' | 'odd' | 'touched', string> = {
  ops: '',
  rebase: '',
  pick: '',
  revert: '',
  am: '',
  bisect: '',
  odd: '',
  touched: '',
};
const shas: Record<string, string> = {};

const git = (dir: string, ...args: string[]) => fixtureGit(fixtures, dir, args);
/** Runs git where it is expected to stop with conflicts (exit 1). */
const stops = (dir: string, ...args: string[]) => {
  try {
    git(dir, ...args);
  } catch {
    return;
  }
  throw new Error(`git ${args.join(' ')} didn't stop`);
};

beforeAll(async () => {
  const root = realpathSync(mkdtempSync(join(inject('scratch'), 'changes-')));

  // One repository, a linked worktree per operation: each worktree keeps its own merge, rebase, … state.
  const ops = join(root, 'ops');
  mkdirSync(ops);
  git(ops, 'init', '-q', '-b', 'main');
  writeFileSync(join(ops, 'f.txt'), 'base\n');
  git(ops, 'add', 'f.txt');
  git(ops, 'commit', '-q', '-m', 'base');
  git(ops, 'branch', 'side');
  writeFileSync(join(ops, 'f.txt'), 'main\n');
  git(ops, 'commit', '-q', '-am', 'main change');
  shas.main = git(ops, 'rev-parse', 'HEAD');
  git(ops, 'switch', '-q', 'side');
  writeFileSync(join(ops, 'f.txt'), 'side\n');
  git(ops, 'commit', '-q', '-am', 'side change');
  shas.side = git(ops, 'rev-parse', 'HEAD');
  git(ops, 'switch', '-q', 'main');
  const worktree = (name: keyof typeof scratch, start: string) => {
    scratch[name] = join(root, name);
    git(ops, 'worktree', 'add', '-q', '--detach', scratch[name], start);
    return scratch[name];
  };
  scratch.ops = ops;
  git(worktree('rebase', 'side'), 'switch', '-q', '-c', 'topic');
  stops(scratch.rebase, 'rebase', 'main');
  stops(worktree('pick', 'main'), 'cherry-pick', shas.side);
  const revert = worktree('revert', 'main');
  writeFileSync(join(revert, 'f.txt'), 'main again\n');
  git(revert, 'commit', '-q', '-am', 'touch the same line');
  stops(revert, 'revert', '--no-edit', shas.main);
  const am = worktree('am', 'main');
  writeFileSync(join(am, 'patch'), git(ops, 'format-patch', '-1', '--stdout', shas.side));
  stops(am, 'am', join(am, 'patch'));
  git(worktree('bisect', 'main'), 'bisect', 'start');

  // Untracked oddities: another repository, a file added with --intent-to-add, one too big to show,
  // an ignored file, a symlink to a folder outside.
  const odd = join(root, 'odd');
  scratch.odd = odd;
  mkdirSync(odd);
  git(odd, 'init', '-q', '-b', 'main');
  writeFileSync(join(odd, '.gitignore'), 'ignored.log\n');
  writeFileSync(join(odd, 'tracked.txt'), 'tracked\n');
  git(odd, 'add', '.');
  git(odd, 'commit', '-q', '-m', 'start');
  mkdirSync(join(odd, 'nested'));
  git(join(odd, 'nested'), 'init', '-q');
  writeFileSync(join(odd, 'nested', 'inside.txt'), 'inside\n');
  writeFileSync(join(odd, 'intent.txt'), 'one\ntwo\n');
  git(odd, 'add', '--intent-to-add', 'intent.txt');
  writeFileSync(join(odd, 'big.txt'), Buffer.alloc(MAX_UNTRACKED_BYTES + 1, 'a'));
  writeFileSync(join(odd, 'ignored.log'), 'ignored\n');
  symlinkSync(root, join(odd, 'outside'));

  // A tracked file whose modification time changed but whose contents didn't.
  const touched = join(root, 'touched');
  scratch.touched = touched;
  mkdirSync(touched);
  git(touched, 'init', '-q', '-b', 'main');
  writeFileSync(join(touched, 'same.txt'), 'same\n');
  git(touched, 'add', 'same.txt');
  git(touched, 'commit', '-q', '-m', 'start');
  utimesSync(join(touched, 'same.txt'), new Date(Date.now() + 60_000), new Date(Date.now() + 60_000));

  const dirs = [repos.changes, repos.merging, repos.empty, repos.detached, repos.sha256, repos.submodule, repos.worktreeLinked, repos.partial, repos.partialBare];
  t = await makeTestApp([...dirs.map((repo) => repo.dir), ...Object.values(scratch)]);
  cookie = await signIn(t);
}, 60_000);
afterAll(() => t.app.close());

const idOf = (dir: string) => t.repos.find((r) => r.path === dir)!.id;

function get(dir: string, route: string, query: Record<string, string> = {}) {
  const search = Object.keys(query).length > 0 ? `?${new URLSearchParams(query)}` : '';
  return t.app.inject({ url: `/api/repos/${idOf(dir)}/${route}${search}`, headers: { host: HOST, cookie } });
}

async function changes(dir: string): Promise<ChangesPayload> {
  const response = await get(dir, 'changes');
  expect(response.statusCode, response.body).toBe(200);
  return ChangesPayload.parse(json(response));
}

async function diff(dir: string, query: Record<string, string>): Promise<FileDiff> {
  const response = await get(dir, 'changes/diff', query);
  expect(response.statusCode, response.body).toBe(200);
  return FileDiff.parse(json(response));
}

const brief = (files: WorkingFile[]) =>
  files.map(({ path, status, additions, deletions, oldPath, binary }) => ({
    path,
    status,
    counts: binary ? 'binary' : additions === null ? null : `+${additions} -${deletions}`,
    ...(oldPath !== undefined ? { oldPath } : {}),
  }));

describe('GET /api/repos/:id/changes', () => {
  it('lists the staged, unstaged and untracked changes, with line counts', async () => {
    const payload = await changes(repos.changes.dir);
    expect(payload.head).toEqual({ sha: repos.changes.shas.head, branch: 'main' });
    expect(payload.upstream).toEqual({ name: 'origin/main', ahead: 1, behind: 0 });
    expect(payload.operation).toBeNull();
    expect(payload.conflicts).toEqual([]);
    expect(brief(payload.staged)).toEqual([
      { path: 'docs/drop.md', status: 'deleted', counts: '+0 -3' },
      { path: 'src/app.ts', status: 'modified', counts: '+1 -1' },
      { path: 'src/both.ts', status: 'modified', counts: '+1 -1' },
      { path: 'src/new.ts', status: 'added', counts: '+2 -0' },
      { path: 'src/renamed.ts', status: 'renamed', counts: '+1 -1', oldPath: 'src/old-name.ts' },
    ]);
    expect(brief(payload.unstaged)).toEqual([
      { path: 'assets/logo.png', status: 'modified', counts: 'binary' },
      { path: 'docs/notes.md', status: 'deleted', counts: '+0 -3' },
      { path: 'scripts/run.sh', status: 'modified', counts: '+0 -0' },
      { path: 'src/both.ts', status: 'modified', counts: '+1 -1' },
      { path: 'src/util.ts', status: 'modified', counts: '+1 -0' },
    ]);
    expect(brief(payload.untracked)).toEqual([
      { path: 'TODO.md', status: 'added', counts: '+3 -0' },
      { path: 'data.bin', status: 'added', counts: 'binary' },
      { path: 'drafts/idea.txt', status: 'added', counts: '+2 -0' },
      { path: 'drafts/spaced ü.md', status: 'added', counts: '+1 -0' },
      { path: 'empty.txt', status: 'added', counts: '+0 -0' },
      { path: 'readme-link', status: 'added', counts: '+1 -0' },
    ]);
    expect(payload.untrackedTotal).toBe(6);

    const find = (files: WorkingFile[], path: string) => files.find((f) => f.path === path)!;
    expect(find(payload.staged, 'src/renamed.ts')).toMatchObject({ similarity: 88, oldMode: '100644', newMode: '100644' });
    expect(find(payload.staged, 'src/new.ts')).toMatchObject({ oldMode: '000000', newMode: '100644', newSize: 52 });
    expect(find(payload.staged, 'src/new.ts')).not.toHaveProperty('oldSize');
    expect(find(payload.unstaged, 'scripts/run.sh')).toMatchObject({ oldMode: '100644', newMode: '100755' });
    expect(find(payload.unstaged, 'docs/notes.md')).toMatchObject({ newMode: '000000', oldSize: 40 });
    expect(find(payload.unstaged, 'docs/notes.md')).not.toHaveProperty('newSize');
    expect(find(payload.unstaged, 'assets/logo.png')).toMatchObject({ binary: true, oldSize: expect.any(Number), newSize: expect.any(Number) });
    expect(find(payload.untracked, 'readme-link')).toMatchObject({ newMode: '120000', newSize: 'README.md'.length });
    expect(find(payload.untracked, 'data.bin')).toMatchObject({ newSize: 6, additions: null });
  });

  it('lists conflicts by kind next to the cleanly merged file, and says a merge is going on', async () => {
    const payload = await changes(repos.merging.dir);
    expect(payload.conflicts.map(({ path, status, conflict }) => ({ path, status, conflict }))).toEqual([
      { path: 'docs/legacy.md', status: 'unmerged', conflict: 'deleted-by-us' },
      { path: 'docs/old.md', status: 'unmerged', conflict: 'deleted-by-them' },
      { path: 'src/added.ts', status: 'unmerged', conflict: 'both-added' },
      { path: 'src/config.ts', status: 'unmerged', conflict: 'both-modified' },
    ]);
    expect(brief(payload.staged)).toEqual([{ path: 'src/feature.ts', status: 'added', counts: '+1 -0' }]);
    expect(payload.unstaged).toEqual([]);
    expect(payload.untracked).toEqual([]);
    expect(payload.operation).toEqual({
      kind: 'merge',
      commits: [repos.merging.shas['feature-tip']],
      subject: "Merge branch 'feature/SHOP-40-config'",
    });
  });

  it('lists nothing for clean working trees: no commits yet, detached, SHA-256, a submodule, a linked worktree, a partial clone', async () => {
    const empty = { conflicts: [], staged: [], unstaged: [], untracked: [], untrackedTotal: 0, operation: null, upstream: null };
    expect(await changes(repos.empty.dir)).toEqual({ ...empty, head: { sha: null, branch: 'main' } });
    expect(await changes(repos.detached.dir)).toEqual({ ...empty, head: { sha: repos.detached.shas['detached-at'], branch: null } });
    expect(await changes(repos.sha256.dir)).toMatchObject({ ...empty, head: { branch: 'main' } });
    expect((await changes(repos.sha256.dir)).head.sha).toHaveLength(64);
    expect(await changes(repos.submodule.dir)).toMatchObject(empty);
    expect(await changes(repos.worktreeLinked.dir)).toMatchObject({ ...empty, head: { sha: repos.worktreeLinked.shas['linked-tip'], branch: 'wt/feature' } });
    expect(await changes(repos.partial.dir)).toMatchObject({ conflicts: [], staged: [], unstaged: [], untracked: [], operation: null });
  });

  it('answers 400 for a bare repository: it has no working tree', async () => {
    for (const response of [
      await get(repos.partialBare.dir, 'changes'),
      await get(repos.partialBare.dir, 'changes/diff', { area: 'untracked', path: 'README.md' }),
    ]) {
      expect(response.statusCode).toBe(400);
      expect(json<ApiErrorBody>(response).error).toBe('no_working_tree');
    }
  });

  it('says which operation is going on, from each worktree’s own state', async () => {
    const operation = async (dir: string) => (await changes(dir)).operation;
    expect(await operation(scratch.rebase)).toEqual({ kind: 'rebase', commits: [shas.side], branch: 'topic', onto: shas.main, step: 1, steps: 1 });
    expect(await operation(scratch.pick)).toEqual({ kind: 'cherry-pick', commits: [shas.side] });
    expect(await operation(scratch.revert)).toEqual({ kind: 'revert', commits: [shas.main] });
    expect(await operation(scratch.am)).toMatchObject({ kind: 'am', step: 1, steps: 1 });
    expect(await operation(scratch.bisect)).toEqual({ kind: 'bisect', commits: [] });
    expect(await operation(scratch.ops)).toBeNull();
    // A rebase's conflict is listed like any other.
    expect((await changes(scratch.rebase)).conflicts).toMatchObject([{ path: 'f.txt', conflict: 'both-modified' }]);
  });

  it('lists another repository inside, an --intent-to-add file and a big file; never ignored files', async () => {
    const payload = await changes(scratch.odd);
    expect(payload.untracked.map((f) => f.path)).toEqual(['big.txt', 'nested', 'outside']);
    expect(payload.untracked[0]).toMatchObject({ newSize: MAX_UNTRACKED_BYTES + 1, additions: null });
    expect(payload.untracked[1]).toMatchObject({ newMode: '160000', repository: true, additions: null });
    expect(payload.untracked[2]).toMatchObject({ newMode: '120000' }); // the symlink itself, not what it points to
    expect(brief(payload.unstaged)).toEqual([{ path: 'intent.txt', status: 'added', counts: '+2 -0' }]);
    expect(payload.staged).toEqual([]);
  });

  it('lists at most the given number of untracked files, and counts them all', async () => {
    const repo = await resolveRepo(t.git, repos.changes.dir);
    const payload = await readChanges(t.git, repo, { maxUntracked: 2 });
    expect(payload.untracked.map((f) => f.path)).toEqual(['TODO.md', 'data.bin']);
    expect(payload.untrackedTotal).toBe(6);
  });

  it('doesn’t list a file that was only touched, and leaves the index as it was', async () => {
    const index = join(scratch.touched, '.git', 'index');
    const before = { bytes: readFileSync(index), mtime: statSync(index).mtimeMs };
    const payload = await changes(scratch.touched);
    expect([...payload.staged, ...payload.unstaged, ...payload.untracked]).toEqual([]);
    const response = await get(scratch.touched, 'changes/diff', { area: 'unstaged', path: 'same.txt' });
    expect(response.statusCode).toBe(404);
    expect(json<ApiErrorBody>(response).error).toBe('file_not_changed');
    expect(readFileSync(index).equals(before.bytes)).toBe(true);
    expect(statSync(index).mtimeMs).toBe(before.mtime);
  });
});

describe('GET /api/repos/:id/changes/diff', () => {
  const dir = () => repos.changes.dir;
  const changed = (d: FileDiff) => d.hunks.flatMap((hunk) => hunk.lines.filter((line) => /^[+-]/.test(line)));

  it('shows a staged change with the whole file as context', async () => {
    const app = await diff(dir(), { area: 'staged', path: 'src/app.ts' });
    expect(app).toMatchObject({ path: 'src/app.ts', status: 'modified', fullContext: true, columns: 1 });
    expect(app.hunks).toHaveLength(1);
    expect(app.hunks[0]!.lines).toHaveLength(13);
    expect(changed(app)).toEqual(['-export const app3 = 3;', '+export const app3 = 30;']);
  });

  it('keeps the staged and the unstaged part of a file apart', async () => {
    expect(changed(await diff(dir(), { area: 'staged', path: 'src/both.ts' }))).toEqual(['-export const both2 = 2;', '+export const both2 = 20;']);
    expect(changed(await diff(dir(), { area: 'unstaged', path: 'src/both.ts' }))).toEqual(['-export const both5 = 5;', '+export const both5 = 50;']);
  });

  it('shows a staged rename given where the file came from, and an addition without it', async () => {
    const renamed = await diff(dir(), { area: 'staged', path: 'src/renamed.ts', old: 'src/old-name.ts' });
    expect(renamed).toMatchObject({ status: 'renamed', path: 'src/renamed.ts', oldPath: 'src/old-name.ts' });
    expect(changed(renamed)).toEqual(['-export const moved10 = 10;', '+export const moved10 = 100;']);
    expect(await diff(dir(), { area: 'staged', path: 'src/renamed.ts' })).toMatchObject({ status: 'added' });
  });

  it('shows deletions, mode changes and binary files as git does', async () => {
    const deleted = await diff(dir(), { area: 'unstaged', path: 'docs/notes.md' });
    expect(deleted).toMatchObject({ status: 'deleted' });
    expect(changed(deleted)).toEqual(['-# Notes', '-', '-Deleted from disk, not staged.']);
    expect(await diff(dir(), { area: 'unstaged', path: 'scripts/run.sh' })).toMatchObject({ status: 'modified', hunks: [] });
    expect(await diff(dir(), { area: 'unstaged', path: 'assets/logo.png' })).toMatchObject({ binary: true, hunks: [] });
    expect(await diff(dir(), { area: 'staged', path: 'docs/drop.md' })).toMatchObject({ status: 'deleted' });
  });

  it('shows an untracked file as added, read from disk', async () => {
    const todo = await diff(dir(), { area: 'untracked', path: 'TODO.md' });
    expect(todo).toEqual({
      path: 'TODO.md',
      status: 'added',
      fullContext: true,
      columns: 1,
      hunks: [{ old: [{ start: 0, count: 0 }], new: { start: 1, count: 3 }, heading: '', lines: ['+# To do', '+', '+- Ship the Changes view'] }],
    });
    expect((await diff(dir(), { area: 'untracked', path: 'drafts/idea.txt' })).hunks[0]!.lines).toEqual([
      '+An idea',
      '+with two lines',
      '\\ No newline at end of file',
    ]);
    expect(changed(await diff(dir(), { area: 'untracked', path: 'drafts/spaced ü.md' }))).toEqual(['+# Spaced ü']);
    expect(await diff(dir(), { area: 'untracked', path: 'empty.txt' })).toMatchObject({ hunks: [] });
    expect(await diff(dir(), { area: 'untracked', path: 'data.bin' })).toMatchObject({ binary: true, hunks: [] });
    // A symlink is its target, never followed.
    expect((await diff(dir(), { area: 'untracked', path: 'readme-link' })).hunks[0]!.lines).toEqual(['+README.md', '\\ No newline at end of file']);
  });

  it('reads only what git lists as untracked', async () => {
    const refused = async (directory: string, path: string, status: number, error: string) => {
      const response = await get(directory, 'changes/diff', { area: 'untracked', path });
      expect(response.statusCode, path).toBe(status);
      expect(json<ApiErrorBody>(response).error, path).toBe(error);
    };
    await refused(dir(), 'src/app.ts', 404, 'file_not_changed'); // tracked
    await refused(dir(), 'nothing-here.txt', 404, 'file_not_changed');
    await refused(scratch.odd, 'ignored.log', 404, 'file_not_changed');
    await refused(scratch.odd, 'outside/odd/tracked.txt', 404, 'file_not_changed'); // behind a symlink
    await refused(scratch.odd, 'big.txt', 413, 'file_too_large');
    const nested = await diff(scratch.odd, { area: 'untracked', path: 'nested' });
    expect(nested).toMatchObject({ status: 'added', hunks: [] });
    const bad = await get(dir(), 'changes/diff', { area: 'untracked', path: '../outside.txt' });
    expect(bad.statusCode).toBe(400);
  });

  it('shows a conflict as a combined diff of ours and theirs against the working tree', async () => {
    const config = await diff(repos.merging.dir, { area: 'conflicts', path: 'src/config.ts' });
    expect(config).toMatchObject({ path: 'src/config.ts', status: 'unmerged', columns: 2, fullContext: false });
    const lines = config.hunks.flatMap((hunk) => hunk.lines);
    expect(lines).toEqual(expect.arrayContaining(['++<<<<<<< HEAD', ' +export const retries = 1;', '+ export const retries = 5;']));
    // One side deleted the file: git has no combined diff for it.
    expect(await diff(repos.merging.dir, { area: 'conflicts', path: 'docs/old.md' })).toMatchObject({ status: 'unmerged', hunks: [] });
    expect(await diff(repos.merging.dir, { area: 'conflicts', path: 'src/added.ts', ws: '1' })).toMatchObject({ columns: 2 });
  });

  it('answers 404 for a file that has no change in that area', async () => {
    for (const [area, path] of [
      ['staged', 'src/util.ts'],
      ['unstaged', 'src/app.ts'],
      ['conflicts', 'src/app.ts'],
    ]) {
      const response = await get(dir(), 'changes/diff', { area: area!, path: path! });
      expect(response.statusCode, `${area} ${path}`).toBe(404);
      expect(json<ApiErrorBody>(response).error).toBe('file_not_changed');
    }
  });
});

describe('GET /api/repos/:id/stashes', () => {
  const stashes = async (dir: string) => {
    const response = await get(dir, 'stashes');
    expect(response.statusCode, response.body).toBe(200);
    return StashesPayload.parse(json(response)).stashes;
  };
  const { shas } = repos.changes;

  it('lists the stashes newest first, with the commit each was made on and its untracked files', async () => {
    const untracked = git(repos.changes.dir, 'rev-parse', `${shas['stash-wip']}^3`);
    expect(await stashes(repos.changes.dir)).toEqual([
      {
        index: 0,
        sha: shas['stash-wip'],
        base: shas.head,
        untracked,
        branch: 'main',
        message: 'Tune the util constants',
        subject: `WIP on main: ${shas.head!.slice(0, 7)} Tune the util constants`,
        time: T0 + DAY + 5 * HOUR,
      },
      {
        index: 1,
        sha: shas['stash-cache'],
        base: shas.root,
        untracked: null,
        branch: 'feature/cache',
        message: 'Try a cache',
        subject: 'On feature/cache: Try a cache',
        time: T0 + DAY + 2 * HOUR,
      },
    ]);
  });

  it('lists none where there are none: no commits yet, a bare repository', async () => {
    expect(await stashes(repos.detached.dir)).toEqual([]);
    expect(await stashes(repos.empty.dir)).toEqual([]);
    expect(await stashes(repos.partialBare.dir)).toEqual([]);
  });

  it('serves a stash’s changes through the commit endpoints, as git stash show lists them', async () => {
    const files = async (sha: string) => {
      const response = await get(repos.changes.dir, `commits/${sha}`);
      expect(response.statusCode, response.body).toBe(200);
      return CommitDetails.parse(json(response)).compare?.files.map(({ path, status, additions, deletions }) => `${status} ${path} +${additions} -${deletions}`);
    };
    // Its first parent is the commit it was made on: staged and unstaged changes together.
    expect(await files(shas['stash-wip']!)).toEqual(['modified README.md +1 -1', 'modified src/app.ts +1 -1']);
    expect(await files(shas['stash-cache']!)).toEqual(['added src/cache.ts +1 -0', 'modified src/util.ts +1 -0']);
    // The untracked files, a commit of their own with no parent.
    expect(await files(git(repos.changes.dir, 'rev-parse', `${shas['stash-wip']}^3`))).toEqual(['added notes/scratch.md +3 -0']);
  });
});

