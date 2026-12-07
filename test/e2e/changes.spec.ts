import { appendFileSync, cpSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

import { fixtureGit } from '../fixtures/build.ts';
import { fixtures, startGittree, type Gittree } from './gittree.ts';

/**
 * PLAN §11 E2E for the Changes view: uncommitted changes grouped as git status groups them
 * (conflicts, staged, unstaged, untracked) with one file's diff at a time, j / k across the groups,
 * the stashes and their files, a merge stopped at conflicts, reading the working tree again when the
 * window regains focus and on Refresh, and a bare repository. Also History's "Uncommitted changes"
 * row above HEAD and the count next to Changes in the nav. Edits happen in a copy, never in the
 * shared fixtures.
 */
test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1440, height: 900 } });

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'gittree-e2e-changes-')));
test.afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Session {
  gittree: Gittree;
  context: BrowserContext;
  page: Page;
  /** The repository's pages: `<origin>/r/<id>`. */
  base: string;
}

async function open(browser: Browser, dir: string): Promise<Session> {
  const gittree = await startGittree(dir);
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

const list = (page: Page) => page.getByRole('navigation', { name: 'Changed files' });
const group = (page: Page, name: string) => list(page).getByRole('region', { name, exact: true });
/** A group's files, by path. */
const paths = (page: Page, name: string) => group(page, name).locator('button[data-path]').evaluateAll((buttons) => buttons.map((b) => b.getAttribute('data-path')));
const file = (page: Page, name: string, path: string) => group(page, name).locator(`button[data-path="${path}"]`);
const diff = (page: Page) => page.getByRole('region', { name: 'Diff' });
const param = (page: Page, key: string) => new URL(page.url()).searchParams.get(key);
const navCount = (page: Page) => page.getByRole('navigation', { name: 'Views' }).locator('[data-change-count]');
const stash = (page: Page, index: number) => group(page, 'Stashes').locator('li[data-stash]').nth(index);
/** History's "Uncommitted changes" row. */
const workRow = (page: Page) => page.locator('[role=option][data-uncommitted]');
const workDetails = (page: Page) => page.getByRole('complementary', { name: 'Uncommitted changes' });

/** The window regains focus until `check` passes: that's when the view reads the working tree again. */
async function refocusUntil(page: Page, check: () => Promise<void>): Promise<void> {
  await expect(async () => {
    await page.evaluate('window.dispatchEvent(new Event("focus"))'); // a string: the specs' tsconfig has no DOM types
    await check();
  }).toPass({ intervals: [1_100] }); // at most one read a second
}

test.describe('a working tree with changes in every group', () => {
  let s: Session | undefined;
  test.beforeAll(async ({ browser }) => {
    s = await open(browser, fixtures.repos.changes.dir);
  });
  test.afterAll(() => close(s));

  test('lists the changes by group and opens the first file', async () => {
    const { page, base } = s!;
    await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Changes' }).click();
    await expect(page).toHaveURL(`${base}/changes?area=staged&file=docs%2Fdrop.md`);
    await expect(list(page)).toContainText('1 commit ahead of origin/main');
    expect(await paths(page, 'Staged')).toEqual(['docs/drop.md', 'src/app.ts', 'src/both.ts', 'src/new.ts', 'src/renamed.ts']);
    expect(await paths(page, 'Unstaged')).toEqual(['assets/logo.png', 'docs/notes.md', 'scripts/run.sh', 'src/both.ts', 'src/util.ts']);
    expect(await paths(page, 'Untracked')).toEqual(['TODO.md', 'data.bin', 'drafts/idea.txt', 'drafts/spaced ü.md', 'empty.txt', 'readme-link']);
    await expect(group(page, 'Conflicts')).toHaveCount(0);
    await expect(diff(page)).toContainText('Staged · the index against HEAD');
    await expect(diff(page)).toContainText('Staged for deletion.');
  });

  test('keeps a file’s staged and unstaged changes apart; j and k step across the groups', async () => {
    const { page } = s!;
    await file(page, 'Staged', 'src/both.ts').click();
    await expect(diff(page)).toContainText('export const both2 = 20;');
    await file(page, 'Unstaged', 'src/both.ts').click();
    await expect(diff(page)).toContainText('export const both5 = 50;');
    await expect(file(page, 'Unstaged', 'src/both.ts')).toHaveAttribute('aria-current', 'true');
    await expect(file(page, 'Staged', 'src/both.ts')).not.toHaveAttribute('aria-current', 'true');

    await page.keyboard.press('j');
    await expect.poll(() => `${param(page, 'area')}:${param(page, 'file')}`).toBe('unstaged:src/util.ts');
    await page.keyboard.press('j');
    await expect.poll(() => `${param(page, 'area')}:${param(page, 'file')}`).toBe('untracked:TODO.md');
    await expect(diff(page)).toContainText('- Ship the Changes view');
    await page.keyboard.press('k');
    await expect.poll(() => `${param(page, 'area')}:${param(page, 'file')}`).toBe('unstaged:src/util.ts');
  });

  test('a staged rename says where it came from, and its History opens the old path', async () => {
    const { page, base } = s!;
    await file(page, 'Staged', 'src/renamed.ts').click();
    await expect(diff(page)).toContainText('src/old-name.ts → src/renamed.ts');
    await expect(diff(page)).toContainText('88% similar');
    await expect(diff(page)).toContainText('export const moved10 = 100;');
    // New files have no history yet.
    await expect(list(page).locator('[data-history-for="src/new.ts"]')).toHaveCount(0);
    await expect(list(page).locator('[data-history-for="TODO.md"]')).toHaveCount(0);
    await diff(page).getByRole('button', { name: 'History' }).click();
    await expect(page).toHaveURL(`${base}/files?path=src%2Fold-name.ts`);
    await page.goBack();
    await expect(file(page, 'Staged', 'src/renamed.ts')).toHaveAttribute('aria-current', 'true');
  });

  test('shows mode changes, binary files, symlinks and empty files as git would', async () => {
    const { page, base } = s!;
    const show = async (area: string, path: string, text: string) => {
      await page.goto(`${base}/changes?area=${area}&file=${encodeURIComponent(path)}`);
      await expect(diff(page)).toContainText(text);
    };
    await show('unstaged', 'scripts/run.sh', 'Only the file mode changed: 100644 → 100755 (executable).');
    await show('unstaged', 'assets/logo.png', 'Binary file — not shown.');
    await show('untracked', 'data.bin', 'Binary file — not shown.');
    await show('untracked', 'readme-link', 'symbolic link');
    await expect(diff(page)).toContainText('README.md');
    await show('untracked', 'empty.txt', 'Empty file added.');
    await show('untracked', 'drafts/spaced ü.md', '# Spaced ü');
    // A file that isn't changed (any more): the first one listed instead.
    await page.goto(`${base}/changes?area=unstaged&file=README.md`);
    await expect(page).toHaveURL(`${base}/changes?area=staged&file=docs%2Fdrop.md`);
  });

  test('counts the changed files next to Changes in the nav, each once', async () => {
    const { page } = s!;
    await expect(navCount(page)).toHaveAttribute('data-change-count', '15'); // src/both.ts is staged and unstaged: one file
    await expect(navCount(page)).toHaveText(', 15 changed files'); // what a screen reader hears; "15" is what shows
    await expect(navCount(page)).toHaveAttribute('title', '15 changed files: 5 staged, 5 unstaged, 6 untracked');
  });

  test('lists the stashes under the changes; one opens its files, and j / k step through them', async () => {
    const { page, base } = s!;
    const { shas } = fixtures.repos.changes;
    await page.goto(`${base}/changes`);
    await expect(group(page, 'Stashes').getByRole('heading')).toHaveText(/^Stashes\s*2$/);
    await expect(stash(page, 0)).toContainText('stash@{0}WIP on main: Tune the util constants');
    await expect(stash(page, 1)).toContainText('stash@{1}On feature/cache: Try a cache');
    await expect(stash(page, 0).getByRole('button', { name: /stash@\{0\}/ })).toHaveAttribute('aria-expanded', 'false');

    // What git stash show lists, then the untracked files it saved.
    await stash(page, 0).getByRole('button', { name: /stash@\{0\}/ }).click();
    await expect(page).toHaveURL(`${base}/changes?area=stash&file=README.md&stash=${shas['stash-wip']}`);
    await expect(stash(page, 0).getByRole('button', { name: /stash@\{0\}/ })).toHaveAttribute('aria-expanded', 'true');
    await expect(diff(page)).toContainText(`stash@{0} · compared with ${shas.head!.slice(0, 7)}, the commit it was made on`);
    await expect(diff(page)).toContainText('A working tree with something in every group, and two stashes.');
    await page.keyboard.press('j');
    await expect.poll(() => `${param(page, 'area')}:${param(page, 'file')}`).toBe('stash:src/app.ts');
    await expect(diff(page)).toContainText('export const app7 = 70;');
    await page.keyboard.press('j');
    await expect.poll(() => `${param(page, 'area')}:${param(page, 'file')}`).toBe('stash-untracked:notes/scratch.md');
    await expect(diff(page)).toContainText('an untracked file it saved');
    await expect(diff(page)).toContainText('Saved with git stash -u.');
    await page.keyboard.press('j'); // the last file
    await expect.poll(() => param(page, 'file')).toBe('notes/scratch.md');
    // Back up into the working tree's files: the stash stays open.
    for (let i = 0; i < 3; i++) await page.keyboard.press('k');
    await expect.poll(() => `${param(page, 'area')}:${param(page, 'file')}`).toBe('untracked:readme-link');
    expect(param(page, 'stash')).toBe(shas['stash-wip']);

    // Another stash: one open at a time. Made on another commit, on a branch that's gone.
    await stash(page, 1).getByRole('button', { name: /stash@\{1\}/ }).click();
    await expect(page).toHaveURL(`${base}/changes?area=stash&file=src%2Fcache.ts&stash=${shas['stash-cache']}`);
    await expect(stash(page, 0).locator('button[data-path]')).toHaveCount(0);
    await stash(page, 1).locator('button[data-path="src/util.ts"]').click();
    await expect(diff(page)).toContainText(`compared with ${shas.root!.slice(0, 7)}, the commit it was made on`);
    await expect(diff(page)).toContainText('export const cacheSize = 64;');
    await diff(page).getByRole('button', { name: 'History' }).click();
    await expect(page).toHaveURL(`${base}/files?path=src%2Futil.ts&at=${shas.root}`);
    await page.goBack();

    // Closing it goes back to the working tree's files; a stash that's gone closes too.
    await stash(page, 1).getByRole('button', { name: /stash@\{1\}/ }).click();
    await expect(page).toHaveURL(`${base}/changes?area=staged&file=docs%2Fdrop.md`);
    await page.goto(`${base}/changes?area=stash&file=src%2Fcache.ts&stash=${'0'.repeat(40)}`);
    await expect(page).toHaveURL(`${base}/changes?area=staged&file=docs%2Fdrop.md`);
  });

  test('History shows the uncommitted changes in a row right above HEAD’s commit', async () => {
    const { page, base } = s!;
    const { shas } = fixtures.repos.changes;
    await page.goto(`${base}/history`);
    await expect(workRow(page)).toHaveText(/Uncommitted changes\s*· 15 files/);
    await expect(workRow(page)).toHaveAttribute('aria-posinset', '1');
    await expect(page.locator(`[role=option][data-sha="${shas.head}"]`)).toHaveAttribute('aria-posinset', '2');
    await expect(page.locator(`[role=option][data-sha="${shas.head}"]`)).toHaveAttribute('aria-selected', 'true');

    await workRow(page).click();
    await expect(page).toHaveURL(`${base}/history?uncommitted=1`);
    await expect(workRow(page)).toHaveAttribute('aria-selected', 'true');
    await expect(workDetails(page)).toContainText('15 files: 5 staged, 5 unstaged, 6 untracked');
    await expect(workDetails(page)).toContainText('1 commit ahead of origin/main');
    await expect(workDetails(page).getByRole('region', { name: 'Unstaged', exact: true }).locator('button[data-path]')).toHaveCount(5);

    // Enter: the first file's diff; j / k through the files across the groups; Esc back.
    await page.locator('[data-commit-list]').focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${base}/history?uncommitted=1&file=docs%2Fdrop.md&area=staged`);
    await expect(diff(page)).toContainText('Uncommitted · Staged');
    await expect(diff(page)).toContainText('Staged for deletion.');
    await page.keyboard.press('j');
    await expect.poll(() => `${param(page, 'area')}:${param(page, 'file')}`).toBe('staged:src/app.ts');
    await diff(page).getByRole('navigation', { name: 'Changed files' }).getByRole('region', { name: 'Unstaged', exact: true }).locator('button[data-path="src/both.ts"]').click();
    await expect(diff(page)).toContainText('export const both5 = 50;');
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(`${base}/history?uncommitted=1`);

    // A place in the list like a commit: [ goes to HEAD's commit, ] back; ↓ and ↑ too.
    await page.locator('[data-commit-list]').focus();
    await page.keyboard.press('[');
    await expect(page).toHaveURL(`${base}/history?sel=${shas.head}`);
    await page.keyboard.press(']');
    await expect(page).toHaveURL(`${base}/history?uncommitted=1`);
    await page.keyboard.press('ArrowDown');
    await expect(page).toHaveURL(`${base}/history?sel=${shas.head}`);
    await page.keyboard.press('ArrowUp');
    await expect(page).toHaveURL(`${base}/history?uncommitted=1`);

    // Gone with HEAD's commit, when a search set to Hide leaves it out.
    await page.goto(`${base}/history?uncommitted=1&q=Start&matches=hide`);
    await expect(page).toHaveURL(`${base}/history?q=Start&matches=hide`);
    await expect(page.locator('[role=option][data-sha]')).toHaveCount(1);
    await expect(workRow(page)).toHaveCount(0);

    await page.goto(`${base}/history?uncommitted=1`);
    await workDetails(page).getByRole('link', { name: 'Changes view' }).click();
    await expect(page).toHaveURL(`${base}/changes?area=staged&file=docs%2Fdrop.md`);
  });

  test('the palette opens the view', async () => {
    const { page, base } = s!;
    await page.goto(`${base}/history`);
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await expect(async () => {
      if (!(await palette.isVisible())) await page.keyboard.press('ControlOrMeta+k');
      await expect(palette.getByRole('combobox')).toBeFocused({ timeout: 1_000 });
    }).toPass();
    await palette.getByRole('combobox').fill('Changes view');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`^${base}/changes`));
  });
});

test('a merge stopped at conflicts: what it merges, each conflict’s kind, the combined diff', async ({ browser }) => {
  const s = await open(browser, fixtures.repos.merging.dir);
  try {
    const { page, base } = s;
    await page.goto(`${base}/changes`);
    await expect(page).toHaveURL(`${base}/changes?area=conflicts&file=docs%2Flegacy.md`);
    await expect(list(page)).toContainText('Merge in progress');
    await expect(list(page)).toContainText("Merge branch 'feature/SHOP-40-config'");
    const kinds = await group(page, 'Conflicts')
      .locator('button[data-path]')
      .evaluateAll((buttons) => buttons.map((b) => `${b.getAttribute('data-path')}: ${b.lastElementChild?.textContent}`));
    expect(kinds).toEqual(['docs/legacy.md: deleted by us', 'docs/old.md: deleted by them', 'src/added.ts: both added', 'src/config.ts: both modified']);
    expect(await paths(page, 'Staged')).toEqual(['src/feature.ts']);
    await expect(diff(page)).toContainText('Deleted by us and changed by them: git has no combined diff for this conflict.');

    await file(page, 'Conflicts', 'src/config.ts').click();
    await expect(diff(page)).toContainText('<<<<<<< HEAD');
    await expect(diff(page)).toContainText('>>>>>>> feature/SHOP-40-config');
    await expect(diff(page).getByRole('group', { name: 'Diff layout' }).getByRole('button', { name: 'Split' })).toBeDisabled();

    // The commit being merged, in History; above HEAD's commit, the merge's files.
    await list(page).getByRole('link', { name: fixtures.repos.merging.shas['feature-tip']!.slice(0, 7) }).click();
    await expect(page).toHaveURL(`${base}/history?sel=${fixtures.repos.merging.shas['feature-tip']}`);
    await expect(workRow(page)).toHaveText(/Uncommitted changes\s*· 5 files\s*· 4 conflicts\s*· Merge in progress/);
    await workRow(page).click();
    await expect(workDetails(page)).toContainText('5 files: 4 conflicts, 1 staged');
    await expect(workDetails(page)).toContainText("Merge branch 'feature/SHOP-40-config'");
  } finally {
    await close(s);
  }
});

test('reads the working tree again when the window regains focus, and on Refresh', async ({ browser }) => {
  const dir = join(scratch, 'changes');
  cpSync(fixtures.repos.changes.dir, dir, { recursive: true, verbatimSymlinks: true });
  const s = await open(browser, dir);
  try {
    const { page, base } = s;
    await page.goto(`${base}/changes?area=unstaged&file=src%2Futil.ts`);
    await expect(diff(page)).toContainText('export const util10 = 10;');

    appendFileSync(join(dir, 'src', 'util.ts'), 'export const later = 1;\n');
    await refocusUntil(page, () => expect(diff(page)).toContainText('export const later = 1;', { timeout: 500 }));
    await expect(file(page, 'Unstaged', 'src/util.ts')).toContainText('+2');

    writeFileSync(join(dir, 'later.txt'), 'one\ntwo\n');
    await refocusUntil(page, () => expect(file(page, 'Untracked', 'later.txt')).toBeVisible({ timeout: 500 }));
    await expect(group(page, 'Untracked').getByRole('heading')).toHaveText(/^Untracked\s*7$/);

    // Back to what the index has: the file is no longer listed, and another one opens.
    writeFileSync(join(dir, 'src', 'util.ts'), fixtureGit(fixtures, dir, ['--no-optional-locks', 'show', ':src/util.ts']) + '\n');
    await refocusUntil(page, () => expect(file(page, 'Unstaged', 'src/util.ts')).toHaveCount(0, { timeout: 500 }));
    await expect(page).toHaveURL(`${base}/changes?area=staged&file=docs%2Fdrop.md`);

    writeFileSync(join(dir, 'after-refresh.txt'), 'new\n');
    await page.getByRole('banner').getByRole('button', { name: /^(Refresh|Up to date)$/ }).click();
    await expect(file(page, 'Untracked', 'after-refresh.txt')).toBeVisible();
  } finally {
    await close(s);
  }
});

test('History’s row and the nav count follow the working tree from any view', async ({ browser }) => {
  const dir = join(scratch, 'changes-history');
  cpSync(fixtures.repos.changes.dir, dir, { recursive: true, verbatimSymlinks: true });
  const s = await open(browser, dir);
  try {
    const { page, base } = s;
    await page.goto(`${base}/history?uncommitted=1`);
    await expect(workRow(page)).toContainText('15 files');
    await expect(navCount(page)).toHaveAttribute('data-change-count', '15');

    writeFileSync(join(dir, 'from-history.txt'), 'new\n');
    await refocusUntil(page, () => expect(navCount(page)).toHaveAttribute('data-change-count', '16', { timeout: 500 }));
    await expect(workRow(page)).toContainText('16 files');
    await expect(workDetails(page).getByRole('region', { name: 'Untracked', exact: true })).toContainText('from-history.txt');

    // Stashed away, every change at once: nothing is uncommitted, and HEAD's commit is selected.
    fixtureGit(fixtures, dir, ['stash', 'push', '--include-untracked', '--quiet', '--message', 'Everything']);
    await refocusUntil(page, () => expect(workRow(page)).toHaveCount(0, { timeout: 500 }));
    await expect(navCount(page)).toHaveCount(0);
    await expect(page).toHaveURL(`${base}/history`);
    await expect(page.locator(`[role=option][data-sha="${fixtures.repos.changes.shas.head}"]`)).toHaveAttribute('aria-selected', 'true');

    await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Changes' }).click();
    await expect(group(page, 'Stashes').getByRole('heading')).toHaveText(/^Stashes\s*3$/);
    await expect(stash(page, 0)).toContainText('stash@{0}On main: Everything');
    await expect(list(page)).toContainText('Nothing to commit.');
    await expect(page.getByRole('heading', { name: 'No uncommitted changes' })).toBeVisible();
  } finally {
    await close(s);
  }
});

test('a bare repository has no working tree', async ({ browser }) => {
  const s = await open(browser, fixtures.repos.branchesOrigin.dir);
  try {
    await expect(s.page.locator('[role=option][data-sha]').first()).toBeVisible();
    await expect(workRow(s.page)).toHaveCount(0);
    await s.page.goto(`${s.base}/changes`);
    await expect(s.page.getByRole('heading', { name: 'No working tree' })).toBeVisible();
    await expect(navCount(s.page)).toHaveCount(0);
  } finally {
    await close(s);
  }
});
