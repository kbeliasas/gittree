/**
 * Builds the deterministic test repositories listed in PLAN.md §11. Fixed
 * identities, dates, time zones and contents, plus an isolated git config,
 * give identical commit SHAs on every machine and every run.
 *
 * Used by the Vitest and Playwright global setups; `pnpm fixtures [dir]`
 * builds them for manual exploration (default: test/fixtures/.repos).
 */
import { execFileSync } from 'node:child_process';
import { accessSync, chmodSync, constants, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Marks a folder as fixture output, so `pnpm fixtures` may replace it. */
export const FIXTURES_MARKER = '.gittree-fixtures';

export const HOUR = 3_600;
export const DAY = 24 * HOUR;
/** 2025-01-06 09:00:00 UTC, a Monday. Every fixture date is an offset from it. */
export const T0 = Date.UTC(2025, 0, 6, 9) / 1000;
/** The "current time" for age-based rules in tests, such as branch staleness: T0 + 210 days. */
export const FIXTURE_NOW = T0 + 210 * DAY;

/** Authors, each in their own time zone. `aliceOld` is folded into `alice` by the .mailmap in `people`. */
export const PEOPLE = {
  alice: { name: 'Alice Smith', email: 'alice@example.com', tz: '+0200' },
  aliceOld: { name: 'alice', email: 'alice@old-laptop.local', tz: '+0200' },
  bob: { name: 'Bob Jones', email: 'bob@example.com', tz: '-0500' },
  carol: { name: 'Carol Nguyen', email: 'carol@example.com', tz: '+0530' },
  zoe: { name: 'Zoë Ångström', email: 'zoe@example.com', tz: '+0100' },
} as const;
export type Person = keyof typeof PEOPLE;

export const FIXTURE_NAMES = [
  'linear', // straight history, annotated + lightweight tags
  'merges', // feature branches, criss-cross and octopus merges, Jira keys in branch names
  'multiRoot', // three root commits, one merged with --allow-unrelated-histories
  'files', // renames, moves, binary, mode change, symlink, unusual paths, a large file
  'people', // .mailmap duplicates, non-ASCII names, Jira keys and look-alikes, author ≠ committer
  'branches', // stale, merged, upstream-gone, remote-only, ahead/behind branches
  'branchesOrigin', // the bare remote of `branches`
  'detached', // detached HEAD
  'empty', // no commits
  'shallow', // --depth 3 clone of `merges`
  'worktree', // main checkout of a repo with a linked worktree
  'worktreeLinked', // the linked worktree
  'submodule', // superproject with `linear` as a submodule
  'conflicts', // a merge with a resolved conflict and an extra edit; a GitHub-style origin URL
  'partial', // blobless clone (--filter=blob:none) of `conflicts`: only the checked-out files' contents are local
  'partialBare', // bare blobless clone of `people`: no file contents at all, not even HEAD's .mailmap
  'blame', // a file over 200 days: rename, merge, a function moved in from another file, a reindent in .git-blame-ignore-revs
  'stats', // five months by four people (one via .mailmap): lockfile and dist/ changes, a binary file, a rename, merges, a squash commit, an unmerged branch
  'sha256', // `stats` again in a SHA-256 repository (64-character hashes), plus a branch whose .git-blame-ignore-revs lists one
  'changes', // uncommitted changes in every group: staged, unstaged, both, untracked (text, empty, binary, symlink, odd names); an upstream one commit behind; two stashes
  'merging', // a merge stopped at conflicts (both modified, both added, deleted by us and by them) next to a cleanly merged file
] as const;
export type FixtureName = (typeof FIXTURE_NAMES)[number];

export interface FixtureRepo {
  /** Real path of the work tree, or of the repository itself when bare. */
  dir: string;
  /** Objects tests refer to, by label (commits, and `tag:<name>` for tags). */
  shas: Record<string, string>;
}

export interface Fixtures {
  root: string;
  /** Use as "now" in tests of age-based rules. */
  now: number;
  repos: Record<FixtureName, FixtureRepo>;
}

const GLOBAL_CONFIG = `[user]
\tname = Fixture Builder
\temail = builder@example.com
[init]
\tdefaultBranch = main
[commit]
\tgpgsign = false
[tag]
\tgpgsign = false
[core]
\tautocrlf = false
[advice]
\tdetachedHead = false
[protocol "file"]
\tallow = always
[gc]
\tauto = 0
[maintenance]
\tauto = false
[uploadpack]
\tallowFilter = true
`;

/** gittree's own settings for E2E runs and previews (`XDG_CONFIG_HOME` = FIXTURE_CONFIG_HOME under the fixtures root). */
export const FIXTURE_CONFIG_HOME = join('.home', '.config');
export const FIXTURE_JIRA = { baseUrl: 'https://jira.example.com', projectKeys: ['SHOP', 'OPS'] };

/** Environment that runs git exactly as the builder did: no user or system config. */
export function fixtureGitEnv(root: string): NodeJS.ProcessEnv {
  const home = join(root, '.home');
  return {
    PATH: process.env.PATH ?? '',
    HOME: home,
    XDG_CONFIG_HOME: join(home, '.config'),
    GIT_CONFIG_GLOBAL: join(home, '.gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C',
    TZ: 'UTC',
  };
}

/**
 * Runs git in a fixture repository with the builder's isolated environment. Never downloads what
 * the partial clones lack (git 2.44+), as tests running in parallel share them.
 */
export function fixtureGit(fixtures: Pick<Fixtures, 'root'>, dir: string, args: readonly string[]): string {
  return execGit(dir, { ...fixtureGitEnv(fixtures.root), GIT_NO_LAZY_FETCH: '1' }, args);
}

let gitBinary: string | undefined;

/** The real git binary: macOS's /usr/bin/git shim costs ~10 ms per call, which adds up over ~300 calls. */
function gitPath(): string {
  if (gitBinary === undefined) {
    try {
      const candidate = join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), 'git');
      accessSync(candidate, constants.X_OK);
      gitBinary = candidate;
    } catch {
      gitBinary = 'git';
    }
  }
  return gitBinary;
}

function execGit(cwd: string, env: NodeJS.ProcessEnv, args: readonly string[]): string {
  return execFileSync(gitPath(), args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd();
}

export function buildFixtures(rootDir: string): Fixtures {
  mkdirSync(rootDir, { recursive: true });
  const root = realpathSync(rootDir);
  writeFileSync(join(root, FIXTURES_MARKER), 'Generated by test/fixtures/build.ts; safe to delete.\n');
  const env = fixtureGitEnv(root);
  mkdirSync(join(root, '.home'), { recursive: true });
  writeFileSync(join(root, '.home', '.gitconfig'), GLOBAL_CONFIG);
  mkdirSync(join(root, FIXTURE_CONFIG_HOME, 'gittree'), { recursive: true });
  writeFileSync(join(root, FIXTURE_CONFIG_HOME, 'gittree', 'config.json'), `${JSON.stringify({ jira: FIXTURE_JIRA }, null, 2)}\n`);
  const ctx: Context = { root, env };

  const linear = buildLinear(ctx);
  const merges = buildMerges(ctx);
  const branches = buildBranches(ctx);
  const worktree = buildWorktree(ctx);
  const people = buildPeople(ctx);
  const conflicts = buildConflicts(ctx);

  return {
    root,
    now: FIXTURE_NOW,
    repos: {
      linear: linear.result(),
      merges: merges.result(),
      multiRoot: buildMultiRoot(ctx).result(),
      files: buildFiles(ctx).result(),
      people: people.result(),
      branches: branches.repo.result(),
      branchesOrigin: branches.origin.result(),
      detached: buildDetached(ctx).result(),
      empty: init(ctx, 'empty').result(),
      shallow: buildShallow(ctx, merges).result(),
      worktree: worktree.main.result(),
      worktreeLinked: worktree.linked.result(),
      submodule: buildSubmodule(ctx).result(),
      conflicts: conflicts.result(),
      partial: buildPartialClone(ctx, conflicts, 'partial'),
      partialBare: buildPartialClone(ctx, people, 'partial-bare.git', { bare: true }),
      blame: buildBlame(ctx).result(),
      stats: buildStats(ctx).result(),
      sha256: buildSha256(ctx).result(),
      changes: buildChanges(ctx).result(),
      merging: buildMerging(ctx).result(),
    },
  };
}

// ---------------------------------------------------------------------------
// Fixtures

function buildLinear(ctx: Context): RepoBuilder {
  const r = init(ctx, 'linear');
  r.commit('Initial commit', { by: 'bob', at: T0, label: 'root', files: { 'README.md': '# Greeter\n' } });
  r.commit('Add greeting module', {
    by: 'alice',
    at: T0 + DAY,
    files: { 'src/greet.ts': "export const greet = (name: string) => `Hello, ${name}`;\n" },
  });
  r.commit('Add tests for greeting', {
    by: 'carol',
    at: T0 + 2 * DAY + 3 * HOUR,
    files: { 'test/greet.test.ts': "import { greet } from '../src/greet';\n\nconsole.assert(greet('Ada') === 'Hello, Ada');\n" },
  });
  r.tag('v1.0.0', { message: 'Release 1.0.0', by: 'bob', at: T0 + 2 * DAY + 5 * HOUR });
  r.commit('Support custom punctuation', {
    by: 'alice',
    at: T0 + 4 * DAY,
    files: { 'src/greet.ts': "export const greet = (name: string, end = '!') => `Hello, ${name}${end}`;\n" },
  });
  r.commit('Document usage\n\nExplains the punctuation option.', {
    by: 'zoe',
    at: T0 + 5 * DAY,
    files: { 'README.md': '# Greeter\n\nCall greet(name, end).\n' },
  });
  r.tag('v1.1.0'); // lightweight
  r.commit('Fix typo in README', {
    by: 'bob',
    at: T0 + 6 * DAY + 2 * HOUR,
    label: 'head',
    files: { 'README.md': '# Greeter\n\nCall greet(name, end?).\n' },
  });
  return r;
}

function buildMerges(ctx: Context): RepoBuilder {
  const r = init(ctx, 'merges');
  r.commit('Initial commit', { by: 'bob', at: T0, label: 'root', files: { 'README.md': '# Shop\n' } });
  r.commit('Add app shell', { by: 'alice', at: T0 + DAY });

  r.branch('feature/SHOP-12-login');
  r.commit('SHOP-12 Add login form', { by: 'alice', at: T0 + 2 * DAY });
  r.commit('SHOP-12 Login API client\n\nTalks to /api/session.', { by: 'alice', at: T0 + 3 * DAY });
  r.switch('main');
  r.commit('Fix typo in README', {
    by: 'bob',
    at: T0 + 3 * DAY + 2 * HOUR,
    files: { 'README.md': '# Shop\n\nA small web shop.\n' },
  });
  r.merge(['feature/SHOP-12-login'], "Merge branch 'feature/SHOP-12-login'", {
    by: 'alice',
    at: T0 + 4 * DAY,
    label: 'merge-login',
  });
  r.tag('v1.0.0', { message: 'Release 1.0.0', by: 'bob', at: T0 + 4 * DAY + HOUR });

  // Criss-cross: two branches merge each other before both land on main.
  r.branch('cross/a');
  r.commit('Cross A: add cache', { by: 'alice', at: T0 + 5 * DAY, label: 'cross-a1' });
  r.switch('main');
  r.branch('cross/b');
  r.commit('Cross B: add metrics', { by: 'bob', at: T0 + 5 * DAY + HOUR, label: 'cross-b1' });
  r.switch('cross/a');
  r.merge([r.sha('cross-b1')], 'Merge cross/b into cross/a', { by: 'alice', at: T0 + 6 * DAY, label: 'criss-a' });
  r.switch('cross/b');
  r.merge([r.sha('cross-a1')], 'Merge cross/a into cross/b', { by: 'bob', at: T0 + 6 * DAY + HOUR, label: 'criss-b' });
  r.switch('cross/a');
  r.commit('Cross A: tune cache size', { by: 'alice', at: T0 + 7 * DAY });
  r.switch('cross/b');
  r.commit('Cross B: export metrics', { by: 'bob', at: T0 + 7 * DAY + HOUR });
  r.switch('main');
  r.merge(['cross/a'], "Merge branch 'cross/a'", { by: 'alice', at: T0 + 8 * DAY });
  r.merge(['cross/b'], "Merge branch 'cross/b'", { by: 'bob', at: T0 + 8 * DAY + 2 * HOUR, label: 'merge-cross-b' });

  // Octopus: three topics in one merge.
  const topics = ['docs', 'ci', 'lint'];
  topics.forEach((topic, i) => {
    r.switch('main');
    r.branch(`topic/${topic}`);
    r.commit(`Topic: ${topic}`, { by: 'carol', at: T0 + 9 * DAY + i * HOUR });
  });
  r.switch('main');
  r.merge(
    topics.map((t) => `topic/${t}`),
    'Merge topics docs, ci and lint',
    { by: 'carol', at: T0 + 10 * DAY, label: 'octopus' },
  );

  // A feature that started long ago and lands later, and one still open.
  r.branch('feature/SHOP-15-cart', r.sha('merge-login'));
  r.commit('SHOP-15 Cart model', { by: 'carol', at: T0 + 10 * DAY + 2 * HOUR });
  r.commit('SHOP-15 Cart page', { by: 'carol', at: T0 + 11 * DAY });
  r.switch('main');
  r.merge(['feature/SHOP-15-cart'], "Merge branch 'feature/SHOP-15-cart'", {
    by: 'alice',
    at: T0 + 12 * DAY,
    label: 'merge-cart',
  });
  r.branch('feature/SHOP-20-search');
  r.commit('SHOP-20 Search box', { by: 'zoe', at: T0 + 13 * DAY });
  r.commit('SHOP-20 Search results', { by: 'zoe', at: T0 + 14 * DAY, label: 'search-tip' });
  r.switch('main');
  r.commit('Release 1.1.0', { by: 'bob', at: T0 + 15 * DAY, label: 'head' });
  r.tag('v1.1.0'); // lightweight
  return r;
}

function buildMultiRoot(ctx: Context): RepoBuilder {
  const r = init(ctx, 'multi-root');
  r.commit('Initial app', { by: 'alice', at: T0, label: 'root-app', files: { 'app/main.ts': 'console.log("app");\n' } });
  r.commit('Add config', { by: 'alice', at: T0 + DAY });
  r.orphan('docs');
  r.commit('Start documentation site', { by: 'zoe', at: T0 + 2 * DAY, label: 'root-docs', files: { 'docs/index.md': '# Docs\n' } });
  r.commit('Document install steps', { by: 'zoe', at: T0 + 3 * DAY });
  r.switch('main');
  r.merge(['docs'], 'Merge documentation history', {
    by: 'alice',
    at: T0 + 4 * DAY,
    label: 'merge-unrelated',
    allowUnrelated: true,
  });
  r.orphan('gh-pages'); // a third root that is never merged
  r.commit('Publish site', { by: 'zoe', at: T0 + 5 * DAY, label: 'root-pages', files: { 'index.html': '<h1>Docs</h1>\n' } });
  r.switch('main');
  return r;
}

function buildFiles(ctx: Context): RepoBuilder {
  const r = init(ctx, 'files');
  r.commit('Add auth module, helpers and assets', {
    by: 'bob',
    at: T0,
    label: 'root',
    files: {
      'README.md': '# Files\n',
      'src/auth.ts': authModule(1),
      'old/helpers.js': numberedLines('helper', 12),
      'old/format.js': numberedLines('format', 8),
      'assets/logo.png': fakePng(1),
      'docs/naïve café.md': '# Café notes\n',
      'src/日本語/ファイル.ts': 'export const 名前 = "ファイル";\n',
      'with space/file name.txt': 'spaces in the path\n',
      'odd/-leading-dash.md': 'starts with a dash\n',
      'odd/"quoted".txt': 'has quotes\n',
      'odd/tab\there.txt': 'has a tab\n',
      'odd/new\nline.txt': 'has a newline\n',
    },
  });
  r.commit('Rename auth to api/login', {
    by: 'alice',
    at: T0 + DAY,
    label: 'rename',
    files: { 'src/auth.ts': null, 'src/api/login.ts': authModule(2) },
  });
  r.commit('Move old helpers to legacy', {
    by: 'alice',
    at: T0 + 2 * DAY,
    label: 'move',
    files: {
      'old/helpers.js': null,
      'old/format.js': null,
      'legacy/helpers.js': numberedLines('helper', 12),
      'legacy/format.js': numberedLines('format', 8),
    },
  });
  r.commit('Update logo', { by: 'carol', at: T0 + 3 * DAY, label: 'binary', files: { 'assets/logo.png': fakePng(2) } });
  const buildScript = '#!/bin/sh\necho build\n';
  r.commit('Add build script', { by: 'bob', at: T0 + 4 * DAY, files: { 'scripts/build.sh': buildScript } });
  r.commit('Make build script executable', {
    by: 'bob',
    at: T0 + 4 * DAY + HOUR,
    label: 'mode-change',
    files: { 'scripts/build.sh': { executable: buildScript } },
  });
  r.commit('Link docs to README', {
    by: 'bob',
    at: T0 + 5 * DAY,
    label: 'symlink',
    files: { 'docs/readme-link.md': { symlink: '../README.md' } },
  });
  r.commit('Delete format helper', { by: 'alice', at: T0 + 6 * DAY, label: 'delete', files: { 'legacy/format.js': null } });
  r.commit('Add generated data', { by: 'zoe', at: T0 + 7 * DAY, label: 'large', files: { 'data/big.csv': csvRows(3000, 1) } });
  r.commit('Edit login and data', {
    by: 'alice',
    at: T0 + 8 * DAY,
    label: 'head',
    files: { 'src/api/login.ts': authModule(3), 'data/big.csv': csvRows(3000, 7) },
  });
  return r;
}

function buildPeople(ctx: Context): RepoBuilder {
  const r = init(ctx, 'people');
  r.commit('Initial commit', {
    by: 'alice',
    at: T0,
    label: 'root',
    files: {
      'README.md': '# People\n',
      '.mailmap': 'Alice Smith <alice@example.com> alice <alice@old-laptop.local>\n',
    },
  });
  r.commit('SHOP-12 Add login form', { by: 'aliceOld', at: T0 + DAY + 2 * HOUR, label: 'old-identity' });
  r.commit('OPS-3 Configure CI pipeline', { by: 'bob', at: T0 + 2 * DAY + 14 * HOUR });
  r.commit('Switch file encoding to UTF-8', { by: 'carol', at: T0 + 3 * DAY + 5 * HOUR, label: 'looks-like-key-utf8' });
  r.commit('Use SHA-256 for checksums', { by: 'zoe', at: T0 + 4 * DAY + 20 * HOUR, label: 'looks-like-key-sha' });
  r.commit('Store dates as ISO-8601 strings\n\nRefs SHOP-15 and OPS-7.', {
    by: 'alice',
    at: T0 + 5 * DAY + 9 * HOUR,
    label: 'keys-in-body',
  });
  r.commit('Fix SHOP-12 login redirect', {
    by: 'bob',
    at: T0 + 6 * DAY,
    committer: { by: 'alice', at: T0 + 8 * DAY }, // cherry-picked by someone else, later
    label: 'cherry-picked',
  });
  r.branch('feature/SHOP-123-login');
  r.commit('Wire login screen', { by: 'aliceOld', at: T0 + 9 * DAY, label: 'branch-with-key' });
  r.switch('main');
  return r;
}

/**
 * Relative to FIXTURE_NOW: feature/payments is active (3 days), origin/hotfix/typo
 * aging (34 days, remote only), bugfix/null-check aging with its upstream gone,
 * feature/SHOP-7-export stale (205 days), feature/SHOP-3-search merged,
 * release/1.x one behind its upstream, main one ahead of origin/main. Merged
 * without a merge commit: feature/SHOP-8-filters squash-merged (and deleted on the
 * remote, as hosting services do), feature/SHOP-9-tooltips rebased onto main, and
 * the first of chore/logging's two commits cherry-picked.
 */
function buildBranches(ctx: Context): { repo: RepoBuilder; origin: RepoBuilder } {
  const origin = init(ctx, 'branches-origin.git', { bare: true });
  const r = init(ctx, 'branches');
  r.git(['remote', 'add', 'origin', origin.dir]);
  r.commit('Initial commit', { by: 'bob', at: T0, label: 'root', files: { 'README.md': '# Branches\n' } });
  r.commit('Add payments skeleton', { by: 'alice', at: T0 + DAY });

  r.branch('feature/SHOP-7-export');
  r.commit('SHOP-7 Export orders as CSV', { by: 'carol', at: T0 + 3 * DAY });
  r.commit('SHOP-7 Add export button', { by: 'carol', at: T0 + 5 * DAY, label: 'stale-tip' });
  r.switch('main');
  r.commit('Add order list', { by: 'bob', at: T0 + 20 * DAY });

  r.branch('feature/SHOP-3-search');
  r.commit('SHOP-3 Search index', { by: 'alice', at: T0 + 40 * DAY });
  r.commit('SHOP-3 Search page', { by: 'alice', at: T0 + 45 * DAY, label: 'merged-tip' });
  r.switch('main');
  r.merge(['feature/SHOP-3-search'], "Merge branch 'feature/SHOP-3-search'", { by: 'bob', at: T0 + 60 * DAY });
  r.commit('Tidy order list', { by: 'bob', at: T0 + 100 * DAY });

  r.branch('release/1.x');
  r.commit('Prepare 1.x release', { by: 'bob', at: T0 + 101 * DAY, label: 'behind-tip' });
  r.commit('Bump 1.x patch version', { by: 'bob', at: T0 + 102 * DAY, label: 'behind-upstream' });
  r.git(['push', '-q', '-u', 'origin', 'release/1.x']);
  r.switch('main');
  r.git(['branch', '-f', 'release/1.x', 'release/1.x~1']); // keeps its upstream, now one behind

  r.branch('bugfix/null-check');
  r.commit('Guard against null customer', { by: 'bob', at: T0 + 150 * DAY, label: 'gone-tip' });
  r.git(['push', '-q', '-u', 'origin', 'bugfix/null-check']);
  r.switch('main');

  r.branch('feature/SHOP-8-filters');
  r.commit('SHOP-8 Filter orders by status', { by: 'carol', at: T0 + 120 * DAY, files: { 'src/filters.ts': filtersModule(['status']) } });
  r.commit('SHOP-8 Filter orders by date', {
    by: 'carol',
    at: T0 + 122 * DAY,
    label: 'squashed-tip',
    files: { 'src/filters.ts': filtersModule(['status', 'date']) },
  });
  r.git(['push', '-q', '-u', 'origin', 'feature/SHOP-8-filters']);
  r.switch('main');
  r.branch('feature/SHOP-9-tooltips');
  r.commit('SHOP-9 Tooltip on the export button', { by: 'zoe', at: T0 + 125 * DAY, files: { 'src/tooltips.ts': 'export const exportTip = "CSV";\n' } });
  r.commit('SHOP-9 Tooltip on the search box', {
    by: 'zoe',
    at: T0 + 126 * DAY,
    label: 'rebased-tip',
    files: { 'src/tooltips.ts': 'export const exportTip = "CSV";\nexport const searchTip = "Name or SKU";\n' },
  });
  r.switch('main');
  r.branch('chore/logging');
  r.commit('Log failed payments', { by: 'bob', at: T0 + 130 * DAY, label: 'picked', files: { 'src/log/payments.ts': 'export const logPayments = true;\n' } });
  r.commit('Log slow requests', { by: 'bob', at: T0 + 131 * DAY, label: 'partly-tip', files: { 'src/log/requests.ts': 'export const slowMs = 500;\n' } });
  r.switch('main');
  r.squash('feature/SHOP-8-filters', 'SHOP-8 Order filters (#8)', { by: 'alice', at: T0 + 140 * DAY, label: 'squash-commit' });
  r.cherryPick('feature/SHOP-9-tooltips~1', { by: 'alice', at: T0 + 141 * DAY });
  r.cherryPick('feature/SHOP-9-tooltips', { by: 'alice', at: T0 + 141 * DAY + HOUR, label: 'rebased-copy' });
  r.cherryPick(r.sha('picked'), { by: 'bob', at: T0 + 142 * DAY, label: 'picked-copy' });
  r.commit('Update dependencies', { by: 'alice', at: T0 + 170 * DAY });

  r.branch('hotfix/typo');
  r.commit('Fix typo in checkout', { by: 'bob', at: T0 + 176 * DAY, label: 'remote-only-tip' });
  r.git(['push', '-q', 'origin', 'hotfix/typo']);
  r.switch('main');
  r.git(['branch', '-q', '-D', 'hotfix/typo']);

  r.branch('feature/payments');
  r.commit('Payments: card form', { by: 'alice', at: T0 + 195 * DAY });
  r.commit('Payments: validation', { by: 'alice', at: T0 + 205 * DAY });
  r.git(['push', '-q', '-u', 'origin', 'feature/payments']);
  r.commit('Payments: error states', { by: 'alice', at: T0 + 207 * DAY, label: 'active-tip' });
  r.switch('main');
  r.commit('Release 1.2.0', { by: 'bob', at: T0 + 200 * DAY, label: 'origin-main' });
  r.git(['push', '-q', '-u', 'origin', 'main']);
  r.git(['remote', 'set-head', 'origin', 'main']);
  r.commit('Start 1.3 development', { by: 'alice', at: T0 + 208 * DAY, label: 'head' });

  // Someone deletes bugfix/null-check on the remote, and the squash-merged SHOP-8; a pruning fetch notices.
  origin.git(['branch', '-q', '-D', 'bugfix/null-check', 'feature/SHOP-8-filters']);
  r.git(['fetch', '-q', '--prune', 'origin']);
  return { repo: r, origin };
}

function buildDetached(ctx: Context): RepoBuilder {
  const r = init(ctx, 'detached');
  r.commit('Initial commit', { by: 'bob', at: T0, files: { 'README.md': '# Detached\n' } });
  r.commit('Second commit', { by: 'alice', at: T0 + DAY, label: 'detached-at' });
  r.commit('Third commit', { by: 'alice', at: T0 + 2 * DAY, label: 'main-tip' });
  r.git(['checkout', '-q', '--detach', 'HEAD~1']);
  return r;
}

function buildShallow(ctx: Context, source: RepoBuilder): RepoBuilder {
  const dir = join(ctx.root, 'shallow');
  // file:// so that --depth applies (plain local clones ignore it).
  run(ctx, ctx.root, ['clone', '-q', '--depth', '3', '--no-single-branch', `file://${source.dir}`, dir]);
  return new RepoBuilder(dir, ctx.env);
}

/**
 * A blobless clone has every commit and tree but only the file contents a checkout needed, and git
 * would download the rest from `source` whenever a command needs them (gittree must not let it).
 * Same commits as `source`, so it shares its labels.
 */
function buildPartialClone(ctx: Context, source: RepoBuilder, name: string, options: { bare?: boolean } = {}): FixtureRepo {
  const dir = join(ctx.root, name);
  // file:// so that --filter applies (plain local clones copy everything); GLOBAL_CONFIG's uploadpack.allowFilter serves it.
  run(ctx, ctx.root, ['clone', '-q', '--filter=blob:none', ...(options.bare ? ['--bare'] : []), `file://${source.dir}`, dir]);
  return { dir, shas: source.result().shas };
}

function buildWorktree(ctx: Context): { main: RepoBuilder; linked: RepoBuilder } {
  const main = init(ctx, 'worktree');
  main.commit('Initial commit', { by: 'alice', at: T0, files: { 'README.md': '# Worktree\n' } });
  main.commit('Main work', { by: 'alice', at: T0 + DAY, label: 'main-tip' });
  const linkedDir = join(ctx.root, 'worktree-linked');
  main.git(['worktree', 'add', '-q', '-b', 'wt/feature', linkedDir]);
  const linked = new RepoBuilder(linkedDir, ctx.env);
  linked.commit('Work in the linked worktree', { by: 'bob', at: T0 + 2 * DAY, label: 'linked-tip' });
  return { main, linked };
}

function buildSubmodule(ctx: Context): RepoBuilder {
  const r = init(ctx, 'submodule');
  r.commit('Initial commit', { by: 'alice', at: T0, files: { 'README.md': '# Superproject\n' } });
  // A relative URL resolves against the superproject's folder and keeps .gitmodules (and the SHAs) stable.
  r.git(['submodule', '--quiet', 'add', '../linear', 'vendor/linear']);
  r.commit('Add linear as a submodule', { by: 'alice', at: T0 + DAY, label: 'add-submodule', files: {} });
  return r;
}

/**
 * Both sides change `attempts` in retry.ts (a conflict, resolved to a value
 * neither side had); main also changes `delayMs`, which merges cleanly. Each
 * side changes a different line of limits.ts (a clean 3-way merge), and the
 * merge edits NOTES.md, which neither side touched (an "evil merge"). The last
 * commit only changes indentation.
 */
function buildConflicts(ctx: Context): RepoBuilder {
  const r = init(ctx, 'conflicts');
  // Only ever read for the "view on GitHub" link; nothing is fetched from it.
  r.git(['remote', 'add', 'origin', 'https://github.com/example/shop.git']);
  r.commit('Add retry settings', {
    by: 'alice',
    at: T0,
    label: 'root',
    files: { 'src/retry.ts': retryModule(3, 100), 'src/limits.ts': limitsModule(10, 20), 'NOTES.md': '# Notes\n' },
  });
  r.branch('feature/SHOP-31-retries');
  r.commit('SHOP-31 Retry five times', {
    by: 'bob',
    at: T0 + DAY,
    label: 'feature-tip',
    files: { 'src/retry.ts': retryModule(5, 100), 'src/limits.ts': limitsModule(10, 40) },
  });
  r.switch('main');
  r.commit('Retry once, back off longer', {
    by: 'carol',
    at: T0 + DAY + 2 * HOUR,
    label: 'main-side',
    files: { 'src/retry.ts': retryModule(1, 500), 'src/limits.ts': limitsModule(15, 20) },
  });
  r.mergeResolving(['feature/SHOP-31-retries'], "Merge branch 'feature/SHOP-31-retries'", {
    by: 'alice',
    at: T0 + 2 * DAY,
    label: 'conflict-merge',
    files: { 'src/retry.ts': retryModule(4, 500), 'NOTES.md': '# Notes\n\nRetries settled at 4.\n' },
  });
  // Whitespace only: the merged limits (main's rate, the feature's burst), indented by four.
  r.commit('Indent limits by four spaces', {
    by: 'zoe',
    at: T0 + 3 * DAY,
    label: 'head',
    files: { 'src/limits.ts': limitsModule(15, 40).replace(/^ {2}/gm, '    ') },
  });
  return r;
}

/**
 * PLAN §8 blame: `src/cart.ts` (born `src/basket.ts`) changed by four people over 200 days. A
 * merge brings a tax branch together with rounding on main; `formatPrice` moves in from
 * `src/money.ts` (git blame -C follows it), `describe` moves within the file (-M follows it), and a
 * reindent that changed every indented line is listed in `.git-blame-ignore-revs`, next to a hash
 * that isn't a commit here and a line that isn't a hash.
 */
function buildBlame(ctx: Context): RepoBuilder {
  const r = init(ctx, 'blame');
  r.commit('Start the basket', {
    by: 'bob',
    at: T0,
    label: 'root',
    files: { 'README.md': '# Blame\n', 'src/basket.ts': cartModule({}), 'src/money.ts': moneyModule(true) },
  });
  r.commit('Add discounts', { by: 'alice', at: T0 + 30 * DAY, label: 'discounts', files: { 'src/basket.ts': cartModule({ discounts: true }) } });
  r.commit('Rename basket to cart', {
    by: 'carol',
    at: T0 + 60 * DAY,
    label: 'rename',
    files: { 'src/basket.ts': null, 'src/cart.ts': cartModule({ discounts: true, cart: true }) },
  });
  r.branch('feature/tax');
  r.commit('Add tax', { by: 'zoe', at: T0 + 90 * DAY, label: 'tax', files: { 'src/cart.ts': cartModule({ discounts: true, cart: true, tax: true }) } });
  r.switch('main');
  r.commit('Round totals', { by: 'bob', at: T0 + 100 * DAY, label: 'round', files: { 'src/cart.ts': cartModule({ discounts: true, cart: true, round: true }) } });
  r.merge(['feature/tax'], "Merge branch 'feature/tax'", { by: 'alice', at: T0 + 110 * DAY, label: 'merge' });
  const merged = { discounts: true, cart: true, tax: true, round: true };
  r.commit('Move formatPrice into the cart', {
    by: 'carol',
    at: T0 + 130 * DAY,
    label: 'move-in',
    files: { 'src/money.ts': moneyModule(false), 'src/cart.ts': cartModule({ ...merged, formatPrice: true }) },
  });
  const moved = { ...merged, formatPrice: true, describeLast: true };
  r.commit('Put describe last', { by: 'bob', at: T0 + 140 * DAY, label: 'reorder', files: { 'src/cart.ts': cartModule(moved) } });
  r.commit('Indent with four spaces', { by: 'zoe', at: T0 + 160 * DAY, label: 'reindent', files: { 'src/cart.ts': cartModule({ ...moved, indent: 4 }) } });
  r.commit('Skip the reindent in blame', {
    by: 'zoe',
    at: T0 + 161 * DAY,
    label: 'ignore-revs',
    files: {
      '.git-blame-ignore-revs': `# Indent with four spaces\n${r.sha('reindent')}\n\n# Not a commit here, and not a hash:\n${'0'.repeat(40)}\nnot-a-hash\n`,
    },
  });
  r.commit('Clamp negative quantities', {
    by: 'alice',
    at: T0 + 200 * DAY,
    label: 'head',
    files: { 'src/cart.ts': cartModule({ ...moved, indent: 4, clamp: true }) },
  });
  return r;
}

/**
 * PLAN §8 Stats. On main, merges left out: 17 commits (bob 5, alice 4 of which one under her old
 * identity, carol 5, zoë 3); bob's "Update dependencies" changes only the lockfile. Excluded paths:
 * the lockfile and dist/ (+70 lines in all). A binary logo, a rename that changes one line, a deletion,
 * two merges (one Bitbucket-style), a squash commit (`(#12)`), a v1.0.0 tag and an unmerged branch
 * with one more commit. Most commits are at 09:00 UTC; bob's "Tune cache" is 22:00 on his clock.
 */
function buildStats(ctx: Context, name = 'stats', options: { objectFormat?: 'sha256' } = {}): RepoBuilder {
  const r = init(ctx, name, options);
  r.commit('Initial commit', {
    by: 'bob',
    at: T0,
    label: 'root',
    files: {
      'README.md': '# Stats\n\nA small app.\n',
      'src/app.ts': numberedLines('app', 10),
      'package.json': numberedLines('pkg', 4),
      'package-lock.json': numberedLines('lock', 20),
      '.mailmap': 'Alice Smith <alice@example.com> alice <alice@old-laptop.local>\n',
    },
  });
  r.commit('Add API client', { by: 'alice', at: T0 + DAY + 2 * HOUR, label: 'client', files: { 'src/api/client.ts': numberedLines('client', 15) } });
  r.commit('Update dependencies', { by: 'bob', at: T0 + 2 * DAY, label: 'lockfile-only', files: { 'package-lock.json': numberedLines('lock', 24) } });
  r.commit('Build the app', {
    by: 'carol',
    at: T0 + 3 * DAY,
    label: 'mixed',
    files: { 'src/app.ts': numberedLines('app', 12), 'dist/app.js': numberedLines('dist', 40) },
  });
  r.commit('Add logo', { by: 'zoe', at: T0 + 5 * DAY + 3 * HOUR, label: 'binary', files: { 'assets/logo.png': fakePng(3) } });

  r.branch('feature/login');
  r.commit('Login form', { by: 'alice', at: T0 + 8 * DAY, label: 'login-form', files: { 'src/login.ts': numberedLines('login', 8) } });
  r.commit('Login API', { by: 'aliceOld', at: T0 + 9 * DAY, label: 'old-identity', files: { 'src/api/login.ts': numberedLines('session', 6) } });
  r.switch('main');
  r.commit('Fix README typo', { by: 'bob', at: T0 + 9 * DAY + 5 * HOUR, label: 'typo', files: { 'README.md': '# Stats\n\nA small web app.\n' } });
  r.merge(['feature/login'], "Merge branch 'feature/login'", { by: 'bob', at: T0 + 11 * DAY, label: 'merge-login' });

  r.commit('Add helpers', { by: 'carol', at: T0 + 15 * DAY, label: 'helpers', files: { 'src/util.ts': numberedLines('util', 20) } });
  r.commit('Move helpers to lib', {
    by: 'carol',
    at: T0 + 16 * DAY,
    label: 'rename',
    files: { 'src/util.ts': null, 'src/lib/util.ts': numberedLines('util', 21) },
  });
  r.commit('Add search (#12)', { by: 'zoe', at: T0 + 30 * DAY, label: 'squash', files: { 'src/search.ts': numberedLines('search', 30) } });

  r.branch('feature/cart');
  r.commit('Cart model', { by: 'carol', at: T0 + 40 * DAY, label: 'cart-model', files: { 'src/cart/model.ts': numberedLines('model', 12) } });
  r.commit('Cart page', { by: 'carol', at: T0 + 45 * DAY, label: 'cart-page', files: { 'src/cart/page.ts': numberedLines('page', 9) } });
  r.switch('main');
  r.merge(['feature/cart'], 'Merged in feature/cart (pull request #4)', { by: 'alice', at: T0 + 50 * DAY, label: 'merge-cart' });

  // Monday 22:00 on bob's clock (UTC-5): Tuesday 03:00 UTC.
  r.commit('Tune cache', { by: 'bob', at: T0 + 63 * DAY + 18 * HOUR, label: 'late', files: { 'src/app.ts': numberedLines('app', 15) } });
  r.commit('Release 1.0', {
    by: 'bob',
    at: T0 + 100 * DAY,
    label: 'release',
    files: { 'package.json': numberedLines('pkg', 5), 'package-lock.json': numberedLines('lock', 30) },
  });
  r.tag('v1.0.0', { message: 'Release 1.0', by: 'bob', at: T0 + 100 * DAY + HOUR });
  r.commit('Remove search', { by: 'zoe', at: T0 + 101 * DAY, label: 'remove', files: { 'src/search.ts': null } });

  r.branch('feature/wip');
  r.commit('WIP: export', { by: 'zoe', at: T0 + 120 * DAY, label: 'wip', files: { 'src/export.ts': numberedLines('export', 5) } });
  r.switch('main');
  r.commit('Polish API errors', { by: 'alice', at: T0 + 150 * DAY, label: 'head', files: { 'src/api/client.ts': numberedLines('client', 18) } });
  return r;
}

/**
 * The `stats` history in a SHA-256 repository, where every object id has 64 hex characters: the same
 * main branch, people and changes, so each view can be checked against `stats`. A branch off main
 * adds a `.git-blame-ignore-revs` that lists "Tune cache" by its 64-character hash.
 */
function buildSha256(ctx: Context): RepoBuilder {
  const r = buildStats(ctx, 'sha256', { objectFormat: 'sha256' });
  r.branch('chore/blame-ignore-revs');
  r.commit('Skip the cache tuning in blame', {
    by: 'zoe',
    at: T0 + 151 * DAY,
    label: 'ignore-revs',
    files: { '.git-blame-ignore-revs': `# Tune cache\n${r.sha('late')}\n` },
  });
  r.switch('main');
  return r;
}

/**
 * PLAN §8 "Uncommitted changes": a working tree with something in every group. Staged: an edit, a new
 * file, a deletion and a rename with an edit; unstaged: an edit, a deletion, a mode change and a
 * binary edit; src/both.ts staged and then edited again; untracked: text (one file in a folder, one
 * with a space and non-ASCII letters), an empty file, binary bytes and a symlink. `origin/main` (never
 * fetched) is a commit behind main. Two stashes: stash@{1} "On feature/cache: Try a cache", made on
 * the root commit on a branch deleted since (a staged new file and an edit); stash@{0}, git's own
 * "WIP on main: …" on HEAD, with an edit, a staged edit and an untracked file (`-u`).
 */
function buildChanges(ctx: Context): RepoBuilder {
  const r = init(ctx, 'changes');
  // Only read for the upstream and the hosting link; nothing is fetched from it.
  r.git(['remote', 'add', 'origin', 'https://github.com/example/changes.git']);
  r.commit('Start the app', {
    by: 'alice',
    at: T0,
    label: 'root',
    files: {
      'README.md': '# Changes\n\nA working tree with something in every group.\n',
      'src/app.ts': numberedLines('app', 12),
      'src/util.ts': numberedLines('util', 8),
      'src/both.ts': numberedLines('both', 6),
      'src/old-name.ts': numberedLines('moved', 10),
      'docs/drop.md': '# Dropped\n\nStaged for deletion.\n',
      'docs/notes.md': '# Notes\n\nDeleted from disk, not staged.\n',
      'scripts/run.sh': '#!/bin/sh\necho run\n',
      'assets/logo.png': fakePng(1),
    },
  });
  r.git(['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  r.git(['branch', '--quiet', '--set-upstream-to=origin/main']);
  r.commit('Tune the util constants', { by: 'bob', at: T0 + DAY, label: 'head', files: { 'src/util.ts': numberedLines('util', 9) } });

  // Stashes, made before the changes below.
  r.branch('feature/cache', r.sha('root'));
  r.edit({
    'src/util.ts': `${numberedLines('util', 8)}export const cacheSize = 64;\n`,
    'src/cache.ts': 'export const cache = new Map<string, string>();\n',
  });
  r.git(['add', '--', 'src/cache.ts']);
  r.stash({ by: 'alice', at: T0 + DAY + 2 * HOUR, message: 'Try a cache', label: 'stash-cache' });
  r.switch('main');
  r.git(['branch', '-q', '-D', 'feature/cache']);
  r.edit({
    'README.md': '# Changes\n\nA working tree with something in every group, and two stashes.\n',
    'src/app.ts': numberedLines('app', 12).replace('app7 = 7', 'app7 = 70'),
    'notes/scratch.md': '# Scratch\n\nSaved with git stash -u.\n',
  });
  r.git(['add', '--', 'README.md']);
  r.stash({ by: 'bob', at: T0 + DAY + 5 * HOUR, untracked: true, label: 'stash-wip' });

  // Staged.
  r.edit({
    'src/app.ts': numberedLines('app', 12).replace('app3 = 3', 'app3 = 30'),
    'src/new.ts': "export const fresh = 'new';\nexport const count = 2;\n",
    'src/both.ts': numberedLines('both', 6).replace('both2 = 2', 'both2 = 20'),
  });
  r.git(['add', '--', 'src/app.ts', 'src/new.ts', 'src/both.ts']);
  r.git(['rm', '-q', '--', 'docs/drop.md']);
  r.git(['mv', 'src/old-name.ts', 'src/renamed.ts']);
  r.edit({ 'src/renamed.ts': numberedLines('moved', 10).replace('moved10 = 10', 'moved10 = 100') });
  r.git(['add', '--', 'src/renamed.ts']);
  // Unstaged.
  r.edit({
    'src/both.ts': numberedLines('both', 6).replace('both2 = 2', 'both2 = 20').replace('both5 = 5', 'both5 = 50'),
    'src/util.ts': `${numberedLines('util', 9)}export const util10 = 10;\n`,
    'docs/notes.md': null,
    'scripts/run.sh': { executable: '#!/bin/sh\necho run\n' },
    'assets/logo.png': fakePng(2),
  });
  // Untracked.
  r.edit({
    'TODO.md': '# To do\n\n- Ship the Changes view\n',
    'drafts/idea.txt': 'An idea\nwith two lines',
    'drafts/spaced ü.md': '# Spaced ü\n',
    'empty.txt': '',
    'data.bin': new Uint8Array([0, 1, 2, 3, 0, 255]),
    'readme-link': { symlink: 'README.md' },
  });
  return r;
}

/**
 * A merge that stopped at conflicts (MERGE_HEAD and MERGE_MSG stay): both sides changed
 * src/config.ts (both modified) and added src/added.ts (both added); main changed docs/old.md, which
 * the feature deleted (deleted by them), and deleted docs/legacy.md, which the feature changed
 * (deleted by us). The feature's src/feature.ts merged cleanly and is staged.
 */
function buildMerging(ctx: Context): RepoBuilder {
  const r = init(ctx, 'merging');
  r.commit('Start the config', {
    by: 'carol',
    at: T0,
    label: 'root',
    files: { 'src/config.ts': 'export const retries = 3;\nexport const timeout = 30;\n', 'docs/old.md': '# Old\n', 'docs/legacy.md': '# Legacy\n' },
  });
  r.branch('feature/SHOP-40-config');
  r.commit('SHOP-40 Retry more, drop the old docs', {
    by: 'bob',
    at: T0 + DAY,
    label: 'feature-tip',
    files: {
      'src/config.ts': 'export const retries = 5;\nexport const timeout = 30;\n',
      'src/added.ts': "export const added = 'feature';\n",
      'src/feature.ts': 'export const feature = true;\n',
      'docs/old.md': null,
      'docs/legacy.md': '# Legacy\n\nStill needed.\n',
    },
  });
  r.switch('main');
  r.commit('Retry once, update the docs', {
    by: 'carol',
    at: T0 + DAY + 2 * HOUR,
    label: 'head',
    files: {
      'src/config.ts': 'export const retries = 1;\nexport const timeout = 30;\n',
      'src/added.ts': "export const added = 'main';\n",
      'docs/old.md': '# Old\n\nUpdated on main.\n',
      'docs/legacy.md': null,
    },
  });
  try {
    r.git(['merge', '--no-ff', '--no-commit', 'feature/SHOP-40-config']);
  } catch {
    // exit 1: the conflicts stay for the Changes view
  }
  return r;
}

// ---------------------------------------------------------------------------
// Builder

interface Context {
  root: string;
  env: NodeJS.ProcessEnv;
}

type FileContent = string | Uint8Array | { executable: string } | { symlink: string } | null;

interface CommitOptions {
  by: Person;
  at: number;
  /** Files to write (null deletes). Default: a new note file named after the message. */
  files?: Record<string, FileContent>;
  /** Defaults to the author at the same time. */
  committer?: { by: Person; at: number };
  label?: string;
}

class RepoBuilder {
  readonly dir: string;
  readonly #env: NodeJS.ProcessEnv;
  readonly #shas: Record<string, string> = {};
  #notes = 0;

  constructor(dir: string, env: NodeJS.ProcessEnv) {
    this.dir = dir;
    this.#env = env;
  }

  git(args: readonly string[], extraEnv: NodeJS.ProcessEnv = {}): string {
    return execGit(this.dir, { ...this.#env, ...extraEnv }, args);
  }

  sha(label: string): string {
    const sha = this.#shas[label];
    if (!sha) throw new Error(`no commit labelled ${label} in ${this.dir}`);
    return sha;
  }

  result(): FixtureRepo {
    return { dir: this.dir, shas: { ...this.#shas } };
  }

  commit(message: string, options: CommitOptions): void {
    this.#write(options.files ?? { [`notes/${slug(message)}.md`]: `${message} (${++this.#notes})\n` });
    this.git(['add', '-A']);
    const committer = options.committer ?? options;
    this.git(['commit', '-q', '-m', message], {
      ...identity('AUTHOR', options.by, options.at),
      ...identity('COMMITTER', committer.by, committer.at),
    });
    this.#label(options.label);
  }

  merge(
    revs: readonly string[],
    message: string,
    options: { by: Person; at: number; label?: string; allowUnrelated?: boolean },
  ): void {
    const args = ['merge', '-q', '--no-ff', '--no-edit', '-m', message];
    if (options.allowUnrelated) args.push('--allow-unrelated-histories');
    this.git([...args, ...revs], { ...identity('AUTHOR', options.by, options.at), ...identity('COMMITTER', options.by, options.at) });
    this.#label(options.label);
  }

  /** Merges with --no-commit, lets conflicts happen, writes the resolution and commits the merge. */
  mergeResolving(
    revs: readonly string[],
    message: string,
    options: { by: Person; at: number; label?: string; files: Record<string, FileContent> },
  ): void {
    const env = { ...identity('AUTHOR', options.by, options.at), ...identity('COMMITTER', options.by, options.at) };
    try {
      this.git(['merge', '-q', '--no-ff', '--no-commit', ...revs], env);
    } catch {
      // exit 1: conflicts, which the files below resolve
    }
    this.#write(options.files);
    this.git(['add', '-A']);
    this.git(['commit', '-q', '--no-edit', '-m', message], env);
    this.#label(options.label);
  }

  /** Commits `branch`'s whole change as one commit (`git merge --squash`), as a hosting service's squash merge does. */
  squash(branch: string, message: string, options: { by: Person; at: number; label?: string }): void {
    this.git(['merge', '-q', '--squash', branch]);
    this.git(['commit', '-q', '-m', message], { ...identity('AUTHOR', options.by, options.at), ...identity('COMMITTER', options.by, options.at) });
    this.#label(options.label);
  }

  /** Copies a commit onto HEAD, as a rebase does: its author stays, `options` commits it. */
  cherryPick(rev: string, options: { by: Person; at: number; label?: string }): void {
    this.git(['cherry-pick', rev], identity('COMMITTER', options.by, options.at));
    this.#label(options.label);
  }

  /** `git stash push`, with `message` or git's own "WIP on …"; `untracked` saves the untracked files too (-u). Records the stash under `label`. */
  stash(options: { by: Person; at: number; message?: string; untracked?: boolean; label: string }): void {
    const args = ['stash', 'push', '-q', ...(options.untracked ? ['--include-untracked'] : []), ...(options.message ? ['-m', options.message] : [])];
    this.git(args, { ...identity('AUTHOR', options.by, options.at), ...identity('COMMITTER', options.by, options.at) });
    if (this.#shas[options.label]) throw new Error(`duplicate label ${options.label} in ${this.dir}`);
    this.#shas[options.label] = this.git(['rev-parse', 'refs/stash']);
  }

  /** Creates a branch at `start` (default: HEAD) and checks it out. */
  branch(name: string, start?: string): void {
    this.git(['checkout', '-q', '-b', name, ...(start ? [start] : [])]);
  }

  switch(name: string): void {
    this.git(['checkout', '-q', name]);
  }

  /** Starts a new, empty history on `name`. */
  orphan(name: string): void {
    this.git(['checkout', '-q', '--orphan', name]);
    this.git(['rm', '-q', '-r', '-f', '--ignore-unmatch', '.']);
  }

  /** Annotated when a message is given, lightweight otherwise. Records `tag:<name>`. */
  tag(name: string, options: { message?: string; by?: Person; at?: number } = {}): void {
    if (options.message === undefined) {
      this.git(['tag', name]);
    } else {
      this.git(['tag', '-a', name, '-m', options.message], identity('COMMITTER', options.by ?? 'bob', options.at ?? T0));
    }
    this.#shas[`tag:${name}`] = this.git(['rev-parse', name]);
  }

  /** Records HEAD under `label`, if given. */
  #label(label: string | undefined): void {
    if (!label) return;
    if (this.#shas[label]) throw new Error(`duplicate label ${label} in ${this.dir}`);
    this.#shas[label] = this.git(['rev-parse', 'HEAD']);
  }

  /** Changes the working tree without staging anything; null deletes the file from disk only. */
  edit(files: Record<string, FileContent>): void {
    for (const [path, content] of Object.entries(files)) {
      if (content === null) rmSync(join(this.dir, path), { force: true });
      else this.#put(path, content);
    }
  }

  #write(files: Record<string, FileContent>): void {
    for (const [path, content] of Object.entries(files)) {
      if (content === null) this.git(['rm', '-q', '-r', '--', path]);
      else this.#put(path, content);
    }
  }

  #put(path: string, content: Exclude<FileContent, null>): void {
    const full = join(this.dir, path);
    mkdirSync(dirname(full), { recursive: true });
    rmSync(full, { force: true }); // replaces files and symlinks alike
    if (typeof content === 'string' || content instanceof Uint8Array) {
      writeFileSync(full, content);
    } else if ('symlink' in content) {
      symlinkSync(content.symlink, full);
    } else {
      writeFileSync(full, content.executable);
      chmodSync(full, 0o755);
    }
  }
}

function init(ctx: Context, name: string, options: { bare?: boolean; objectFormat?: 'sha256' } = {}): RepoBuilder {
  const dir = join(ctx.root, name);
  const format = options.objectFormat ? [`--object-format=${options.objectFormat}`] : [];
  run(ctx, ctx.root, ['init', '-q', '-b', 'main', ...format, ...(options.bare ? ['--bare'] : []), dir]);
  return new RepoBuilder(dir, ctx.env);
}

function run(ctx: Context, cwd: string, args: readonly string[]): string {
  return execGit(cwd, ctx.env, args);
}

function identity(role: 'AUTHOR' | 'COMMITTER', who: Person, at: number): NodeJS.ProcessEnv {
  const person = PEOPLE[who];
  return {
    [`GIT_${role}_NAME`]: person.name,
    [`GIT_${role}_EMAIL`]: person.email,
    [`GIT_${role}_DATE`]: `@${at} ${person.tz}`,
  };
}

function slug(message: string): string {
  const subject = message.split('\n', 1)[0] ?? message;
  return subject.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'note';
}

// ---------------------------------------------------------------------------
// Content generators (deterministic)

function numberedLines(prefix: string, count: number): string {
  return Array.from({ length: count }, (_, i) => `export const ${prefix}${i + 1} = ${i + 1};\n`).join('');
}

/** ~30 lines; each version changes a couple, so renames between versions stay detectable. */
function authModule(version: number): string {
  const lines = [
    "import { post } from './http';",
    '',
    'export interface Credentials {',
    '  user: string;',
    '  pass: string;',
    '}',
    '',
    `export const AUTH_VERSION = ${version};`,
    '',
    'export async function login({ user, pass }: Credentials) {',
    "  const response = await post('/api/session', { user, pass });",
    '  if (!response.ok) {',
    "    throw new Error('login failed');",
    '  }',
    '  return response.json();',
    '}',
    '',
    'export async function logout() {',
    "  await post('/api/session/end', {});",
    '}',
    '',
    'export function isExpired(expiresAt: number, now = Date.now()) {',
    '  return expiresAt <= now;',
    '}',
    '',
    'export function bearer(token: string) {',
    '  return `Bearer ${token}`;',
    '}',
  ];
  if (version >= 3) lines.push('', 'export const REFRESH_WINDOW_MS = 60_000;');
  return `${lines.join('\n')}\n`;
}

const FORMAT_PRICE = [
  'export function formatPrice(cents: number): string {',
  '  const euros = Math.floor(cents / 100);',
  "  const rest = String(cents % 100).padStart(2, '0');",
  '  return `${euros}.${rest} ${CURRENCY}`;',
  '}',
];

function moneyModule(withFormatPrice: boolean): string {
  return [`export const CURRENCY = 'EUR';`, ...(withFormatPrice ? ['', ...FORMAT_PRICE] : [])].join('\n') + '\n';
}

interface CartVersion {
  discounts?: boolean;
  /** describe() says "in the cart" (the rename commit's edit). */
  cart?: boolean;
  tax?: boolean;
  round?: boolean;
  /** formatPrice lives here, moved in from money.ts. */
  formatPrice?: boolean;
  describeLast?: boolean;
  /** Spaces per level. Default 2. */
  indent?: number;
  clamp?: boolean;
}

/** The blame fixture's cart module, ~40 lines in its last version. */
function cartModule(v: CartVersion): string {
  const describe = [
    'export function describe(items: Item[]): string {',
    '  return `${items.length} items' + (v.cart ? ' in the cart' : '') + ', ${formatPrice(total(items))}`;',
    '}',
  ];
  const lines = [
    v.formatPrice ? "import { CURRENCY } from './money';" : "import { formatPrice } from './money';",
    '',
    'export interface Item {',
    '  sku: string;',
    '  price: number;',
    '  quantity: number;',
    '}',
    '',
    ...(v.tax ? ['export const TAX_RATE = 0.21;', ''] : []),
    'export function total(items: Item[]): number {',
    '  let sum = 0;',
    '  for (const item of items) {',
    `    sum += item.price * ${v.clamp ? 'Math.max(0, item.quantity)' : 'item.quantity'};`,
    '  }',
    `  return ${v.round ? 'Math.round(sum)' : 'sum'};`,
    '}',
    ...(v.discounts ? ['', 'export function discounted(items: Item[], percent: number): number {', '  return total(items) * (1 - percent / 100);', '}'] : []),
    ...(v.describeLast ? [] : ['', ...describe]),
    ...(v.tax ? ['', 'export function withTax(amount: number): number {', '  return Math.round(amount * (1 + TAX_RATE));', '}'] : []),
    ...(v.formatPrice ? ['', ...FORMAT_PRICE] : []),
    ...(v.describeLast ? ['', ...describe] : []),
  ];
  const indent = v.indent ?? 2;
  return lines.map((line) => line.replace(/^ +/, (spaces) => ' '.repeat((spaces.length / 2) * indent))).join('\n') + '\n';
}

function filtersModule(fields: readonly string[]): string {
  return `export const orderFilters = [${fields.map((field) => `'${field}'`).join(', ')}];\n`;
}

function retryModule(attempts: number, delayMs: number): string {
  return [
    'export const RETRY = {',
    `  attempts: ${attempts},`,
    '  // Delay before the first retry; doubles after each attempt.',
    '  // Kept short so tests stay fast.',
    '  // Raise it for slow networks.',
    `  delayMs: ${delayMs},`,
    '};',
    '',
  ].join('\n');
}

function limitsModule(perSecond: number, burst: number): string {
  return [
    'export const LIMITS = {',
    `  perSecond: ${perSecond},`,
    '  // Requests above the rate are queued,',
    '  // up to the burst size; the rest fail.',
    '  queue: true,',
    '  log: false,',
    `  burst: ${burst},`,
    '};',
    '',
  ].join('\n');
}

function csvRows(count: number, seed: number): string {
  const rows = ['id,sku,quantity,price'];
  for (let i = 1; i <= count; i++) rows.push(`${i},SKU-${(i * 7919 + seed) % 10_000},${(i * seed) % 17},${((i * 31 + seed) % 9_999) / 100}`);
  return `${rows.join('\n')}\n`;
}

/** PNG signature and header chunk, then seeded noise: binary to git (it contains NUL bytes). */
function fakePng(seed: number): Uint8Array {
  const header = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52];
  const bytes = new Uint8Array(header.length + 2048);
  bytes.set(header);
  let state = seed >>> 0;
  for (let i = header.length; i < bytes.length; i++) {
    // mulberry32
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    bytes[i] = (t ^ (t >>> 14)) & 0xff;
  }
  return bytes;
}
