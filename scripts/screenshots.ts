// `pnpm screenshots`: retakes the README's screenshots, docs/screenshots/<view>-<light|dark>.png, from
// the fixture repositories with the clock at the fixtures' "now", so they only change when the app
// does. gittree is built into .bench/build first; dist/ stays as it is.
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, type Page } from '@playwright/test';

import { repoIdFor } from '../src/server/repos/repo.ts';
import { buildFixtures, FIXTURE_JIRA, type FixtureName, type Fixtures } from '../test/fixtures/build.ts';
import { buildGittree } from './lib/build.ts';
import { startBuilt } from './lib/gittree.ts';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const OUT = join('docs', 'screenshots');
/** 2560×1520 images: a 1280×760 window at 2×, as on a laptop's screen. */
const VIEWPORT = { width: 1280, height: 760 };

interface Shot {
  name: string;
  /** Opens the view, in the state to show, and waits until it's all there. */
  open(page: Page, at: (path: string) => Promise<unknown>, fixtures: Fixtures): Promise<void>;
}

const repo = (fixtures: Fixtures, name: FixtureName) => `/r/${repoIdFor(fixtures.repos[name].dir)}`;

const SHOTS: Shot[] = [
  {
    // The graph, with a merge's details: what it brought in, where it's contained, its Jira key.
    name: 'history',
    async open(page, at, fixtures) {
      await at(`${repo(fixtures, 'merges')}/history?sel=${fixtures.repos.merges.shas['merge-cart']}`);
      await page.getByRole('complementary', { name: 'Selected commit' }).locator('[data-merged-summary]').waitFor();
    },
  },
  {
    // A diff with syntax colours, the changed words marked within a changed line.
    name: 'diff',
    async open(page, at, fixtures) {
      await at(`${repo(fixtures, 'blame')}/history?sel=${fixtures.repos.blame.shas.head}`);
      await page.getByRole('complementary', { name: 'Selected commit' }).locator('button[data-path="src/cart.ts"]').click();
      await page.getByRole('region', { name: 'Diff' }).locator('[data-highlighted="typescript"]').waitFor();
    },
  },
  {
    // Uncommitted changes in every group, next to a staged rename's diff.
    name: 'changes',
    async open(page, at, fixtures) {
      await at(`${repo(fixtures, 'changes')}/changes?area=staged&file=src%2Frenamed.ts`);
      await page.getByRole('navigation', { name: 'Changed files' }).getByRole('region', { name: 'Untracked', exact: true }).waitFor();
      await page.getByRole('region', { name: 'Diff' }).locator('[data-highlighted="typescript"]').waitFor();
    },
  },
  {
    // Branch statuses, and a branch's details with its "maybe merged" check done.
    name: 'branches',
    async open(page, at, fixtures) {
      await at(`${repo(fixtures, 'branches')}/branches?sel=feature%2FSHOP-3-search`);
      await page.getByRole('complementary', { name: 'Branch details' }).waitFor();
      await page.locator('tr[data-branch]').first().waitFor();
      await page.locator('[data-checking]').first().waitFor({ state: 'detached' });
    },
  },
  {
    // A file's history next to its blame, tinted by age, with lines picked.
    name: 'files',
    async open(page, at, fixtures) {
      await at(`${repo(fixtures, 'blame')}/files?path=src%2Fcart.ts&view=blame&lines=3-5`);
      const change = page.getByRole('region', { name: 'Change' });
      await change.locator('[data-age-legend]').waitFor();
      await change.locator('[data-blame-lines] [data-marked]').first().waitFor();
    },
  },
  {
    // The Stats view: headline numbers, contributors, activity, hotspots and merge habits.
    name: 'stats',
    async open(page, at, fixtures) {
      await at(`${repo(fixtures, 'stats')}/stats`);
      await page.locator('[data-stats-card="hotspots"]').waitFor();
      await page.locator('[data-stats-body]:not(.opacity-60)').waitFor();
    },
  },
];

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'gittree-screenshots-')));
try {
  say('Building gittree into .bench/build and the fixture repositories…');
  const cli = buildGittree(join('.bench', 'build'));
  const fixtures = buildFixtures(join(scratch, 'fixtures'));
  // "Fetched" is FETCH_HEAD's time, which is now: on the screenshots' clock that would say "next year".
  const fetchHead = join(fixtures.repos.branches.dir, '.git', 'FETCH_HEAD');
  const fetched = new Date((fixtures.now - 2 * 60 * 60) * 1000);
  if (existsSync(fetchHead)) utimesSync(fetchHead, fetched, fetched);
  // The fixtures as a scan root, so every fixture repository opens by its id.
  const configHome = join(scratch, 'config');
  mkdirSync(join(configHome, 'gittree'), { recursive: true });
  writeFileSync(join(configHome, 'gittree', 'config.json'), JSON.stringify({ jira: FIXTURE_JIRA, scanRoots: [fixtures.root] }));
  const server = await startBuilt(cli, fixtures.repos.merges.dir, { XDG_CONFIG_HOME: configHome, XDG_CACHE_HOME: join(scratch, 'cache') });
  const browser = await chromium.launch({ channel: 'chromium' });
  try {
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2, locale: 'en-US', timezoneId: 'UTC' });
    const page = await context.newPage();
    // Ages ("3 months ago") and Stats' last 12 months, from the fixtures' fixed dates.
    await page.clock.setFixedTime(new Date(fixtures.now * 1000));
    await page.goto(server.authUrl);
    await page.waitForURL(/\/history$/);
    const at = (path: string) => page.goto(`${server.origin}${path}`);
    mkdirSync(OUT, { recursive: true });
    for (const shot of SHOTS) {
      await shot.open(page, at, fixtures);
      await page.mouse.move(0, 0); // no hover colours
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        const file = join(OUT, `${shot.name}-${scheme}.png`);
        await page.screenshot({ path: file, animations: 'disabled', caret: 'hide' });
        say(`  ${file}`);
      }
    }
  } finally {
    await browser.close();
    await server.stop();
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

function say(text: string): void {
  process.stdout.write(`${text}\n`);
}
