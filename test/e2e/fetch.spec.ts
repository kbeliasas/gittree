import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test, type BrowserContext, type Page } from '@playwright/test';

import { fixtureGit } from '../fixtures/build.ts';
import { fixtures, startGittree, type Gittree } from './gittree.ts';

/**
 * PLAN §11 E2E for M4 part 1: Fetch with progress, its result and Stop; the "history changed"
 * banner and Refresh. Fetch writes, so it runs on throwaway clones of `merges`, never on the
 * shared fixtures: `work` is what gittree shows, `other` pushes new work to their origin.
 */
test.describe.configure({ mode: 'serial' });

const scratch = mkdtempSync(join(realpathSync(tmpdir()), 'gittree-e2e-fetch-'));
const origin = join(scratch, 'origin.git');
const work = join(scratch, 'work');
const other = join(scratch, 'other');
const git = (dir: string, ...args: string[]) => fixtureGit(fixtures, dir, args);

let gittree: Gittree;
let context: BrowserContext;
let page: Page;

const status = () => page.locator('[data-fetch-status]');
const result = () => page.getByRole('dialog', { name: 'Fetch result' });
const banner = () => page.locator('[data-stale-banner]');
const badge = (name: string) => page.locator('[data-badge]', { hasText: name });
const fetchButton = () => page.getByRole('button', { name: 'Fetch', exact: true });

/** What happens when you come back to the tab: the check runs on focus (at most once a second). */
async function comeBack() {
  await expect(async () => {
    await page.evaluate("window.dispatchEvent(new Event('focus'))"); // a string: the specs have no DOM types
    await expect(banner()).toBeVisible({ timeout: 500 });
  }).toPass();
}

test.beforeAll(async ({ browser }) => {
  git(scratch, 'clone', '-q', '--bare', '--no-hardlinks', fixtures.repos.merges.dir, origin);
  git(scratch, 'clone', '-q', origin, work);
  git(scratch, 'clone', '-q', origin, other);
  gittree = await startGittree(work);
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

test('Fetch brings new work in and lists what changed; a change selects its commit', async () => {
  await expect(status()).toHaveText('never fetched');
  git(other, 'commit', '-q', '--allow-empty', '-m', 'SHOP-40 Remote work');
  git(other, 'push', '-q', 'origin', 'HEAD:main');
  git(other, 'push', '-q', 'origin', '--delete', 'topic/ci');
  const sha = git(other, 'rev-parse', 'HEAD');

  await fetchButton().click();
  await expect(result().getByRole('heading', { level: 2 })).toHaveText('Fetched: 2 changes');
  await expect(result().getByRole('region', { name: 'Updated' })).toContainText('origin/main');
  await expect(result().getByRole('region', { name: 'Deleted' })).toContainText('origin/topic/ci');
  await expect(status()).toHaveText('fetched just now · 2 changes');
  await expect(page.locator('[data-commit-count]')).toHaveText('25 commits'); // the history reloaded
  await expect(badge('origin/topic/ci')).toHaveCount(0);

  await result().getByRole('button', { name: /origin\/main/ }).click();
  await expect(result()).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`sel=${sha}`));
  await expect(page.locator(`[role=option][data-sha="${sha}"]`)).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[role=option][aria-selected=true]')).toContainText('SHOP-40 Remote work');
});

test('Fetching again finds nothing new; the result reopens from the header', async () => {
  await status().getByRole('button', { name: '2 changes' }).click();
  await expect(result()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(result()).toBeHidden();

  await fetchButton().click();
  await expect(status()).toHaveText('fetched just now · nothing new');
  await expect(result()).toBeHidden();
});

test('Work done elsewhere shows the banner when you come back; Reload brings it in', async () => {
  const selected = new URL(page.url()).searchParams.get('sel');
  git(work, 'branch', 'spike/elsewhere', 'HEAD~2');
  await comeBack();
  await expect(banner()).toContainText('History changed');
  await banner().getByRole('button', { name: 'Reload' }).click();
  await expect(banner()).toBeHidden();
  await expect(badge('spike/elsewhere')).toBeVisible();
  expect(new URL(page.url()).searchParams.get('sel')).toBe(selected); // the selection stays
});

test('Dismissing keeps the history as loaded; Refresh reloads at once, or says it is up to date', async () => {
  git(work, 'tag', 'e2e-mark', 'HEAD~1');
  await comeBack();
  await banner().getByRole('button', { name: 'Dismiss' }).click();
  await expect(banner()).toBeHidden();
  await expect(badge('e2e-mark')).toHaveCount(0);

  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(badge('e2e-mark')).toBeVisible();
  await expect(banner()).toBeHidden();
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByRole('button', { name: 'Up to date' })).toBeVisible();
});

test('Stop ends a fetch that hangs, and the next fetch can start', async () => {
  git(work, 'remote', 'add', 'zz-slow', 'ssh://git@example.invalid/slow.git');
  git(work, 'config', 'core.sshCommand', "sh -c 'sleep 30' --"); // a remote that never answers
  try {
    await fetchButton().click();
    await expect(page.locator('[data-fetch-progress]')).toContainText('zz-slow: Connecting');
    await expect(page.getByRole('button', { name: 'Refresh' })).toBeDisabled();
    await page.getByRole('button', { name: 'Stop' }).click();
    await expect(status()).toContainText('stopped');
  } finally {
    git(work, 'remote', 'remove', 'zz-slow');
    git(work, 'config', '--unset', 'core.sshCommand');
  }
  await fetchButton().click(); // the server let go of the stopped fetch
  await expect(status()).toHaveText('fetched just now · nothing new');
});

test("A remote that fails shows git's message", async () => {
  git(work, 'remote', 'add', 'zz-broken', join(scratch, 'missing.git'));
  try {
    await fetchButton().click();
    await expect(result().getByRole('heading', { level: 2 })).toHaveText('Fetch failed');
    await expect(result().locator('[data-fetch-error]')).toContainText('does not appear to be a git repository');
    await expect(result().locator('[data-fetch-error]')).toContainText('could not fetch zz-broken');
    await expect(status()).toHaveText('fetched just now · fetch failed');
  } finally {
    git(work, 'remote', 'remove', 'zz-broken');
  }
});

test('The Cmd+K palette runs Fetch too', async () => {
  await expect(async () => {
    if (!(await page.getByRole('dialog', { name: 'Command palette' }).isVisible())) await page.keyboard.press('ControlOrMeta+k');
    await expect(page.getByRole('combobox', { name: 'Go to, or run' })).toBeFocused({ timeout: 1_000 });
  }).toPass();
  await page.getByRole('combobox', { name: 'Go to, or run' }).fill('fetch');
  await expect(page.getByRole('group', { name: 'Actions' }).getByRole('option').first()).toHaveText(/^Fetch/);
  await page.keyboard.press('Enter');
  await expect(status()).toHaveText('fetched just now · nothing new');
});
