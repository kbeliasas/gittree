import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test, type BrowserContext, type Page } from '@playwright/test';

import { FIXTURE_JIRA, fixtureGit } from '../fixtures/build.ts';
import { fixtures, startGittree, type Gittree } from './gittree.ts';

/**
 * PLAN §11 E2E for M4 part 2: the repository menu (recent, scanned, a typed path with folder
 * suggestions), a folder that becomes a scan root, Settings, and the home page `gittree` shows
 * outside a repository. Its own settings folder: other specs' gittrees don't show up in Recent.
 */
test.describe.configure({ mode: 'serial' });

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'gittree-e2e-repos-')));
const configHome = join(scratch, 'config');
const configFile = join(configHome, 'gittree', 'config.json');
const code = join(scratch, 'code');
const elsewhere = join(scratch, 'elsewhere');

let gittree: Gittree;
let context: BrowserContext;
let page: Page;

const menuButton = () => page.getByRole('banner').getByRole('heading').getByRole('button');
const menu = () => page.getByRole('dialog', { name: 'Switch repository' });
const field = () => page.getByRole('textbox', { name: 'Filter repositories, or type a path' });
const section = (name: string) => page.getByRole('region', { name });
const config = () => JSON.parse(readFileSync(configFile, 'utf8')) as Record<string, unknown>;

test.beforeAll(async ({ browser }) => {
  for (const [source, target] of [
    [fixtures.repos.linear.dir, 'shop'],
    [fixtures.repos.merges.dir, 'api'],
    [fixtures.repos.people.dir, 'tools/cli'],
  ] as const) {
    fixtureGit(fixtures, scratch, ['clone', '-q', source, join(code, target)]);
  }
  mkdirSync(join(code, 'tools', 'node_modules', 'dep', '.git'), { recursive: true }); // dependencies aren't listed
  mkdirSync(elsewhere);
  mkdirSync(join(configHome, 'gittree'), { recursive: true });
  writeFileSync(configFile, `${JSON.stringify({ theme: 'dark', jira: FIXTURE_JIRA }, null, 2)}\n`);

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

test('The repository menu lists recent repositories and opens a typed path', async () => {
  await menuButton().click();
  await expect(menu()).toBeVisible();
  await expect(field()).toBeFocused();
  await expect(section('Recent').getByRole('listitem')).toHaveCount(1);
  await expect(section('Recent')).toContainText('merges');
  await expect(section('Recent')).toContainText('open');

  await field().fill(join(code, 'shop'));
  await field().press('Enter');
  await expect(page.getByRole('heading', { name: 'shop', exact: true })).toBeVisible();
  await expect(menu()).toBeHidden();
  await expect(page.locator('[data-commit-count]')).toHaveText('6 commits');

  await menuButton().click();
  await expect(section('Recent').getByRole('listitem')).toHaveText([/^shop.*open/, /^merges/]);
  await page.keyboard.press('Escape');
  await expect(menu()).toBeHidden();
});

test('Typing a path suggests folders: Tab goes into one, a repository opens', async () => {
  await menuButton().click();
  await field().fill(`${code}/`);
  const folders = section('Folders');
  await expect(folders.getByRole('button')).toHaveText(['api/repository', 'shop/repository', 'tools/']);

  await field().fill(`${code}/t`);
  await expect(folders.getByRole('button')).toHaveText(['tools/']);
  await field().press('Tab');
  await expect(field()).toHaveValue(`${code}/tools/`);
  await expect(field()).toBeFocused();
  await expect(folders.getByRole('button')).toHaveText(['cli/repository', 'node_modules/']);
  await folders.getByRole('button', { name: /^cli/ }).click();
  await expect(page.getByRole('heading', { name: 'cli', exact: true })).toBeVisible();
});

test('A folder with repositories in it can become a scan root', async () => {
  await menuButton().click();
  await field().fill(code);
  await field().press('Enter');
  const report = page.locator('[data-folder-report]');
  await expect(report).toContainText(`${code} isn’t a git repository, but 3 repositories are in it.`);
  await report.getByRole('button', { name: 'Add as a scan root' }).click();
  await expect(report).toContainText(`Added ${code} as a scan root`);
  // shop and cli are recent already; api is only in the scan root now.
  await expect(section('In scan roots').getByRole('listitem')).toHaveText([/^api/]);
  await expect(page.locator('[data-scan-status]')).toContainText(`${code} (3 repositories)`);
  expect(config()).toEqual({ theme: 'dark', jira: FIXTURE_JIRA, scanRoots: [code] });
});

test('A recent repository can be taken off the list', async () => {
  const shop = section('Recent').getByRole('listitem').filter({ hasText: /^shop/ });
  await shop.hover();
  await shop.getByRole('button', { name: 'Remove shop from Recent' }).click();
  await expect(section('Recent').getByRole('listitem')).toHaveText([/^cli.*open/, /^merges/]);
  await expect(section('In scan roots').getByRole('listitem')).toHaveText([/^api/, /^shop/]);

  await field().fill('sho');
  await expect(page.locator('[data-repo-row]')).toHaveCount(1);
  await field().press('Enter');
  await expect(page.getByRole('heading', { name: 'shop', exact: true })).toBeVisible();
});

test('Settings saves Jira and scan roots to config.json and keeps the rest of it', async () => {
  await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  const roots = page.getByRole('list', { name: 'Scan roots' });
  await expect(roots).toContainText(code);
  await expect(roots).toContainText('3 repositories');

  const save = page.getByRole('button', { name: 'Save' });
  await expect(save).toBeDisabled();
  await page.getByLabel('Base URL').fill('jira.example.com');
  await save.click();
  await expect(page.locator('[data-field-error]')).toHaveText(/http\(s\) address/);

  await page.getByLabel('Base URL').fill('https://acme.atlassian.net');
  await page.getByLabel('Project keys').fill('SHOP, ops, NEW');
  await roots.getByRole('button', { name: `Remove ${code}` }).click();
  const folder = page.getByRole('textbox', { name: 'Folder to add as a scan root' });
  await folder.fill(`${scratch}/co`);
  await expect(page.getByRole('list', { name: 'Folder suggestions' })).toContainText('code/');
  await folder.press('Tab');
  await expect(folder).toHaveValue(`${code}/`);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(roots).toContainText(code);
  await save.click();
  await expect(page.getByText('Saved.')).toBeVisible();
  expect(config()).toEqual({ theme: 'dark', jira: { baseUrl: 'https://acme.atlassian.net', projectKeys: ['SHOP', 'OPS', 'NEW'] }, scanRoots: [code] });
});

test('gittree started outside a repository opens the home page with the repository list', async () => {
  const outside = await startGittree(null, { configHome, cwd: elsewhere });
  try {
    const other = await context.newPage();
    await other.goto(outside.authUrl);
    await expect(other).toHaveURL(new RegExp(`/\\?folder=${encodeURIComponent(elsewhere)}$`));
    await expect(other.getByRole('heading', { name: 'Repositories' })).toBeVisible();
    await expect(other.locator('[data-folder-report]')).toContainText(`${elsewhere} isn’t a git repository, and there are none in it`);
    await expect(other.getByRole('region', { name: 'Recent' })).toContainText('shop');
    await other.getByRole('region', { name: 'In scan roots' }).getByRole('link', { name: /^api/ }).click();
    await expect(other.getByRole('heading', { name: 'api', exact: true })).toBeVisible();
    await other.close();
  } finally {
    await outside.stop();
  }
});
