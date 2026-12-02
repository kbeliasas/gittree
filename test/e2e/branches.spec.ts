import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test, type BrowserContext, type Page } from '@playwright/test';

import { FIXTURE_JIRA, fixtureGit } from '../fixtures/build.ts';
import { fixtures, startGittree, type Gittree } from './gittree.ts';

/**
 * PLAN §11 E2E for M5: the Branches view on the `branches` fixture at the fixture's "now": one row
 * per branch, filters, order, keys, the details panel and its commands, links into History, maybe
 * merged branches (rebased, squash-merged), another base branch, picking several branches, the
 * staleness thresholds from Settings, and a link to a branch's page on GitHub. Its own settings
 * folder (Settings is saved).
 */
test.describe.configure({ mode: 'serial' });

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'gittree-e2e-branches-')));
const configHome = join(scratch, 'config');
const configFile = join(configHome, 'gittree', 'config.json');

let gittree: Gittree;
let context: BrowserContext;
let page: Page;
let branchesUrl: string;

const table = () => page.locator('[data-branch-table]');
const keys = () => table().locator('tbody tr').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-branch')));
const row = (key: string) => page.locator(`tr[data-branch="${key}"]`);
const statusOf = (key: string) => row(key).locator('[data-status]');
const panel = () => page.locator('[data-branch-panel]');
/** The clipboard's text. Typed structurally: the root tsconfig has no DOM lib. */
const clipboardText = () => page.evaluate(() => (navigator as unknown as { clipboard: { readText(): Promise<string> } }).clipboard.readText());
const toggle = (name: string) => page.getByRole('group', { name: 'Status filters' }).getByRole('button', { name: new RegExp(`^${name}`) });

const picked = () => page.locator('[data-picked]');

const NEWEST_FIRST = [
  'main',
  'feature/payments',
  'origin/hotfix/typo',
  'bugfix/null-check',
  'chore/logging',
  'feature/SHOP-9-tooltips',
  'feature/SHOP-8-filters',
  'release/1.x',
  'feature/SHOP-3-search',
  'feature/SHOP-7-export',
];

test.beforeAll(async ({ browser }) => {
  mkdirSync(join(configHome, 'gittree'), { recursive: true });
  writeFileSync(configFile, JSON.stringify({ jira: FIXTURE_JIRA }));
  gittree = await startGittree(fixtures.repos.branches.dir, { configHome });
  context = await browser.newContext();
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: gittree.origin });
  page = await context.newPage();
  // Ages are relative to the fixture's "now" (its newest commit is two days older).
  await page.clock.setFixedTime(new Date(fixtures.now * 1000));
  await page.goto(gittree.authUrl);
  await expect(page).toHaveURL(/\/history$/);
});

test.afterAll(async () => {
  await context.close();
  await gittree.stop();
  rmSync(scratch, { recursive: true, force: true });
});

test('The Branches view lists each branch once, with its upstream, counts against main and status', async () => {
  await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Branches' }).click();
  await expect(page).toHaveURL(/\/branches$/);
  branchesUrl = page.url();
  await expect.poll(keys).toEqual(NEWEST_FIRST);
  await expect(page.locator('[data-branch-count]')).toContainText('9 branches');

  await expect(row('main')).toContainText('default');
  await expect(row('main')).toContainText('HEAD');
  await expect(row('feature/payments').locator('[data-vs]')).toHaveText('+3 / −2');
  await expect(row('feature/payments').locator('[data-upstream]')).toHaveText('↑1');
  await expect(row('release/1.x').locator('[data-upstream]')).toHaveText('↓1');
  await expect(row('bugfix/null-check').locator('[data-upstream]')).toHaveText('gone');
  await expect(row('origin/hotfix/typo').locator('[data-upstream]')).toHaveText('—');
  await expect(row('feature/SHOP-3-search').locator('[data-merged-cell]')).toHaveText('5mo');

  await expect(statusOf('feature/payments')).toHaveAttribute('data-status', 'active');
  await expect(statusOf('origin/hotfix/typo')).toHaveAttribute('data-status', 'aging');
  await expect(statusOf('bugfix/null-check')).toHaveAttribute('data-status', 'gone aging');
  await expect(statusOf('chore/logging')).toHaveAttribute('data-status', 'aging');
  await expect(statusOf('feature/SHOP-9-tooltips')).toHaveAttribute('data-status', 'maybe aging');
  await expect(statusOf('feature/SHOP-8-filters')).toHaveAttribute('data-status', 'maybe gone aging');
  await expect(statusOf('release/1.x')).toHaveAttribute('data-status', 'stale');
  await expect(statusOf('feature/SHOP-3-search')).toHaveAttribute('data-status', 'merged stale');
  await expect(statusOf('feature/SHOP-7-export')).toHaveAttribute('data-status', 'stale');
  await expect(row('feature/SHOP-7-export').locator('[data-jira="SHOP-7"]')).toHaveAttribute('href', 'https://jira.example.com/browse/SHOP-7');
});

test('Status filters show branches with any of them; Show and the text filter narrow the list; the URL keeps them', async () => {
  await expect(page.locator('[data-flag-count]')).toHaveText(['3', '1', '2', '2']);
  await toggle('Stale').click();
  await expect.poll(keys).toEqual(['main', 'release/1.x', 'feature/SHOP-3-search', 'feature/SHOP-7-export']);
  await toggle('Gone').click();
  await expect(page).toHaveURL(/status=stale\+gone/);
  await expect.poll(keys).toEqual(['main', 'bugfix/null-check', 'feature/SHOP-8-filters', 'release/1.x', 'feature/SHOP-3-search', 'feature/SHOP-7-export']);

  await page.getByRole('group', { name: 'Branches to list' }).getByRole('button', { name: 'Remote' }).click();
  await expect.poll(keys).toEqual(['main', 'release/1.x']);
  await expect(page.locator('[data-flag-count]')).toHaveText(['1', '0', '0', '0']);

  await page.reload();
  await expect.poll(keys).toEqual(['main', 'release/1.x']);
  await page.getByRole('group', { name: 'Branches to list' }).getByRole('button', { name: 'All' }).click();
  await toggle('Stale').click();
  await toggle('Gone').click();
  await page.getByRole('searchbox', { name: 'Filter branches by name or author' }).fill('bob');
  await expect.poll(keys).toEqual(['main', 'origin/hotfix/typo', 'bugfix/null-check', 'chore/logging', 'release/1.x']);
  await page.getByRole('searchbox', { name: 'Filter branches by name or author' }).fill('');
  await expect.poll(keys).toEqual(NEWEST_FIRST);
});

test('Column headers sort; a second click reverses; the default branch stays first', async () => {
  await page.getByRole('button', { name: 'Status', exact: true }).click();
  await expect(page).toHaveURL(/sort=status/);
  await expect.poll(keys).toEqual([
    'main',
    'feature/SHOP-3-search',
    'feature/SHOP-8-filters',
    'feature/SHOP-9-tooltips',
    'bugfix/null-check',
    'feature/SHOP-7-export',
    'release/1.x',
    'chore/logging',
    'origin/hotfix/typo',
    'feature/payments',
  ]);
  await page.getByRole('button', { name: 'Branch', exact: true }).click();
  await page.getByRole('button', { name: 'Branch', exact: true }).click();
  await expect(page).toHaveURL(/sort=name&rev=1/);
  await expect(page.getByRole('columnheader', { name: 'Branch', exact: true })).toHaveAttribute('aria-sort', 'descending');
  await expect.poll(keys).toEqual([
    'main',
    'release/1.x',
    'origin/hotfix/typo',
    'feature/SHOP-9-tooltips',
    'feature/SHOP-8-filters',
    'feature/SHOP-7-export',
    'feature/SHOP-3-search',
    'feature/payments',
    'chore/logging',
    'bugfix/null-check',
  ]);
  await page.getByRole('button', { name: 'Last', exact: true }).click();
  await expect.poll(keys).toEqual(NEWEST_FIRST);
});

test('A selected branch shows its details and the commands that delete it, copied only on request', async () => {
  await expect(page.locator('[data-branch-summary]')).toContainText('9 branches besides main');
  await row('feature/SHOP-3-search').locator('[data-vs]').click();
  await expect(page).toHaveURL(/sel=feature%2FSHOP-3-search/);
  await expect(panel()).toContainText('yes, in');
  await expect(panel().locator('[data-commands]')).toHaveText('git branch -d feature/SHOP-3-search');
  await panel().getByRole('button', { name: 'Copy commands' }).click();
  await expect(panel().getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await clipboardText()).toBe('git branch -d feature/SHOP-3-search');

  await row('release/1.x').locator('[data-vs]').click();
  await expect(panel().locator('[data-commands]')).toHaveText('git branch -D release/1.x\ngit push origin --delete release/1.x');
  await expect(panel().locator('[data-drops]')).toHaveText('Drops 2 commits main doesn’t have.');
  await expect(panel().getByRole('button', { name: 'Copy commands' })).toHaveCount(0);
  await panel().getByRole('button', { name: 'Copy (force)' }).click();
  expect(await clipboardText()).toBe('git branch -D release/1.x\ngit push origin --delete release/1.x');

  await row('main').locator('[data-vs]').click();
  await expect(panel()).toContainText('the default branch');
  await expect(panel().locator('[data-cleanup]')).toHaveCount(0);
});

test('Keys move the selection; Enter focuses the branch in History; the name links there too', async () => {
  await table().focus();
  await page.keyboard.press('j');
  await expect(page).toHaveURL(/sel=feature%2Fpayments/);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('k');
  await expect(page).toHaveURL(/sel=origin%2Fhotfix%2Ftypo/);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/history\?.*focus=origin%2Fhotfix%2Ftypo/);
  await expect(page.getByRole('status').filter({ hasText: 'Focus:' })).toContainText('Focus: origin/hotfix/typo · 1 own commit');

  await page.goBack();
  await expect(page).toHaveURL(/\/branches\?sel=origin%2Fhotfix%2Ftypo/);
  await row('feature/SHOP-7-export').locator('[data-branch-link]').click();
  await expect(page.getByRole('status').filter({ hasText: 'Focus:' })).toContainText('Focus: feature/SHOP-7-export · 2 own commits');
});

test('Rebased and squash-merged branches are maybe merged; the panel says how, or what was found instead', async () => {
  await page.goto(`${branchesUrl}?status=maybe`);
  await expect.poll(keys).toEqual(['main', 'feature/SHOP-9-tooltips', 'feature/SHOP-8-filters']);
  await expect(row('feature/SHOP-9-tooltips').locator('[data-merged-cell]')).toHaveText('maybe');

  await row('feature/SHOP-8-filters').locator('[data-vs]').click();
  const squash = fixtures.repos.branches.shas['squash-commit']!;
  await expect(panel().locator('[data-panel-merged]')).toContainText(`maybe: squash-merged in ${squash.slice(0, 7)}`);
  await expect(panel().locator('[data-drops]')).toHaveText('Drops 2 commits main doesn’t have, though they look merged.');
  await row('feature/SHOP-9-tooltips').locator('[data-vs]').click();
  await expect(panel().locator('[data-panel-merged]')).toHaveText('maybe: its 2 commits are in main as copies (rebased or cherry-picked)');

  await page.goto(`${branchesUrl}?sel=chore%2Flogging`);
  await expect(panel().locator('[data-panel-merged]')).toContainText('1 of its 2 commits is in main already (cherry-picked).');
  await page.goto(`${branchesUrl}?sel=feature%2FSHOP-7-export`);
  await expect(panel().locator('[data-panel-merged]')).toContainText('Not rebased or squash-merged either');
});

test('Another base branch: the counts, merged and the delete commands follow it; the URL keeps it', async () => {
  await page.goto(branchesUrl);
  await page.getByRole('combobox', { name: 'Compare with' }).selectOption('release/1.x');
  await expect(page).toHaveURL(/base=release%2F1\.x/);
  await expect.poll(async () => (await keys())[0]).toBe('release/1.x');
  await expect(row('release/1.x')).toContainText('base');
  await expect(page.getByRole('button', { name: 'vs release/1.x', exact: true })).toBeVisible();
  await expect(row('feature/SHOP-3-search').locator('[data-vs]')).toHaveText('+0 / −4');
  await expect(statusOf('feature/SHOP-3-search')).toHaveAttribute('data-status', 'merged stale');
  await expect(row('main').locator('[data-vs]')).toHaveText('+7 / −2');
  await row('main').locator('[data-vs]').click();
  await expect(panel()).toContainText('the default branch');
  await expect(panel().locator('[data-cleanup]')).toHaveCount(0); // the default branch is never offered for deletion

  await page.getByRole('combobox', { name: 'Compare with' }).selectOption('main');
  await expect(page).not.toHaveURL(/base=/);
  await expect.poll(async () => (await keys())[0]).toBe('main');
});

test('Picked branches get one set of commands; the merged ones can be copied alone', async () => {
  await page.goto(branchesUrl);
  await row('feature/SHOP-3-search').getByRole('checkbox').check();
  await row('chore/logging').getByRole('checkbox').check();
  await row('release/1.x').getByRole('checkbox').check();
  await expect(page).toHaveURL(/pick=/);
  await expect(picked()).toContainText('3 branches picked');
  const all = 'git branch -d feature/SHOP-3-search\ngit branch -D chore/logging release/1.x\ngit push origin --delete release/1.x';
  await expect(picked().locator('[data-picked-commands]')).toHaveText(all);
  await expect(picked().locator('[data-picked-drops]')).toHaveText('Drops commits main doesn’t have: chore/logging (2), release/1.x (2).');
  await picked().getByRole('button', { name: 'Copy merged only' }).click();
  expect(await clipboardText()).toBe('git branch -d feature/SHOP-3-search');
  await picked().getByRole('button', { name: 'Copy all (force)' }).click();
  expect(await clipboardText()).toBe(all);

  // Space picks the selected branch; the header's box picks every branch shown.
  await row('feature/SHOP-7-export').locator('[data-vs]').click();
  await table().focus();
  await page.keyboard.press(' ');
  await expect(picked()).toContainText('4 branches picked');
  await picked().getByRole('button', { name: 'Clear' }).click();
  await expect(picked()).toHaveCount(0);
  await toggle('Merged').click();
  await page.getByRole('checkbox', { name: 'Pick every branch shown' }).check();
  await expect(picked().locator('[data-picked-commands]')).toHaveText('git branch -d feature/SHOP-3-search');
  await expect(picked().getByRole('button', { name: 'Copy commands' })).toBeVisible();
  await picked().getByRole('button', { name: 'Clear' }).click();
  await toggle('Merged').click();
});

test('The palette goes to the Branches view; thresholds from Settings change the status', async () => {
  await expect(async () => {
    if (!(await page.getByRole('dialog', { name: 'Command palette' }).isVisible())) await page.keyboard.press('ControlOrMeta+k');
    await expect(page.getByRole('combobox', { name: 'Go to, or run' })).toBeFocused({ timeout: 1_000 });
  }).toPass();
  await page.getByRole('combobox', { name: 'Go to, or run' }).fill('branches view');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/branches$/);

  await page.getByRole('link', { name: /aging after 30d, stale after 90d/ }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await page.getByRole('textbox', { name: 'Stale after' }).fill('180');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
  expect(JSON.parse(readFileSync(configFile, 'utf8'))).toEqual({ jira: FIXTURE_JIRA, staleness: { staleAfterDays: 180 } });

  await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Branches' }).click();
  await expect(statusOf('release/1.x')).toHaveAttribute('data-status', 'aging');
  await expect(statusOf('feature/SHOP-7-export')).toHaveAttribute('data-status', 'stale');
  await expect(page.locator('[data-branch-count]')).toContainText('stale after 180d');

  await page.goto(page.url().replace(/\/branches.*$/, '/settings'));
  await page.getByRole('textbox', { name: 'Aging after' }).fill('200');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('[data-field-error]')).toHaveText('Make it more than the 200 days after which a branch is aging.');
});

test.describe('on a repository hosted on GitHub', () => {
  test('a remote branch links to its page there', async ({ browser }) => {
    const clone = join(scratch, 'hosted');
    fixtureGit(fixtures, scratch, ['clone', '-q', fixtures.repos.branches.dir, clone]);
    fixtureGit(fixtures, clone, ['remote', 'set-url', 'origin', 'https://github.com/example/shop.git']);
    fixtureGit(fixtures, clone, ['branch', 'not-pushed']);
    const hosted = await startGittree(clone, { configHome });
    const other = await browser.newContext();
    try {
      const tab = await other.newPage();
      await tab.goto(hosted.authUrl);
      await expect(tab).toHaveURL(/\/history$/);
      await tab.goto(tab.url().replace(/\/history$/, '/branches?sel=origin%2Ffeature%2Fpayments'));
      const link = tab.locator('[data-branch-page]');
      await expect(link).toHaveText('GitHub ↗');
      await expect(link).toHaveAttribute('href', 'https://github.com/example/shop/tree/feature/payments');
      // main has its page through origin/main; a branch that was never pushed has none.
      await tab.goto(tab.url().replace(/\?.*$/, '?sel=main'));
      await expect(tab.locator('[data-branch-page]')).toHaveAttribute('href', 'https://github.com/example/shop/tree/main');
      await tab.goto(tab.url().replace(/\?.*$/, '?sel=not-pushed'));
      await expect(tab.locator('[data-branch-panel]')).toHaveAttribute('data-branch-panel', 'not-pushed');
      await expect(tab.locator('[data-branch-page]')).toHaveCount(0);
    } finally {
      await other.close();
      await hosted.stop();
    }
  });
});
