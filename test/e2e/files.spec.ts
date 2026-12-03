import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

import type { FixtureName } from '../fixtures/build.ts';
import { NO_LAZY_FETCH_SUPPORTED } from '../helpers/git.ts';
import { fixtures, startGittree, type Gittree } from './gittree.ts';

/**
 * PLAN §11 E2E for M6: the Files view. A file's commits across renames, a folder's, the file tree,
 * the Cmd+P finder, and the ways in and out: commit details, diffs, breadcrumbs, Show in History.
 * Then blame (the default for a file): showing a commit's change, blame before it, picked lines
 * and their history, find in file, the options, and line anchors on the hosting link.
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
const showDiff = (page: Page) => change(page).getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Diff' }).click();
const blameLine = (page: Page, line: number) => change(page).locator(`[data-blame-lines] [data-line="${line}"]`);
const finder = (page: Page) => page.getByRole('dialog', { name: 'File finder' });
const finderField = (page: Page) => finder(page).getByRole('combobox', { name: 'Find a file or folder' });
const tree = (page: Page) => page.getByRole('tree', { name: 'Files' });
const treeItem = (page: Page, path: string) => tree(page).locator(`[role=treeitem][data-tree-path="${path}"]`);
/** The tree's rows as "  name" lines, two spaces per level (row texts would include folders' History buttons). */
const treeRows = (page: Page) =>
  tree(page)
    .getByRole('treeitem')
    .evaluateAll((items) => items.map((item) => `${'  '.repeat(Number(item.getAttribute('aria-level')) - 1)}${item.getAttribute('aria-label')}`));
const treeFilter = (page: Page) => page.getByRole('searchbox', { name: 'Filter files' });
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
    // Blame first (the user's pick), at the selected commit.
    await expect(change(page).getByRole('heading')).toHaveText('src/api/login.ts');
    await expect(blameLine(page, 8)).toContainText('AUTH_VERSION = 3');
    await expect(blameLine(page, 8)).toHaveAttribute('data-sha', shas.head!);
  });

  test('j / k step through the commits, and each shows the file under the name it had', async () => {
    const { page } = s;
    await page.keyboard.press('j');
    await expect(selected(page)).toContainText('Rename auth to api/login');
    await expect.poll(() => param(page, 'sel')).toBe(shas.rename);
    await expect(change(page).getByRole('heading')).toHaveText('src/api/login.ts');
    await page.keyboard.press('j');
    await expect(change(page).getByRole('heading')).toHaveText('src/auth.ts');
    await page.keyboard.press('k');
    await expect(selected(page)).toContainText('Rename auth to api/login');
    // The change itself shows both names.
    await showDiff(page);
    await expect.poll(() => param(page, 'view')).toBe('diff');
    await expect(change(page).getByRole('heading')).toHaveText('src/auth.ts → src/api/login.ts');
  });

  test('Show in History searches for every name the file had', async () => {
    const { page } = s;
    await page.getByRole('link', { name: 'Show in History' }).click();
    await expect(page).toHaveURL(/\/history\?/);
    expect(param(page, 'q')).toBe('path:src/api/login.ts path:src/auth.ts');
    expect(param(page, 'sel')).toBe(shas.rename);
    await expect(page.getByText('3 matches')).toBeVisible();
  });

  test('the Files view without a file shows the tree; a folder’s History button lists the commits that changed it', async () => {
    const { page } = s;
    await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Files' }).click();
    await expect(page.getByRole('heading', { name: 'Pick a file or folder' })).toBeVisible();
    await expect(finder(page)).toBeHidden();
    // The top folder, folders first; the folders opened for login.ts above are still open.
    await expect
      .poll(() => treeRows(page))
      .toEqual(['assets', 'data', 'docs', 'legacy', 'odd', 'scripts', 'src', '  api', '    login.ts', '  日本語', 'with space', 'README.md']);
    // A click opens a folder (the user's pick) without leaving the page.
    await treeItem(page, 'legacy').click();
    await expect(treeItem(page, 'legacy')).toHaveAttribute('aria-expanded', 'true');
    await expect(treeItem(page, 'legacy/helpers.js')).toBeVisible();
    expect(param(page, 'path')).toBeNull();
    await treeItem(page, 'legacy').hover();
    await treeItem(page, 'legacy').getByRole('button', { name: 'History of legacy/' }).click();
    await expect.poll(() => param(page, 'path')).toBe('legacy');
    await expect(treeItem(page, 'legacy')).toHaveAttribute('aria-selected', 'true');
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

  test('opening a file opens its folders in the tree; a click on another file shows its history', async () => {
    const { page } = s;
    await page.goto(`${s.base}/files?path=src%2Fapi%2Flogin.ts`);
    await expect(treeItem(page, 'src/api/login.ts')).toHaveAttribute('aria-selected', 'true');
    await expect
      .poll(() => treeRows(page))
      .toEqual(['assets', 'data', 'docs', 'legacy', 'odd', 'scripts', 'src', '  api', '    login.ts', '  日本語', 'with space', 'README.md']);
    await treeItem(page, 'src/日本語').click();
    await treeItem(page, 'src/日本語/ファイル.ts').click();
    await expect.poll(() => param(page, 'path')).toBe('src/日本語/ファイル.ts');
    await expect(commits(page)).toHaveCount(1);
    await expect(treeItem(page, 'src/日本語/ファイル.ts')).toHaveAttribute('aria-selected', 'true');
    // A click closes an open folder; Close all folders closes the rest.
    await treeItem(page, 'src/api').click();
    await expect(treeItem(page, 'src/api/login.ts')).toHaveCount(0);
    await page.getByRole('button', { name: 'Close all folders' }).click();
    await expect.poll(() => treeRows(page)).toEqual(['assets', 'data', 'docs', 'legacy', 'odd', 'scripts', 'src', 'with space', 'README.md']);
  });

  test('the filter narrows the tree to matching names, and the keys browse it', async () => {
    const { page } = s;
    await page.goto(`${s.base}/files`);
    await treeFilter(page).fill('help');
    await expect.poll(() => treeRows(page)).toEqual(['legacy', '  helpers.js']);
    await expect(treeItem(page, 'legacy/helpers.js').locator('mark')).toHaveText('help');
    await expect(page.locator('[data-tree-matches]')).toHaveText('1');
    // ↓ goes into the tree at the first match; Enter shows its history.
    await treeFilter(page).press('ArrowDown');
    await expect(tree(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => param(page, 'path')).toBe('legacy/helpers.js');
    // Text with a slash is looked for in the paths.
    await treeFilter(page).fill('api/lo');
    await expect.poll(() => treeRows(page)).toEqual(['src', '  api', '    login.ts']);
    await treeFilter(page).fill('nothing here');
    await expect(page.locator('[data-file-tree]')).toContainText('No file or folder name has “nothing here”.');
    await treeFilter(page).press('Escape');
    await expect(treeFilter(page)).toHaveValue('');
    await expect.poll(() => treeRows(page)).toEqual(['assets', 'data', 'docs', 'legacy', '  helpers.js', 'odd', 'scripts', 'src', 'with space', 'README.md']);

    // ← goes to the folder above, then closes it; → opens it again.
    await tree(page).focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await expect(treeItem(page, 'legacy')).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('ArrowRight');
    await expect(treeItem(page, 'legacy')).toHaveAttribute('aria-expanded', 'true');
    // Enter on a folder shows its history; Space opens it, as a click does.
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await expect.poll(() => param(page, 'path')).toBe('docs');
    await expect(treeItem(page, 'docs')).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('Space');
    await expect(treeItem(page, 'docs')).toHaveAttribute('aria-expanded', 'true');
  });

  test('the tree can be hidden, and stays hidden after a reload', async () => {
    const { page } = s;
    await page.goto(`${s.base}/files?path=README.md`);
    await expect(treeItem(page, 'README.md')).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('button', { name: 'Hide the file tree' }).click();
    await expect(page.locator('[data-file-tree]')).toHaveCount(0);
    await page.reload();
    await expect(commits(page)).toHaveCount(1);
    await expect(page.locator('[data-file-tree]')).toHaveCount(0);
    // Without a file, the page offers the finder and the tree.
    await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Files' }).click();
    await page.getByRole('button', { name: 'Find a file or folder' }).click();
    await expect(finderField(page)).toBeFocused();
    // Nothing typed: the top folder, folders first.
    await expect(finder(page).getByRole('option').first()).toHaveText(/^assets\/.*folder$/);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Show the file tree' }).click();
    await expect(tree(page)).toBeVisible();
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
    await expect(blameLine(page, 2)).toContainText('attempts: 4');
    // The merge resolved the conflict: the line is its own.
    await expect(blameLine(page, 2)).toHaveAttribute('data-sha', shas['conflict-merge']!);
    await showDiff(page);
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
    await page.goto(`${s.base}/files?path=src%2Flimits.ts&sel=${shas['conflict-merge']}&parent=cc&view=diff`);
    await expect(change(page)).toContainText('No conflict resolutions here');
  });

  test('the hosting link points at picked lines', async () => {
    const { page } = s;
    await page.goto(`${s.base}/files?path=src%2Fretry.ts`);
    await change(page).getByRole('button', { name: 'Line 2', exact: true }).click();
    await change(page).getByRole('button', { name: 'Line 6', exact: true }).click({ modifiers: ['Shift'] });
    await expect.poll(() => param(page, 'lines')).toBe('2-6');
    const file = `https://github.com/example/shop/blob/${shas['conflict-merge']}/src/retry.ts`;
    await expect(page.locator('[data-picked-lines]')).toContainText('Lines 2–6');
    await expect(page.locator('[data-picked-lines]').getByRole('link', { name: 'GitHub ↗' })).toHaveAttribute('href', `${file}?plain=1#L2-L6`);
    // The toolbar's link too; without picked lines, the file.
    await expect(page.locator('nav[aria-label="Path"] ~ div').getByRole('link', { name: 'GitHub ↗' })).toHaveAttribute('href', `${file}?plain=1#L2-L6`);
    await page.locator('[data-picked-lines]').getByRole('button', { name: 'Clear the picked lines' }).click();
    await expect.poll(() => param(page, 'lines')).toBeNull();
    await expect(page.getByRole('link', { name: 'GitHub ↗' })).toHaveAttribute('href', file);
  });
});

test.describe('partial clones', () => {
  test.skip(!NO_LAZY_FETCH_SUPPORTED, 'git before 2.44 would download what the partial clone lacks');
  let s: Session;
  test.beforeAll(async ({ browser }) => {
    s = await open(browser, 'partial');
  });
  test.afterAll(() => close(s));

  test('lists the commits and says why there are no counts, renames or blame', async () => {
    const { page } = s;
    await page.goto(`${s.base}/files?path=src%2Fretry.ts`);
    await expect(page.locator('[data-history-notes]')).toContainText('this partial clone doesn’t store the file contents locally');
    await expect(commits(page)).toHaveCount(4);
    await expect(change(page)).toContainText('This repository is a partial clone');
  });
});

test.describe('blame', () => {
  const { shas } = fixtures.repos.blame;
  let s: Session;
  test.beforeAll(async ({ browser }) => {
    s = await open(browser, 'blame');
  });
  test.afterAll(() => close(s));

  test('names each line’s commit, skipping the reindent .git-blame-ignore-revs lists', async () => {
    const { page } = s;
    await page.goto(`${s.base}/files?path=src%2Fcart.ts`);
    await expect(blameLine(page, 14)).toHaveAttribute('data-sha', shas.head!);
    await expect(blameLine(page, 14)).toContainText('Math.max(0, item.quantity)');
    // Skipped: the lines go to the change before, marked.
    await expect(blameLine(page, 4)).toHaveAttribute('data-sha', shas.root!);
    await expect(blameLine(page, 4).getByLabel('Blamed past a commit .git-blame-ignore-revs lists')).toBeVisible();
    await expect(change(page).getByLabel('Skip 1 listed commit')).toBeChecked();
    await expect(change(page).locator('[data-age-legend]')).toBeVisible();
    await change(page).getByLabel('Skip 1 listed commit').uncheck();
    await expect.poll(() => param(page, 'skip')).toBe('0');
    await expect(blameLine(page, 4)).toHaveAttribute('data-sha', shas.reindent!);
    await change(page).getByLabel('Skip 1 listed commit').check();
    await expect.poll(() => param(page, 'skip')).toBeNull();
  });

  test('follows moved and copied lines on request', async () => {
    const { page } = s;
    await expect(blameLine(page, 27)).toHaveAttribute('data-sha', shas['move-in']!);
    await change(page).getByLabel('Moved lines').check();
    await expect.poll(() => param(page, 'moves')).toBe('1');
    await expect(blameLine(page, 27)).toHaveAttribute('data-sha', shas.root!);
    // Copied from money.ts: the list's commit has another file, so History shows it.
    await blameLine(page, 26).getByRole('button', { name: /^Show the change: / }).click();
    await expect(page).toHaveURL(/\/history\?/);
    expect(param(page, 'sel')).toBe(shas.root);
    expect(param(page, 'file')).toBe('src/money.ts');
  });

  test('clicking a commit shows its change, at those lines', async () => {
    const { page } = s;
    await page.goto(`${s.base}/files?path=src%2Fcart.ts`);
    await blameLine(page, 16).getByRole('button', { name: /^Show the change: / }).click();
    await expect.poll(() => param(page, 'sel')).toBe(shas.round);
    expect(param(page, 'view')).toBe('diff');
    expect(param(page, 'lines')).toBe('14');
    await expect(selected(page)).toContainText('Round totals');
    await expect(change(page).locator('[data-marked]')).toContainText('return Math.round(sum);');
  });

  test('↶ blames the version before the change, under the name the file had', async () => {
    const { page } = s;
    await page.goto(`${s.base}/files?path=src%2Fcart.ts`);
    await blameLine(page, 19).getByRole('button', { name: /^Blame before / }).click();
    await expect.poll(() => param(page, 'path')).toBe('src/basket.ts');
    expect(param(page, 'at')).toBe(shas.root);
    await expect(commits(page)).toHaveCount(1);
    await expect(change(page).getByRole('heading')).toHaveText('src/basket.ts');
    await expect(change(page).locator('[data-blame-lines] [data-marked]')).toHaveCount(1);
  });

  test('picked lines get a history of their own, followed back through the rename', async () => {
    const { page } = s;
    await page.goto(`${s.base}/files?path=src%2Fcart.ts`);
    await change(page).getByRole('button', { name: 'Line 11', exact: true }).click();
    await change(page).getByRole('button', { name: 'Line 17', exact: true }).click({ modifiers: ['Shift'] });
    await expect.poll(() => param(page, 'lines')).toBe('11-17');
    await page.locator('[data-picked-lines]').getByRole('button', { name: 'History of these lines' }).click();
    await expect.poll(() => param(page, 'L')).toBe('11-17');
    expect(param(page, 'at')).toBe(shas.head);
    await expect(commits(page)).toHaveText([/Clamp negative quantities/, /Indent with four spaces/, /Round totals/, /Start the basket/]);
    // The change to those lines first; blame marks them.
    await expect(change(page).locator('[data-line-diff]')).toContainText('lines 11–17 in this version');
    await commits(page).nth(3).click();
    await expect(change(page).locator('[data-line-diff]')).toContainText('src/basket.ts');
    await expect(change(page).locator('[data-line-diff]')).toContainText('lines 9–15 in this version, where they were added');
    await change(page).getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Blame' }).click();
    await expect(change(page).locator('[data-blame-lines] [data-marked]')).toHaveCount(7);
    // Back to the whole file.
    await page.locator('[data-traced-lines]').getByRole('button', { name: 'Back to the whole file’s history' }).click();
    await expect.poll(() => param(page, 'L')).toBeNull();
    await expect(commits(page)).toHaveCount(10);
  });

  test('finds text in the whole file with Cmd+F', async () => {
    const { page } = s;
    await page.goto(`${s.base}/files?path=src%2Fcart.ts`);
    await expect(blameLine(page, 1)).toBeVisible();
    const field = change(page).getByRole('searchbox', { name: 'Find in file' });
    await expect(async () => {
      if (!(await field.isVisible())) await page.keyboard.press('ControlOrMeta+f');
      await expect(field).toBeFocused({ timeout: 1_000 });
    }).toPass();
    await field.fill('total');
    const count = change(page).locator('[data-find-count]');
    await expect(count).toHaveText('1 of 3');
    await expect(change(page).locator('mark.find-current')).toHaveText('total');
    await field.press('Enter');
    await expect(count).toHaveText('2 of 3');
    await field.press('Shift+Enter');
    await field.press('Shift+Enter');
    await expect(count).toHaveText('3 of 3');
    await field.fill('TOTAL');
    await expect(count).toHaveText('No matches');
    await field.press('Escape');
    await expect(field).toBeHidden();
  });
});
