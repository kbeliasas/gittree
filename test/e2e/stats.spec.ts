import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';

import { FIXTURE_JIRA } from '../fixtures/build.ts';
import { fixtures, startGittree, type Gittree } from './gittree.ts';

/**
 * PLAN §11 E2E for M7: the Stats view on the `stats` fixture at the fixture's "now", in UTC: headline
 * numbers, contributors per week and per person, the calendar and the punch card, File hotspots (list,
 * folder tree, order), Branch & merge habits, links into History (a person's week, a day, a file under
 * all its names, a week's landings, a merge) and the Files view, the keys, the filters (range, branch,
 * excluded paths, weeks or months), lines, the table views, and excluded paths saved in Settings. Its
 * own settings folder (Settings is saved).
 */
test.describe.configure({ mode: 'serial' });

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'gittree-e2e-stats-')));
const configHome = join(scratch, 'config');
const configFile = join(configHome, 'gittree', 'config.json');

let gittree: Gittree;
let context: BrowserContext;
let page: Page;
let statsUrl: string;

const tile = (label: string) => page.locator(`[data-tile="${label}"]`);
const people = () => page.locator('[data-person]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-person')));
const contributors = () => page.locator('[data-stats-card="contributors"]');
const activity = () => page.locator('[data-stats-card="activity"]');
const day = (key: string) => page.locator(`[data-day="${key}"]`);
const subjects = (rows: Locator) =>
  rows.evaluateAll((list) =>
    list
      .sort((a, b) => Number(a.getAttribute('data-row')) - Number(b.getAttribute('data-row')))
      .map((r) => r.querySelector('span.truncate:not([data-badge])')?.textContent),
  );
const historyRows = () => page.locator('[role=option]');
const query = () => new URL(page.url()).searchParams;

test.beforeAll(async ({ browser }) => {
  mkdirSync(join(configHome, 'gittree'), { recursive: true });
  writeFileSync(configFile, JSON.stringify({ jira: FIXTURE_JIRA }));
  gittree = await startGittree(fixtures.repos.stats.dir, { configHome });
  // Weeks, days and hours in UTC, and English dates, whatever the machine running the tests says.
  context = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'UTC', locale: 'en-US' });
  page = await context.newPage();
  // "The last 12 months" are counted back from the fixture's "now" (its newest commit is two months older).
  await page.clock.setFixedTime(new Date(fixtures.now * 1000));
  await page.goto(gittree.authUrl);
  await expect(page).toHaveURL(/\/history$/);
});

test.afterAll(async () => {
  await context.close();
  await gittree.stop();
  rmSync(scratch, { recursive: true, force: true });
});

test('Stats shows the default branch’s last 12 months: headline numbers, everyone’s weeks and each person’s', async () => {
  await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Stats' }).click();
  await expect(page).toHaveURL(/\/stats$/);
  statsUrl = page.url();
  await expect(tile('Commits')).toHaveText('17');
  await expect(tile('People')).toHaveText('4');
  await expect(tile('Lines changed')).toHaveText('+129 −31');
  await expect(tile('Days with commits')).toHaveText('16');
  await expect(page.getByRole('combobox', { name: 'Date range' })).toHaveValue('12m');
  await expect(page.getByRole('combobox', { name: 'Branch or tag' })).toHaveValue('main');
  // Busiest first; ties by name. The old identity's commit is Alice's (.mailmap).
  expect(await people()).toEqual(['Bob Jones', 'Carol Nguyen', 'Alice Smith', 'Zoë Ångström']);
  await expect(page.locator('[data-person="Alice Smith"]')).toContainText('4 commits');
  await expect(activity()).toContainText('16 days with commits · busiest: Wed, Jan 15, 2025 (2 commits)');

  // A column's tooltip, on hover.
  const week = contributors().getByRole('link', { name: /^Jan 6\s–\s12, 2025: 5 commits\. Show in History\.$/ });
  await week.hover();
  await expect(page.locator('[data-stats-tip]')).toContainText('5commits');
  await expect(page.locator('[data-stats-tip]')).toContainText('4people');
});

test('a person’s week opens their commits of that week in History, on main, merges left out', async () => {
  await contributors().getByRole('link', { name: /^Carol Nguyen, Feb 10\s–\s16, 2025: 1 commit\./ }).click();
  await expect(page).toHaveURL(/\/history\?/);
  expect(query().get('q')).toBe('author:"Carol Nguyen" after:2025-02-10 before:2025-02-17 merges:none');
  expect(query().get('show')).toBe('main');
  expect(query().get('matches')).toBe('hide');
  await expect.poll(() => subjects(historyRows())).toEqual(['Cart model']);
  await page.goBack();
  await expect(page).toHaveURL(statsUrl);
});

test('a day in the calendar opens that day’s commits; the arrow keys move by day and by week', async () => {
  await expect(day('2025-01-15')).toHaveAttribute('data-count', '2');
  await expect(day('2025-01-13')).toHaveAttribute('data-count', '0');
  await day('2025-01-14').focus();
  await expect(page.locator('[data-stats-tip]')).toContainText('1commit');
  await page.keyboard.press('ArrowRight');
  await expect(day('2025-01-21')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowDown');
  await expect(day('2025-01-15')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/history\?/);
  expect(query().get('q')).toBe('after:2025-01-15 before:2025-01-16 merges:none');
  await expect.poll(() => subjects(historyRows())).toEqual(['Fix README typo', 'Login API']);
  await page.goBack();
  await expect(tile('Commits')).toHaveText('17');
});

test('the punch card counts on each author’s own clock', async () => {
  // Bob's "Tune cache": Tuesday 03:00 UTC is Monday 22:00 for him (UTC−5).
  await expect(page.locator('[data-punch="0:22"]')).toHaveAttribute('data-count', '1');
  await expect(page.locator('[data-punch="1:3"]')).toHaveAttribute('data-count', '0');
  // Zoë's logo: Saturday 12:00 UTC is 13:00 for her (UTC+1).
  await expect(page.locator('[data-punch="5:13"]')).toHaveAttribute('data-count', '1');
});

test('the range and the branch narrow everything; the URL keeps them', async () => {
  const range = page.getByRole('combobox', { name: 'Date range' });
  await range.selectOption('3m');
  await expect(page).toHaveURL(/range=3m/);
  await expect(tile('Commits')).toHaveText('1');
  expect(await people()).toEqual(['Alice Smith']);
  await range.selectOption('2025');
  await expect(tile('Commits')).toHaveText('17');
  await range.selectOption('12m');
  await expect(page).not.toHaveURL(/range=/);

  const branch = page.getByRole('combobox', { name: 'Branch or tag' });
  await branch.selectOption('*');
  await expect(page).toHaveURL(/ref=\*/);
  await expect(tile('Commits')).toHaveText('18');
  await expect(tile('Lines changed')).toHaveText('+134 −31');
  // Every ref: History keeps every branch.
  await expect(page.locator('[data-person="Zoë Ångström"] a').first()).not.toHaveAttribute('href', /show=/);
  await branch.selectOption('feature/wip');
  await expect(tile('Commits')).toHaveText('17');
  await branch.selectOption('main');
  await expect(page).not.toHaveURL(/ref=/);
});

test('lines added and removed, and the same numbers as a table', async () => {
  await contributors().getByRole('group', { name: 'Count' }).getByRole('button', { name: 'Lines' }).click();
  await expect(page).toHaveURL(/measure=lines/);
  await expect(contributors()).toContainText('Everyone+129 −31');
  // Busiest by lines: Zoë added and removed 30 each.
  expect(await people()).toEqual(['Zoë Ångström', 'Carol Nguyen', 'Alice Smith', 'Bob Jones']);
  await contributors().getByRole('button', { name: 'Table' }).click();
  const rows = contributors().locator('tbody tr');
  await expect(rows).toHaveCount(4);
  await expect(rows.first()).toContainText('Zoë Ångström');
  await expect(rows.first()).toContainText('zoe@example.com');
  await contributors().getByRole('button', { name: 'Table' }).click();
  await contributors().getByRole('group', { name: 'Count' }).getByRole('button', { name: 'Commits' }).click();
  await expect(page).not.toHaveURL(/measure=/);
});

test('excluded paths: what they left out, and counting them too', async () => {
  await page.locator('[data-excludes]').click();
  const panel = page.locator('[data-excludes-panel]');
  await expect(panel).toContainText('Here they left out +70 −0 lines; 1 commit changed nothing else and counts without lines.');
  await expect(panel.locator('code')).toHaveCount(14);
  await panel.getByRole('checkbox', { name: 'Count them too' }).check();
  await expect(page).toHaveURL(/excl=0/);
  await expect(tile('Lines changed')).toHaveText('+199 −31');
  await expect(page.locator('[data-excludes]')).toHaveText('Counting every path ▾');
  await page.locator('[data-excludes-panel]').getByRole('checkbox', { name: 'Count them too' }).uncheck();
  await expect(tile('Lines changed')).toHaveText('+129 −31');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
});

test('excluded paths saved in Settings apply to Stats', async () => {
  await page.locator('[data-excludes]').click();
  await page.locator('[data-excludes-panel]').getByRole('link', { name: 'Edit in Settings' }).click();
  await expect(page).toHaveURL(/\/settings$/);
  const field = page.getByRole('textbox', { name: 'Excluded paths' });
  await expect(field).toHaveValue(/^\*\.lock\n/);
  await field.fill('src/api/\n!keep');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('[data-field-error]')).toContainText('!keep starts with “!”');
  await field.fill('src/api/\n\n');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved.');
  expect(JSON.parse(readFileSync(configFile, 'utf8'))).toEqual({ jira: FIXTURE_JIRA, stats: { excludedPaths: ['src/api/'] } });

  await page.goto(statsUrl);
  // The lockfile and dist/ count now; Alice's API client doesn't.
  await expect(tile('Lines changed')).toHaveText('+175 −31');
  await expect(page.locator('[data-excludes]')).toHaveText('Excluding 1 pattern ▾');

  await page.goto(statsUrl.replace(/\/stats$/, '/settings'));
  await page.getByRole('button', { name: /^Use the defaults/ }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved.');
  expect(JSON.parse(readFileSync(configFile, 'utf8'))).toEqual({ jira: FIXTURE_JIRA });
});

test('the palette opens the Stats view', async () => {
  await page.goto(statsUrl.replace(/\/stats$/, '/history'));
  await expect(async () => {
    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await page.keyboard.type('stats view');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/stats$/);
  await expect(tile('Commits')).toHaveText('17');
});

const hotspots = () => page.locator('[data-stats-card="hotspots"]');
const hotspotPaths = () => hotspots().locator('tbody tr').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-hotspot')));
const habits = () => page.locator('[data-stats-card="habits"]');

test('File hotspots list the busiest files under their names at the tip; a name opens its commits, Files its history', async () => {
  await page.goto(statsUrl);
  await expect(hotspots()).toContainText('11 files changed in 5 folders, as named on main');
  await expect(hotspots().locator('[data-hotspot-notes]')).toHaveText('1 file that isn’t on main any more is left out (2 commits, +30 −30 lines).');
  expect(await hotspotPaths()).toEqual([
    'src/app.ts',
    'src/lib/util.ts',
    'src/api/client.ts',
    'package.json',
    'README.md',
    'src/cart/model.ts',
    'src/cart/page.ts',
    'src/login.ts',
    'src/api/login.ts',
    '.mailmap',
    'assets/logo.png',
  ]);
  const app = hotspots().locator('tr[data-hotspot="src/app.ts"]');
  await expect(app.locator('[data-commits]')).toHaveText('3');
  await expect(app.locator('[data-lines]')).toHaveText('+15 −0');
  await expect(app.locator('[data-owners]')).toHaveText('Bob Jones 67% · Carol Nguyen 33%');

  // "Add helpers" changed src/util.ts before "Move helpers to lib" renamed it: History looks for both names.
  await hotspots().getByRole('link', { name: 'src/lib/util.ts', exact: true }).click();
  await expect(page).toHaveURL(/\/history\?/);
  expect(query().get('q')).toBe('after:2024-08-05 before:2025-08-05 path:src/lib/util.ts path:src/util.ts merges:none');
  await expect.poll(() => subjects(historyRows())).toEqual(['Move helpers to lib', 'Add helpers']);
  await page.goBack();

  await app.getByRole('link', { name: 'Files' }).click();
  await expect(page).toHaveURL(/\/files\?/);
  expect(query().get('path')).toBe('src/app.ts');
  expect(query().get('at')).toBe(fixtures.repos.stats.shas.head);
  await page.goBack();
  await expect(tile('Commits')).toHaveText('17');
});

test('the folder tree rolls folders up and opens them; sorting by lines reorders; the URL keeps both', async () => {
  await hotspots().getByRole('group', { name: 'Show files' }).getByRole('button', { name: 'Folders' }).click();
  await expect(page).toHaveURL(/files=tree/);
  expect(await hotspotPaths()).toEqual(['src', 'package.json', 'README.md', '.mailmap', 'assets']);
  const src = hotspots().locator('tr[data-hotspot="src"]');
  await expect(src.locator('[data-commits]')).toHaveText('11');
  await expect(src.locator('[data-owners]')).toHaveText('Carol Nguyen 45% · Alice Smith 36% · 1 other');
  await hotspots().getByRole('button', { name: 'Open src' }).click();
  expect(await hotspotPaths()).toEqual(['src', 'src/api', 'src/app.ts', 'src/cart', 'src/lib', 'src/login.ts', 'package.json', 'README.md', '.mailmap', 'assets']);

  await hotspots().getByRole('button', { name: /^Lines changed/ }).click();
  await expect(page).toHaveURL(/sort=lines/);
  expect(await hotspotPaths()).toEqual(['src', 'src/api', 'src/cart', 'src/lib', 'src/app.ts', 'src/login.ts', 'package.json', 'README.md', '.mailmap', 'assets']);
  await expect(src.locator('[data-owners]')).toHaveText('Carol Nguyen 49% · Alice Smith 36% · 1 other');

  await hotspots().getByRole('button', { name: 'Close src' }).click();
  await hotspots().getByRole('button', { name: /^Commits/ }).click();
  await hotspots().getByRole('group', { name: 'Show files' }).getByRole('button', { name: 'List' }).click();
  await expect(page).not.toHaveURL(/files=|sort=/);
});

test('Branch & merge habits: how commits landed on main and how long branches lived; a week opens what landed, a branch its merge', async () => {
  await expect(habits().locator('[data-habit="merge"]')).toHaveText('2');
  await expect(habits().locator('[data-habit="squash"]')).toHaveText('1');
  await expect(habits().locator('[data-habit="direct"]')).toHaveText('12');
  await expect(habits().locator('[data-habit="lifetime"]')).toHaveText('7 days');
  await expect(habits().locator('[data-lifetime="3–7 days"]')).toHaveText('1');
  await expect(habits().locator('[data-lifetime="1–2 weeks"]')).toHaveText('1');
  await expect(habits().locator('[data-longest] a')).toHaveText(['feature/cart', 'feature/login']);

  await habits().getByRole('link', { name: /^Feb 24\s–\sMar 2, 2025: 1 merge\. Show in History\.$/ }).click();
  await expect(page).toHaveURL(/\/history\?/);
  expect(query().get('q')).toBe('after:2025-02-24 before:2025-03-03');
  expect([query().get('show'), query().get('fp')]).toEqual(['main', '1']);
  await expect.poll(() => subjects(historyRows())).toEqual(['Merged in feature/cart (pull request #4)']);
  await page.goBack();

  // Not First-parent: the commits the merge brought in show, marked.
  await habits().locator('[data-longest] a').first().click();
  await expect(page).toHaveURL(/\/history\?/);
  expect(query().get('sel')).toBe(fixtures.repos.stats.shas['merge-cart']);
  expect(query().get('fp')).toBeNull();
  await expect(page.getByRole('complementary', { name: 'Selected commit' })).toContainText('feature/cart: 2 commits over 10 days');
  await page.goBack();
  await expect(tile('Commits')).toHaveText('17');
});

test('weeks or months for the charts over time, in the filter row', async () => {
  const columns = page.getByRole('group', { name: 'Columns per' });
  await columns.getByRole('button', { name: 'Months' }).click();
  await expect(page).toHaveURL(/by=month/);
  await expect(contributors().getByRole('link', { name: 'January 2025: 10 commits. Show in History.' })).toHaveCount(1);
  await expect(habits().getByRole('link', { name: 'February 2025: 1 merge, 1 squash merge. Show in History.' })).toHaveCount(1);
  await columns.getByRole('button', { name: 'Weeks' }).click();
  await expect(page).not.toHaveURL(/by=/);
});
