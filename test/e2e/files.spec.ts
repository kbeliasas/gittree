import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

import type { FixtureName } from '../fixtures/build.ts';
import { NO_LAZY_FETCH_SUPPORTED } from '../helpers/git.ts';
import { fixtures, startGittree, type Gittree } from './gittree.ts';

/**
 * PLAN §11 E2E for M6 part 1: the Files view. A file's commits across renames, a folder's, the
 * Cmd+P finder, and the ways in and out: commit details, diffs, breadcrumbs, Show in History.
 */
test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1440, height: 900 } });

interface Session {
  gittree: Gittree;
  context: BrowserContext;
  page: Page;
  /** The repository's pages: `<origin>/r/<id>`. */
  base: string;
}

async function open(browser: Browser, name: FixtureName): Promise<Session> {
  const gittree = await startGittree(fixtures.repos[name].dir);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(gittree.authUrl);
  await expect(page).toHaveURL(/\/r\/[0-9a-f]{12}\/history$/);
  return { gittree, context, page, base: page.url().replace(/\/history$/, '') };
}

async function close(session: Session | undefined): Promise<void> {
  await session?.context.close();
  await session?.gittree.stop();
}

const commits = (page: Page) => page.getByRole('region', { name: 'History' }).getByRole('option');
const selected = (page: Page) => page.locator('[data-file-history] [role=option][aria-selected=true]');
const change = (page: Page) => page.getByRole('region', { name: 'Change' });
const finder = (page: Page) => page.getByRole('dialog', { name: 'File finder' });
const finderField = (page: Page) => finder(page).getByRole('combobox', { name: 'Find a file or folder' });
const param = (page: Page, key: string) => new URL(page.url()).searchParams.get(key);

/** Opens the finder with the shortcut (again, if the page was still starting). */
async function openFinder(page: Page) {
  await expect(async () => {
    if (!(await finder(page).isVisible())) await page.keyboard.press('ControlOrMeta+p');
    await expect(finderField(page)).toBeFocused({ timeout: 1_000 });
  }).toPass();
}

test.describe('files', () => {
  const { shas } = fixtures.repos.files;
  let s: Session;
  test.beforeAll(async ({ browser }) => {
    s = await open(browser, 'files');
  });
  test.afterAll(() => close(s));

  test('a file’s History button in the commit details lists its commits, renames followed', async () => {
    const { page } = s;
    await page.goto(`${s.base}/history?sel=${shas.head}`);
    const details = page.getByRole('complementary', { name: 'Selected commit' });
    await details.locator('button[data-path="src/api/login.ts"]').hover();
    await details.getByRole('button', { name: 'History of src/api/login.ts' }).click();
    // HEAD's commit: the view follows HEAD, so the URL names no revision.
    await expect(page).toHaveURL(/\/files\?path=src%2Fapi%2Flogin\.ts$/);
    await expect(commits(page)).toHaveCount(3);
    await expect(commits(page).nth(0)).toContainText('Edit login and data');
    await expect(commits(page).nth(1)).toContainText('Rename auth to api/login');
    await expect(commits(page).nth(1)).toContainText('renamed from src/auth.ts');
    await expect(commits(page).nth(2)).toContainText('Add auth module, helpers and assets');
    await expect(selected(page)).toContainText('Edit login and data');
    await expect(change(page).getByRole('heading')).toHaveText('src/api/login.ts');
    await expect(change(page)).toContainText('AUTH_VERSION = 3');
  });

  test('j / k step through the commits, and each shows the file under the name it had', async () => {
    const { page } = s;
    await page.keyboard.press('j');
    await expect(selected(page)).toContainText('Rename auth to api/login');
    await expect.poll(() => param(page, 'sel')).toBe(shas.rename);
    await expect(change(page).getByRole('heading')).toHaveText('src/auth.ts → src/api/login.ts');
    await page.keyboard.press('j');
    await expect(change(page).getByRole('heading')).toHaveText('src/auth.ts');
    await page.keyboard.press('k');
    await expect(selected(page)).toContainText('Rename auth to api/login');
  });

  test('Show in History searches for every name the file had', async () => {
    const { page } = s;
    await page.getByRole('link', { name: 'Show in History' }).click();
    await expect(page).toHaveURL(/\/history\?/);
    expect(param(page, 'q')).toBe('path:src/api/login.ts path:src/auth.ts');
    expect(param(page, 'sel')).toBe(shas.rename);
    await expect(page.getByText('3 matches')).toBeVisible();
  });

  test('the Files view without a file opens the finder; a folder lists the commits that changed it', async () => {
    const { page } = s;
    await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Files' }).click();
    await expect(finderField(page)).toBeFocused();
    // Nothing typed: the top folder, folders first.
    await expect(finder(page).getByRole('option').first()).toHaveText(/^assets\/.*folder$/);
    await finderField(page).fill('legacy');
    await finder(page).getByRole('option', { name: /^legacy\// }).click();
    await expect.poll(() => param(page, 'path')).toBe('legacy');
    await expect(commits(page)).toHaveCount(2);
    await expect(commits(page).nth(0)).toContainText('Delete format helper');
    await expect(commits(page).nth(0)).toContainText('1 file');
    await expect(commits(page).nth(1)).toContainText('2 files');

    const files = change(page).getByRole('navigation', { name: 'Changed files' }).locator('button[data-path]');
    await expect(files).toHaveText([/format\.js/]);
    await page.keyboard.press('j');
    await expect(files).toHaveCount(2);
    await change(page).locator('button[data-path="legacy/helpers.js"]').click();
    await expect.poll(() => param(page, 'file')).toBe('legacy/helpers.js');
    await expect(change(page).getByRole('heading')).toHaveText('old/helpers.js → legacy/helpers.js');

    // A file in the folder opens its own history, with the same commit selected.
    await change(page).getByRole('button', { name: 'History', exact: true }).click();
    await expect.poll(() => param(page, 'path')).toBe('legacy/helpers.js');
    await expect(selected(page)).toContainText('Move old helpers to legacy');
    await expect(commits(page)).toHaveCount(2);
  });

  test('the path’s folders open their own history', async () => {
    const { page } = s;
    await page.goto(`${s.base}/files?path=src%2Fapi%2Flogin.ts`);
    await page.getByRole('navigation', { name: 'Path' }).getByRole('button', { name: 'src' }).click();
    await expect.poll(() => param(page, 'path')).toBe('src');
    await expect(commits(page)).toHaveCount(3);
    await expect(commits(page).nth(1)).toContainText('1 file');
  });

  test('a deleted file lists its deletion and where it came from', async () => {
    const { page } = s;
    await page.goto(`${s.base}/files?path=legacy%2Fformat.js`);
    await expect(page.locator('[data-history-notes]')).toContainText('Not in this revision any more');
    await expect(commits(page)).toHaveCount(3);
    await expect(commits(page).nth(0)).toContainText('Delete format helper');
    await expect(commits(page).nth(1)).toContainText('renamed from old/format.js');
    await expect(change(page).getByRole('heading')).toHaveText('legacy/format.js');
  });

  test('from an older commit, the history goes up to that commit until HEAD is picked again', async () => {
    const { page } = s;
    await page.goto(`${s.base}/history?sel=${shas.rename}&file=src%2Fapi%2Flogin.ts`);
    await page.getByRole('region', { name: 'Diff' }).getByRole('button', { name: 'History', exact: true }).click();
    await expect.poll(() => param(page, 'at')).toBe(shas.rename);
    await expect(commits(page)).toHaveCount(2);
    await page.getByRole('button', { name: 'go to HEAD' }).click();
    await expect.poll(() => param(page, 'at')).toBeNull();
    await expect(commits(page)).toHaveCount(3);
  });

  test('Cmd+P in History finds the selected commit’s files', async () => {
    const { page } = s;
    await page.goto(`${s.base}/history?sel=${shas.root}`);
    await openFinder(page);
    await expect(finderField(page)).toHaveAttribute('placeholder', `Go to a file or folder at ${shas.root!.slice(0, 7)}`);
    await finderField(page).fill('auth');
    await expect(finder(page).getByRole('option').first()).toHaveText(/^auth\.ts\s*src$/);
    await page.keyboard.press('Enter');
    await expect.poll(() => param(page, 'path')).toBe('src/auth.ts');
    expect(param(page, 'at')).toBe(shas.root);
    await expect(commits(page)).toHaveCount(1);

    // Shift+Enter searches History instead.
    await openFinder(page);
    await finderField(page).fill('auth');
    await page.keyboard.press('Shift+Enter');
    await expect(page).toHaveURL(/\/history\?/);
    expect(param(page, 'q')).toBe('path:src/auth.ts');
  });
});

test.describe('merges and hosting links', () => {
  const { shas } = fixtures.repos.conflicts;
  let s: Session;
  test.beforeAll(async ({ browser }) => {
    s = await open(browser, 'conflicts');
  });
  test.afterAll(() => close(s));

  test('a merge that changed the file can be compared with each parent or its conflict resolutions', async () => {
    const { page } = s;
    await page.goto(`${s.base}/files?path=src%2Fretry.ts`);
    await expect(commits(page)).toHaveCount(4);
    await expect(commits(page).nth(0)).toContainText('merge');
    await expect(change(page)).toContainText('attempts: 4');
    const compare = change(page).getByRole('group', { name: 'Compare with' });
    await compare.getByRole('button', { name: 'conflicts' }).click();
    await expect.poll(() => param(page, 'parent')).toBe('cc');
    await expect(change(page)).toContainText('attempts: 5');
    await expect(page.getByRole('link', { name: 'GitHub ↗' })).toHaveAttribute(
      'href',
      `https://github.com/example/shop/blob/${shas['conflict-merge']}/src/retry.ts`,
    );
  });

  test('a merge that only combined both sides has no conflict resolutions in the file', async () => {
    const { page } = s;
    await page.goto(`${s.base}/files?path=src%2Flimits.ts&sel=${shas['conflict-merge']}&parent=cc`);
    await expect(change(page)).toContainText('No conflict resolutions here');
  });
});

test.describe('partial clones', () => {
  test.skip(!NO_LAZY_FETCH_SUPPORTED, 'git before 2.44 would download what the partial clone lacks');
  let s: Session;
  test.beforeAll(async ({ browser }) => {
    s = await open(browser, 'partial');
  });
  test.afterAll(() => close(s));

  test('lists the commits and says why there are no counts or renames', async () => {
    const { page } = s;
    await page.goto(`${s.base}/files?path=src%2Fretry.ts`);
    await expect(page.locator('[data-history-notes]')).toContainText('this partial clone doesn’t store the file contents locally');
    await expect(commits(page)).toHaveCount(4);
  });
});
