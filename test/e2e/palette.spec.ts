import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test, type BrowserContext, type Page } from '@playwright/test';

import { FIXTURE_JIRA } from '../fixtures/build.ts';
import { fixtures, startGittree, type Gittree } from './gittree.ts';

/**
 * PLAN §11 E2E for M4 part 3: the Cmd+K palette. Branches and tags select their commit (Shift+Enter
 * focuses a branch), commits come up by hash or subject, files by name (their history in the Files
 * view; Shift+Enter: a `path:` search), and the actions run; recent picks come first. Its own
 * settings folder, with the fixtures as a scan root: the other repositories are a pick away.
 */
test.describe.configure({ mode: 'serial' });

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'gittree-e2e-palette-')));
const configHome = join(scratch, 'config');
const { shas } = fixtures.repos.merges;

let gittree: Gittree;
let context: BrowserContext;
let page: Page;

const palette = () => page.getByRole('dialog', { name: 'Command palette' });
const field = () => palette().getByRole('combobox', { name: 'Go to, or run' });
const group = (name: string) => palette().getByRole('group', { name });
const selectedCommit = () => page.locator('[data-commit-list] [role=option][aria-selected=true]');
const param = (name: string) => new URL(page.url()).searchParams.get(name);

/** Opens the palette with the shortcut (again, if the page was still starting) and types `text`. */
async function search(text: string) {
  await expect(async () => {
    if (!(await palette().isVisible())) await page.keyboard.press('ControlOrMeta+k');
    await expect(field()).toBeFocused({ timeout: 1_000 });
  }).toPass();
  await field().fill(text);
}

test.beforeAll(async ({ browser }) => {
  mkdirSync(join(configHome, 'gittree'), { recursive: true });
  writeFileSync(join(configHome, 'gittree', 'config.json'), JSON.stringify({ jira: FIXTURE_JIRA, scanRoots: [fixtures.root] }));
  gittree = await startGittree(fixtures.repos.merges.dir, { configHome });
  context = await browser.newContext();
  page = await context.newPage();
  await page.goto(gittree.authUrl);
  await expect(page).toHaveURL(/\/history$/);
});

test.afterAll(async () => {
  await context.close();
  await gittree.stop();
  rmSync(scratch, { recursive: true, force: true });
});

test('Cmd+K opens the palette with the actions; Esc closes it and gives the focus back', async () => {
  await page.locator('[data-commit-list]').focus();
  await page.keyboard.press('ControlOrMeta+k');
  await expect(field()).toBeFocused();
  // merges has no remotes: no Fetch.
  await expect(group('Actions').getByRole('option')).toHaveText([
    /^Reload/,
    /^Topo order/,
    /^Turn on First-parent.*f$/,
    /^Turn on Topology only.*t$/,
    /^Branches….*b$/,
    /^Changes view/,
    /^Branches view/,
    /^Stats view/,
    /^Settings/,
  ]);
  await page.keyboard.press('Escape');
  await expect(palette()).toBeHidden();
  await expect(page.locator('[data-commit-list]')).toBeFocused();

  await page.getByRole('button', { name: /^Go to…/ }).click();
  await expect(palette()).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k'); // the shortcut closes it again
  await expect(palette()).toBeHidden();
  await expect(page.getByRole('button', { name: /^Go to…/ })).toBeFocused();
});

test('A branch selects the commit it points at; Shift+Enter focuses it instead', async () => {
  await search('shop-20');
  const branch = group('Branches and tags').getByRole('option').first();
  await expect(branch).toHaveText(/^feature\/SHOP-20-search.*SHOP-20 Search results.*branch$/);
  await expect(branch).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(palette()).toBeHidden();
  await expect.poll(() => param('sel')).toBe(shas['search-tip']);
  await expect(selectedCommit()).toContainText('SHOP-20 Search results');

  await search('shop-20');
  await page.keyboard.press('Shift+Enter');
  await expect.poll(() => param('focus')).toBe('feature/SHOP-20-search');
  await page.keyboard.press('Escape'); // clears the focus
  await expect.poll(() => param('focus')).toBeNull();
});

test('Commits come up by hash prefix or by the words of their subject', async () => {
  await search(shas['cross-a1']!.slice(0, 7));
  await expect(group('Commits').getByRole('option')).toHaveText([/^Cross A: add cache/]);
  await page.keyboard.press('Enter');
  await expect.poll(() => param('sel')).toBe(shas['cross-a1']);

  await search('cart model');
  await expect(palette().getByRole('group').first()).toHaveAccessibleName('Commits');
  await expect(group('Commits').getByRole('option').first()).toHaveText(/^SHOP-15 Cart model/);
  await page.keyboard.press('Enter');
  await expect(selectedCommit()).toContainText('SHOP-15 Cart model');
});

test('A file opens its history in the Files view; Shift+Enter searches History for it', async () => {
  await search('cart-page');
  const file = group('Files').getByRole('option').first();
  await expect(file).toHaveText(/^shop-15-cart-page\.md.*notes.*file$/);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/files\?path=notes%2Fshop-15-cart-page\.md$/);
  await expect(page.getByRole('region', { name: 'History' }).getByRole('option')).toHaveCount(1);

  await search('cart-page');
  await page.keyboard.press('Shift+Enter');
  await expect.poll(() => param('q')).toBe('path:notes/shop-15-cart-page.md');
  await expect(page.getByText('1 match')).toBeVisible();
  await page.goto(page.url().replace(/[?&]q=[^&]*/, '')); // drop the search again
  await expect(selectedCommit()).toBeVisible();
});

test('Actions: First-parent, the graph order, the Branches picker and Settings', async () => {
  await search('first-parent');
  await page.keyboard.press('Enter');
  await expect.poll(() => param('fp')).toBe('1');
  await search('first-parent');
  await expect(group('Actions').getByRole('option').first()).toHaveText(/^Turn off First-parent/);
  await page.keyboard.press('Enter');
  await expect.poll(() => param('fp')).toBeNull();

  await search('topo');
  await page.keyboard.press('Enter');
  await expect.poll(() => param('order')).toBe('topo');
  await search('date order');
  await page.keyboard.press('Enter');
  await expect.poll(() => param('order')).toBeNull();

  await search('branches');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Branches to show' })).toBeVisible();
  await expect(page.getByRole('searchbox', { name: 'Filter branches' })).toBeFocused();
  await page.keyboard.press('Escape');

  await search('settings');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  // From Settings, a branch goes back to the history.
  await search('main');
  await expect(group('Branches and tags').getByRole('option').first()).toHaveText(/^main/);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/history\?/);
  await expect.poll(() => param('sel')).toBe(shas.head);
});

test('Recent picks come first; another repository is a pick away, with its own recent picks', async () => {
  await page.keyboard.press('ControlOrMeta+k');
  await expect(group('Recent').getByRole('option')).toHaveText([
    /^main/,
    /^Settings/,
    /^Branches…/,
    /^Topo order/,
    /^Turn on First-parent/,
    /^shop-15-cart-page\.md/,
  ]);

  await field().fill('linear');
  await expect(palette().getByRole('group').first()).toHaveAccessibleName('Repositories');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'linear', exact: true })).toBeVisible();

  await page.keyboard.press('ControlOrMeta+k');
  await expect(group('Recent')).toHaveCount(0);
  await expect(group('Repositories').getByRole('option')).toHaveText([/^merges/]);
  await page.keyboard.press('Escape');
});

test('On the home page the palette lists repositories and Settings', async () => {
  await page.goto(`${gittree.origin}/`);
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
  await search('people');
  await expect(group('Repositories').getByRole('option').first()).toHaveText(/^people.*scan root$/);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'people', exact: true })).toBeVisible();
});
