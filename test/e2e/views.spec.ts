import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';

import { fixtures, startGittree, type Gittree } from './gittree.ts';

/** PLAN §11 E2E for M3 part 3: First-parent, Topology only, the Branches picker and badge menu, keys. */
test.describe.configure({ mode: 'serial' });

let gittree: Gittree;
let context: BrowserContext;
let page: Page;
let historyUrl: string;

const rows = () => page.locator('[role=option][data-sha]');
const subjects = (list: Locator) =>
  list.evaluateAll((items) =>
    items
      .sort((a, b) => Number(a.getAttribute('data-row')) - Number(b.getAttribute('data-row')))
      .map((r) => r.querySelector('span.truncate:not([data-badge])')?.textContent),
  );
const count = () => page.locator('[data-commit-count]');
const param = (name: string) => new URL(page.url()).searchParams.get(name);
const picker = () => page.getByRole('dialog', { name: 'Branches to show' });

const MAIN_LINE = [
  'Release 1.1.0',
  "Merge branch 'feature/SHOP-15-cart'",
  'Merge topics docs, ci and lint',
  "Merge branch 'cross/b'",
  "Merge branch 'cross/a'",
  "Merge branch 'feature/SHOP-12-login'",
  'Fix typo in README',
  'Add app shell',
  'Initial commit',
];

test.beforeAll(async ({ browser }) => {
  gittree = await startGittree(fixtures.repos.merges.dir);
  context = await browser.newContext();
  page = await context.newPage();
  await page.goto(gittree.authUrl);
  await expect(page).toHaveURL(/\/history$/);
  historyUrl = page.url();
});

test.afterAll(async () => {
  await context.close();
  await gittree.stop();
});

test('First-parent shows the default branch as a sequence of merges; f toggles it', async () => {
  await page.getByRole('button', { name: 'First-parent' }).click();
  await expect(page).toHaveURL(/fp=1/);
  await expect(count()).toHaveText('9 of 24 commits shown');
  expect(await subjects(rows())).toEqual(MAIN_LINE);

  await page.locator('[data-commit-list]').focus();
  await page.keyboard.press('f');
  await expect(count()).toHaveText('24 commits');
  expect(param('fp')).toBeNull();
});

test('Topology only folds the rest with +N counts; with First-parent only merges and ends remain', async () => {
  await page.keyboard.press('t');
  await expect(page).toHaveURL(/topology=1/);
  await expect(count()).toHaveText('20 of 24 commits shown');
  await expect(page.locator('[role=option]', { hasText: 'SHOP-20 Search results' }).locator('[data-folded]')).toHaveText('+1');
  await expect(page.locator('[role=option]', { hasText: 'Add login form' })).toHaveCount(0);

  await page.keyboard.press('f');
  await expect(count()).toHaveText('7 of 24 commits shown');
  expect(await subjects(rows())).toEqual(MAIN_LINE.filter((s) => s.startsWith('Merge') || s === 'Release 1.1.0' || s === 'Initial commit'));
  await expect(page.locator('[role=option]', { hasText: "feature/SHOP-12-login'" }).locator('[data-folded]')).toHaveText('+2');
});

test('First-parent follows the focused branch', async () => {
  await page.goto(`${historyUrl}?fp=1&focus=${encodeURIComponent('feature/SHOP-20-search')}`);
  await expect(count()).toHaveText('10 of 24 commits shown');
  expect((await subjects(rows())).slice(0, 3)).toEqual(['SHOP-20 Search results', 'SHOP-20 Search box', "Merge branch 'feature/SHOP-15-cart'"]);
});

test('the Branches picker: presets, one branch only, a custom pick, tags', async () => {
  await page.goto(historyUrl);
  await page.getByRole('button', { name: /^Branches/ }).click();
  await expect(picker()).toBeVisible();
  await expect(page.getByRole('searchbox', { name: 'Filter branches' })).toBeFocused();

  // Only one branch: what it reaches.
  await page.keyboard.type('12-login');
  const row = picker().locator('li', { hasText: 'feature/SHOP-12-login' });
  await row.hover();
  await row.getByRole('button', { name: 'only' }).click();
  expect(param('show')).toBe('feature/SHOP-12-login');
  await expect(count()).toHaveText('4 of 24 commits shown');
  await expect(page.locator('[data-branch-picks]')).toHaveText('feature/SHOP-12-login');

  // Adding a branch to the pick.
  await page.getByRole('searchbox', { name: 'Filter branches' }).fill('');
  await picker().getByRole('checkbox', { name: 'feature/SHOP-20-search' }).check();
  await expect(page.locator('[data-branch-picks]')).toHaveText('2 of 9 branches');
  await expect(count()).toHaveText('23 of 24 commits shown'); // everything but main's newest

  // The current branch, and no tags.
  await picker().getByRole('button', { name: 'Current' }).click();
  expect(param('show')).toBeNull();
  expect(param('refs')).toBe('head');
  await expect(count()).toHaveText('22 of 24 commits shown'); // SHOP-20 isn't merged
  await picker().getByRole('checkbox', { name: /^Tags/ }).uncheck();
  await expect(page.locator('[data-branch-picks]')).toHaveText('Current (main) · no tags');
  await expect(page.locator('[data-badge="tag:v1.0.0"]')).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(picker()).toHaveCount(0);
  await expect(page).toHaveURL(/refs=head/); // Esc only closed the picker
});

test('right-clicking a branch badge shows only that branch, or hides it', async () => {
  await page.goto(historyUrl);
  await page.locator('[data-badge="feature/SHOP-12-login"]').click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Branch feature/SHOP-12-login' });
  await expect(menu.getByRole('menuitem')).toHaveText(['Focus this branch', 'Show only this branch', 'Hide this branch']);
  await menu.getByRole('menuitem', { name: 'Show only this branch' }).click();
  await expect(menu).toHaveCount(0);
  await expect(count()).toHaveText('4 of 24 commits shown');

  await page.goBack();
  await expect(count()).toHaveText('24 commits');
  await page.locator('[data-badge="feature/SHOP-20-search"]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Hide this branch' }).click();
  await expect(count()).toHaveText('22 of 24 commits shown');
  await expect(page.locator('[data-badge="feature/SHOP-20-search"]')).toHaveCount(0);

  await page.locator('[data-badge="tag:v1.1.0"]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Hide tags' }).click();
  await expect(page.locator('[data-badge="tag:v1.1.0"]')).toHaveCount(0);
  expect(param('tags')).toBe('hide');
});

test('b opens the picker; search counts and steps through the commits shown only', async () => {
  await page.goto(`${historyUrl}?topology=1&q=SHOP`);
  await expect(page.getByText('5 matches')).toBeVisible(); // of 8: folded ones don't count
  await page.locator('[data-commit-list]').focus();
  await page.keyboard.press('b');
  await expect(picker()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(picker()).toHaveCount(0);
});

test.describe('with remote branches', () => {
  test('Local hides commits only remotes have; Current shows HEAD and its upstream', async ({ browser }) => {
    const branches = await startGittree(fixtures.repos.branches.dir);
    const other = await browser.newContext();
    try {
      const tab = await other.newPage();
      await tab.goto(branches.authUrl);
      await expect(tab).toHaveURL(/\/history$/);
      const base = tab.url();
      const counted = tab.locator('[data-commit-count]');
      await expect(counted).toHaveText('29 commits');
      await tab.goto(`${base}?refs=local`);
      await expect(counted).toHaveText('27 of 29 commits shown');
      await expect(tab.locator('[data-badge="origin/hotfix/typo"]')).toHaveCount(0);
      await tab.goto(`${base}?refs=origin`);
      await expect(counted).toHaveText('29 commits');
      await tab.goto(`${base}?refs=head`);
      await expect(counted).toHaveText('14 of 29 commits shown');
      await expect(tab.locator('[data-branch-picks]')).toHaveText('Current (main)');
    } finally {
      await other.close();
      await branches.stop();
    }
  });
});
