// `pnpm bench [path] [--runs n] [--throttle n] [--no-build]`: times gittree against PLAN's performance
// budget (§11) in Chromium and prints each number next to its budget. Without a path it measures a
// pinned copy of git-lfs (v3.8.1: 9,823 commits, a quarter of them merges), cloned into .bench/ on the
// first run, so every run measures the same commits. gittree is built into .bench/build first (dist/
// stays as it is), and each run's numbers are saved, so the next run can say what changed.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, release, totalmem } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { chromium, type Browser, type BrowserContext, type CDPSession, type Page } from '@playwright/test';

import { buildGittree } from './lib/build.ts';
import { startBuilt, type Running } from './lib/gittree.ts';

const HELP = `Usage: pnpm bench [path] [options]

Times gittree in Chromium against the performance budget in PLAN.md §11. Without a path, it
measures a pinned copy of git-lfs, cloned into .bench/ on the first run (about 21 MB).

Options:
      --runs <n>       Runs per measurement (default: 5)
      --throttle <n>   Slow the browser's CPU down n times, like an older laptop (e.g. 4)
      --no-build       Measure the last build in .bench/build instead of building first
  -h, --help           Show this help
`;

// A repository path is the user's (pnpm runs scripts in the package folder and keeps the user's in
// INIT_CWD); everything else is relative to gittree's own folder.
const userCwd = process.env.INIT_CWD ?? process.cwd();
process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const BENCH = resolve('.bench');
const PINNED = { name: 'git-lfs', tag: 'v3.8.1', url: 'https://github.com/git-lfs/git-lfs.git', size: 'about 21 MB' };

/** PLAN §11: graph interactive < 1.5 s after open · 60 fps scrolling · commit details < 150 ms · diff < 300 ms · stats < 10 s cold, ≤ 400 ms warm. */
const BUDGET = { graph: 1_500, fps: 58, details: 150, diff: 300, statsCold: 10_000, statsWarm: 400 };
/** A 1440×900 window, as on a laptop. */
const VIEWPORT = { width: 1440, height: 900 };
const SCROLL_SECONDS = 2;
/** Pixels per frame: 2,400 px (about 85 commits) a second, a brisk scroll. */
const SCROLL_STEP = 40;

interface Measured {
  median: number;
  worst: number;
  /** The median time of gittree's own API request (the browser's resource timing). */
  server: number | null;
  samples: number;
}

interface Results {
  graph: Measured;
  scroll: { fps: number; worstFps: number; p95: number };
  details: Measured;
  diff: Measured;
  statsCold: Measured;
  statsWarm: Measured;
}

interface Saved {
  when: string;
  gittree: string;
  repo: string;
  machine: string;
  throttle: number;
  runs: number;
  results: Results;
}

// The scripts the bench runs in the page. They are strings: the tsconfig for scripts has no DOM types.

/** Resolves at the frame after `check()` comes true (rendered, about to be painted), with performance.now(). */
const UNTIL = `(check, timeout) => new Promise((resolve, reject) => {
  const test = () => { try { return Boolean(check()); } catch { return false; } };
  const done = () => requestAnimationFrame(() => resolve(performance.now()));
  if (test()) return done();
  const observer = new MutationObserver(() => {
    if (!test()) return;
    observer.disconnect();
    clearTimeout(timer);
    done();
  });
  observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  const timer = setTimeout(() => {
    observer.disconnect();
    reject(new Error('timed out after ' + timeout + ' ms waiting for ' + check));
  }, timeout);
})`;

/**
 * The browser's timing of gittree's API request that `test` picks, the latest one. It can come in a
 * moment after the view is drawn (once the response has ended), so it waits up to 5 seconds.
 */
const REQUEST = `async (test) => {
  for (let waited = 0; waited <= 5000; waited += 10) {
    const found = performance.getEntriesByType('resource').filter(test).at(-1);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('no timing for the request ' + test);
}`;

/**
 * Before the page's own scripts: notes when the first commits and their lanes are drawn, then posts a
 * click on the second commit (behind whatever work the page has queued, as a user's click would be)
 * and notes when it's selected on screen. That's when the graph is interactive.
 */
const GRAPH_MARKS = `(() => {
  const marks = (window.__bench = { interactive: null });
  const row = () => document.querySelector('[data-commit-list] [role=option][data-row="1"]');
  const watch = (check, then) => {
    const observer = new MutationObserver(() => {
      if (!check()) return;
      observer.disconnect();
      then();
    });
    observer.observe(document, { subtree: true, childList: true, attributes: true });
  };
  watch(() => row() && document.querySelector('[data-node]'), () => {
    requestAnimationFrame(() => {
      setTimeout(() => {
        const selected = () => row()?.getAttribute('aria-selected') === 'true';
        const done = () => requestAnimationFrame(() => (marks.interactive = performance.now()));
        watch(selected, done);
        row().click();
      }, 0);
    });
  });
})()`;

/** Selects the commit in a row, then opens the diff of its first text file that loads without asking. */
const selectAndDiff = (row: number) => `(async () => {
  const until = ${UNTIL};
  const requestFor = ${REQUEST};
  const item = document.querySelector('[data-commit-list] [role=option][data-row="${row}"]');
  if (!item) throw new Error('row ${row} is not in the commit list');
  const sha = item.getAttribute('data-sha');
  const panel = () => document.querySelector('aside[aria-label="Selected commit"]');
  const started = performance.now();
  item.click();
  const shown = await until(
    () => panel().querySelector('code[title]').title === sha && /\\(\\d/.test(panel().querySelector('section[aria-label="Changed files"] h3').textContent),
    30000,
  );
  const request = await requestFor((entry) => entry.name.includes('/commits/' + sha));
  const details = await (await fetch(request.name)).json();
  const file = (details.compare?.files ?? []).find((file) => {
    const lines = (file.additions ?? 0) + (file.deletions ?? 0);
    return !file.binary && lines > 0 && lines <= 2000;
  });
  const result = { details: shown - started, detailsServer: request.duration, diff: null, diffServer: null };
  if (!file) return result;
  const button = [...panel().querySelectorAll('section[aria-label="Changed files"] button[data-path]')].find((b) => b.getAttribute('data-path') === file.path);
  const opened = performance.now();
  button.click();
  const loaded = await until(
    () => [...document.querySelectorAll('section[aria-label="Diff"] [aria-label]')].some((el) => el.getAttribute('aria-label') === 'Changes in ' + file.path && el.querySelector('[data-line]')),
    30000,
  );
  const diff = await requestFor((entry) => entry.name.includes('/diff?') && new URL(entry.name).searchParams.get('sha') === sha);
  return { ...result, diff: loaded - opened, diffServer: diff.duration };
})()`;

/** Scrolls the commit list for a while, turning at either end; returns the time between frames. */
const scroll = (seconds: number, step: number) => `(async () => {
  const list = document.querySelector('[data-commit-list]');
  const max = list.scrollHeight - list.clientHeight;
  let direction = list.scrollTop > max / 2 ? -1 : 1;
  const frames = [];
  await new Promise((resolve) => {
    const tick = (time) => {
      frames.push(time);
      if (time - frames[0] >= ${seconds * 1000}) return resolve();
      let next = list.scrollTop + direction * ${step};
      if (next <= 0 || next >= max) {
        direction = -direction;
        next = Math.min(max, Math.max(0, next));
      }
      list.scrollTop = next;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  return frames.slice(1).map((time, i) => time - frames[i]);
})()`;

/** Waits for Stats to show the counted history; times it from the stats request. */
const STATS_SHOWN = `(async () => {
  const until = ${UNTIL};
  const requestFor = ${REQUEST};
  const shown = await until(() => {
    const body = document.querySelector('[data-stats-body]');
    const status = document.querySelector('[data-stats-status]');
    return body && !body.classList.contains('opacity-60') && / in all$/.test(status.textContent.trim());
  }, 600000);
  const request = await requestFor((entry) => new URL(entry.name).pathname.endsWith('/stats'));
  return { shown: shown - request.startTime, server: request.duration };
})()`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  allowNegative: true,
  options: {
    runs: { type: 'string', default: '5' },
    throttle: { type: 'string', default: '1' },
    build: { type: 'boolean', default: true },
    help: { type: 'boolean', short: 'h', default: false },
  },
});
if (values.help) {
  process.stdout.write(HELP);
  process.exit(0);
}
const runs = Number(values.runs);
const throttle = Number(values.throttle);
if (!Number.isInteger(runs) || runs < 1 || runs > 50) fail(`--runs must be a whole number from 1 to 50, got ${values.runs}`);
if (!Number.isFinite(throttle) || throttle < 1 || throttle > 20) fail(`--throttle must be a number from 1 to 20, got ${values.throttle}`);

const repo = positionals[0] !== undefined ? resolve(userCwd, positionals[0]) : ensurePinned();
const label = positionals[0] !== undefined ? basename(repo) : `${PINNED.name} ${PINNED.tag}`;
const facts = repoFacts(repo);
const resultsFile = join(
  BENCH,
  'results',
  `${positionals[0] !== undefined ? `${basename(repo)}-${createHash('sha256').update(repo).digest('hex').slice(0, 8)}` : `${PINNED.name}-${PINNED.tag}`}${throttle > 1 ? `-cpu${throttle}x` : ''}.json`,
);

say(`gittree bench: ${label}, ${count(facts.commits)} commits (${count(facts.merges)} merges), ${count(facts.refs)} refs`);
let cli = join(BENCH, 'build', 'server', 'cli.js');
if (values.build) {
  const started = Date.now();
  say('Building gittree into .bench/build…');
  cli = buildGittree(join(BENCH, 'build'));
  say(`  built in ${seconds(Date.now() - started)}`);
} else if (!existsSync(cli)) {
  fail('there is no build in .bench/build yet: run pnpm bench without --no-build');
}

rmSync(join(BENCH, 'run'), { recursive: true, force: true });
const servers = new Set<Running>();
let serverCount = 0;
const saved = await benchmark();
const previous = readPrevious(resultsFile);
const missed = report(saved, previous);
mkdirSync(join(BENCH, 'results'), { recursive: true });
writeFileSync(resultsFile, `${JSON.stringify(saved, null, 2)}\n`);
say(`\nSaved to ${relative(process.cwd(), resultsFile)}; the next run compares with it.`);
process.exit(missed ? 1 : 0);

async function benchmark(): Promise<Saved> {
  const browser = await chromium.launch({ channel: 'chromium' });
  try {
    const results = await measure(browser);
    return {
      when: new Date().toISOString(),
      gittree: gittreeVersion(),
      repo: `${label}: ${count(facts.commits)} commits (${count(facts.merges)} merges), ${count(facts.refs)} refs`,
      machine: machine(browser.version()),
      throttle,
      runs,
      results,
    };
  } finally {
    await browser.close();
    await Promise.all([...servers].map((server) => server.stop()));
  }
}

async function measure(browser: Browser): Promise<Results> {
  // Graph interactive: each run is a first open, with a gittree of its own (nothing cached) and a
  // fresh browser profile, from the sign-in link to a commit list that answers a click.
  say(`Opening the graph (${runs} ${runs === 1 ? 'run' : 'runs'})…`);
  const graph: { interactive: number; server: number | null }[] = [];
  let open: { server: Running; context: BrowserContext; page: Page; cdp: CDPSession | null; repoPath: string } | null = null;
  for (let i = 0; i < runs; i++) {
    const server = await startServer();
    const { context, page, cdp } = await newPage(browser);
    await context.addInitScript({ content: GRAPH_MARKS });
    await page.goto(server.authUrl, { waitUntil: 'commit' });
    // A function, not a string: gittree's Content-Security-Policy doesn't let the page eval strings.
    await page.waitForFunction(() => (globalThis as { __bench?: { interactive: number | null } }).__bench?.interactive != null, undefined, {
      timeout: 60_000,
    });
    const marks = (await page.evaluate(`({
      interactive: window.__bench.interactive,
      server: performance.getEntriesByType('resource').find((entry) => entry.name.includes('/graph?'))?.duration ?? null,
      repoPath: location.pathname,
    })`)) as { interactive: number; server: number | null; repoPath: string };
    graph.push(marks);
    say(`  ${seconds(marks.interactive)}`);
    if (open) {
      await open.context.close();
      await stopServer(open.server);
    }
    open = { server, context, page, cdp, repoPath: marks.repoPath };
  }
  if (!open) throw new Error('no graph runs');

  // Commit details and diffs: the next commits in the list, each never asked for before (gittree
  // caches both by hash). A diff is timed for the first text file small enough to load at once.
  // Rows 2 and on are on screen (row 1 took the graph's test click), 20 at most.
  const samples = Math.min(runs * 2, 20, facts.commits - 2);
  say(`Selecting ${samples} commits and opening a diff of each…`);
  const details: { shown: number; server: number }[] = [];
  const diffs: { shown: number; server: number }[] = [];
  const diffRegion = open.page.locator('section[aria-label="Diff"]');
  for (let i = 0; i < samples; i++) {
    const sample = (await open.page.evaluate(selectAndDiff(2 + i))) as {
      details: number;
      detailsServer: number;
      diff: number | null;
      diffServer: number | null;
    };
    details.push({ shown: sample.details, server: sample.detailsServer });
    if (sample.diff !== null && sample.diffServer !== null) diffs.push({ shown: sample.diff, server: sample.diffServer });
    if ((await diffRegion.count()) > 0) {
      await open.page.keyboard.press('Escape');
      await diffRegion.waitFor({ state: 'detached', timeout: 5_000 });
    }
  }
  say(`  details ${time(median(details.map((d) => d.shown)))}, diffs ${diffs.length > 0 ? time(median(diffs.map((d) => d.shown))) : 'none'}`);

  // Scrolling: the commit list moves a steady SCROLL_STEP pixels a frame; the frames that came late show.
  say(`Scrolling the commit list (${runs} × ${SCROLL_SECONDS} s)…`);
  const scrolls: { fps: number; p95: number }[] = [];
  for (let i = 0; i < runs; i++) {
    const deltas = (await open.page.evaluate(scroll(SCROLL_SECONDS, SCROLL_STEP))) as number[];
    const total = deltas.reduce((sum, delta) => sum + delta, 0);
    scrolls.push({ fps: (deltas.length / total) * 1000, p95: percentile(deltas, 95) });
  }
  say(`  ${median(scrolls.map((s) => s.fps)).toFixed(1)} fps`);
  await open.context.close();
  await stopServer(open.server);

  // Stats: cold is the first count with an empty cache; warm opens the page again once it's counted.
  // Both are timed from the stats request to the drawn view, so the page's own start isn't counted.
  say(`Counting stats over the whole history, then opening them again (${runs} ${runs === 1 ? 'time' : 'times'})…`);
  const server = await startServer();
  const { context, page } = await newPage(browser);
  await page.goto(server.authUrl);
  await page.waitForURL(/\/r\/[0-9a-f]+\/history/);
  const statsUrl = `${server.origin}${open.repoPath.replace(/\/history$/, '/stats')}?range=all`;
  await page.goto(statsUrl, { waitUntil: 'commit' });
  const cold = (await page.evaluate(STATS_SHOWN)) as { shown: number; server: number };
  say(`  cold ${seconds(cold.shown)}`);
  const warm: { shown: number; server: number }[] = [];
  for (let i = 0; i < runs; i++) {
    await page.reload({ waitUntil: 'commit' });
    warm.push((await page.evaluate(STATS_SHOWN)) as { shown: number; server: number });
  }
  say(`  warm ${time(median(warm.map((w) => w.shown)))}`);
  await context.close();
  await stopServer(server);

  return {
    graph: summary(graph.map((g) => ({ shown: g.interactive, server: g.server }))),
    scroll: {
      fps: median(scrolls.map((s) => s.fps)),
      worstFps: Math.min(...scrolls.map((s) => s.fps)),
      p95: Math.max(...scrolls.map((s) => s.p95)),
    },
    details: summary(details),
    diff: summary(diffs),
    statsCold: summary([cold]),
    statsWarm: summary(warm),
  };
}

async function startServer(): Promise<Running> {
  // Settings, recent repositories and the stats cache of its own: never the user's, and nothing counted yet.
  const home = join(BENCH, 'run', String(++serverCount));
  const server = await startBuilt(cli, repo, { XDG_CONFIG_HOME: join(home, 'config'), XDG_CACHE_HOME: join(home, 'cache') });
  servers.add(server);
  return server;
}

async function stopServer(server: Running): Promise<void> {
  await server.stop();
  servers.delete(server);
}

async function newPage(browser: Browser): Promise<{ context: BrowserContext; page: Page; cdp: CDPSession | null }> {
  const context = await browser.newContext({ viewport: VIEWPORT, locale: 'en-US', timezoneId: 'UTC', colorScheme: 'light' });
  const page = await context.newPage();
  let cdp: CDPSession | null = null;
  if (throttle > 1) {
    cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
  }
  return { context, page, cdp };
}

function report(current: Saved, before: Saved | null): boolean {
  const r = current.results;
  const b = before?.results;
  const rows: { name: string; median: string; worst: string; budget: string; ok: boolean; request: string; change: string }[] = [
    {
      name: 'Graph interactive',
      median: time(r.graph.median),
      worst: time(r.graph.worst),
      budget: '< 1.5 s',
      ok: r.graph.median < BUDGET.graph,
      request: request(r.graph),
      change: b ? change(r.graph.median, b.graph.median) : '',
    },
    {
      name: 'Scrolling',
      median: `${r.scroll.fps.toFixed(1)} fps`,
      worst: `${r.scroll.worstFps.toFixed(1)} fps`,
      budget: '60 fps',
      ok: r.scroll.fps >= BUDGET.fps,
      request: '',
      change: b ? change(r.scroll.fps, b.scroll.fps, 'fps') : '',
    },
    {
      name: 'Commit details',
      median: time(r.details.median),
      worst: time(r.details.worst),
      budget: '< 150 ms',
      ok: r.details.median < BUDGET.details,
      request: request(r.details),
      change: b ? change(r.details.median, b.details.median) : '',
    },
    {
      name: 'Diff',
      median: r.diff.samples > 0 ? time(r.diff.median) : '–',
      worst: r.diff.samples > 0 ? time(r.diff.worst) : '–',
      budget: '< 300 ms',
      ok: r.diff.samples === 0 || r.diff.median < BUDGET.diff,
      request: request(r.diff),
      change: b && r.diff.samples > 0 && b.diff.samples > 0 ? change(r.diff.median, b.diff.median) : '',
    },
    {
      name: 'Stats, cold',
      median: time(r.statsCold.median),
      worst: '',
      budget: '< 10 s',
      ok: r.statsCold.median < BUDGET.statsCold,
      request: request(r.statsCold),
      change: b ? change(r.statsCold.median, b.statsCold.median) : '',
    },
    {
      name: 'Stats, warm',
      median: time(r.statsWarm.median),
      worst: time(r.statsWarm.worst),
      budget: '≤ 400 ms',
      ok: r.statsWarm.median <= BUDGET.statsWarm,
      request: request(r.statsWarm),
      change: b ? change(r.statsWarm.median, b.statsWarm.median) : '',
    },
  ];
  const header = { name: '', median: 'median', worst: 'worst', budget: 'budget', request: 'API request', change: before ? 'change' : '' };
  const width = (key: keyof typeof header) => Math.max(header[key].length, ...rows.map((row) => row[key].length));
  const line = (cells: typeof header, mark: string) =>
    [
      cells.name.padEnd(width('name')),
      cells.median.padStart(width('median')),
      cells.worst.padStart(width('worst')),
      `${cells.budget.padStart(width('budget'))} ${mark}`,
      cells.request.padEnd(width('request')),
      cells.change,
    ]
      .join('   ')
      .trimEnd();

  say('');
  say(current.repo);
  say(`${current.machine} · ${current.runs} ${current.runs === 1 ? 'run' : 'runs'}${current.throttle > 1 ? ` · CPU slowed ${current.throttle}×` : ''}`);
  say(`gittree ${current.gittree}${before ? `; change since ${before.when.slice(0, 16).replace('T', ' ')} UTC (gittree ${before.gittree})` : ''}`);
  say('');
  say(line(header, ' '));
  for (const row of rows) say(line(row, row.ok ? '✓' : '✗'));
  const misses = rows.filter((row) => !row.ok).map((row) => row.name);
  say('');
  say(`Scrolling: the slowest 5% of frames took up to ${time(r.scroll.p95)} (a frame at 60 fps is 17 ms).`);
  say('API request: how long gittree’s own request took, the median (the browser’s resource timing).');
  say(misses.length === 0 ? 'Everything is within the budget.' : `Over the budget: ${misses.join(', ')}.`);
  return misses.length > 0;
}

function request(measured: Measured): string {
  return measured.server === null ? '' : time(measured.server);
}

function change(now: number, before: number, unit: 'ms' | 'fps' = 'ms'): string {
  const diff = now - before;
  if (unit === 'fps') return Math.abs(diff) < 0.05 ? '±0' : `${diff > 0 ? '+' : '−'}${Math.abs(diff).toFixed(1)} fps`;
  if (Math.abs(diff) < 0.5) return '±0';
  return `${diff > 0 ? '+' : '−'}${time(Math.abs(diff))}`;
}

function summary(samples: { shown: number; server: number | null }[]): Measured {
  const requests = samples.map((sample) => sample.server).filter((value) => value !== null);
  return {
    median: samples.length > 0 ? median(samples.map((sample) => sample.shown)) : 0,
    worst: samples.length > 0 ? Math.max(...samples.map((sample) => sample.shown)) : 0,
    server: requests.length > 0 ? median(requests) : null,
    samples: samples.length,
  };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;
}

function time(ms: number): string {
  return ms >= 1000 ? seconds(ms) : `${Math.round(ms)} ms`;
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(2)} s`;
}

function count(value: number): string {
  return value.toLocaleString('en-US');
}

/** The pinned repository: cloned once at its tag, with a `main` branch there (gittree's default branch). */
function ensurePinned(): string {
  const dir = join(BENCH, 'repos', `${PINNED.name}-${PINNED.tag}`);
  if (existsSync(join(dir, '.git'))) return dir;
  say(`Cloning ${PINNED.name} ${PINNED.tag} (${PINNED.size}) into ${relative(process.cwd(), dir)}; later runs reuse it.`);
  const partial = `${dir}.partial`;
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(join(BENCH, 'repos'), { recursive: true });
  // No Git LFS downloads, if it's installed: the bench needs git's own objects only.
  git(['-c', 'advice.detachedHead=false', 'clone', '--quiet', '--single-branch', '--branch', PINNED.tag, PINNED.url, partial], { GIT_LFS_SKIP_SMUDGE: '1' });
  git(['-C', partial, 'switch', '--quiet', '--create', 'main']);
  renameSync(partial, dir);
  return dir;
}

function repoFacts(dir: string): { commits: number; merges: number; refs: number } {
  const everything = ['--branches', '--remotes', '--tags', 'HEAD'];
  try {
    return {
      commits: Number(git(['-C', dir, 'rev-list', '--count', ...everything])),
      merges: Number(git(['-C', dir, 'rev-list', '--count', '--merges', ...everything])),
      refs: git(['-C', dir, 'for-each-ref', '--format=x']).split('\n').filter(Boolean).length,
    };
  } catch {
    return fail(`${dir} isn't a git repository with commits`);
  }
}

function gittreeVersion(): string {
  const commit = git(['rev-parse', '--short', 'HEAD']);
  return git(['status', '--porcelain']) === '' ? commit : `${commit} + changes`;
}

function machine(chromiumVersion: string): string {
  const cores = cpus();
  const os = process.platform === 'darwin' ? `macOS ${run('sw_vers', ['-productVersion'])}` : `${process.platform} ${release()}`;
  const memory = `${Math.round(totalmem() / 2 ** 30)} GB`;
  return `${cores[0]?.model.trim() ?? 'unknown CPU'} (${cores.length} cores, ${memory}) · ${os} · Node ${process.versions.node} · ${git(['--version']).replace('git version', 'git')} · Chromium ${chromiumVersion}`;
}

function git(args: string[], env: NodeJS.ProcessEnv = {}): string {
  return run('git', args, env);
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv = {}): string {
  return execFileSync(command, args, { encoding: 'utf8', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function readPrevious(file: string): Saved | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Saved;
  } catch {
    return null;
  }
}

function say(text: string): void {
  process.stdout.write(`${text}\n`);
}

function fail(message: string): never {
  process.stderr.write(`bench: ${message}\n`);
  process.exit(2);
}
