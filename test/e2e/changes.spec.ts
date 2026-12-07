import { appendFileSync, cpSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

import { fixtureGit } from '../fixtures/build.ts';
import { fixtures, startGittree, type Gittree } from './gittree.ts';

/**
 * PLAN §11 E2E for the Changes view: uncommitted changes grouped as git status groups them
 * (conflicts, staged, unstaged, untracked) with one file's diff at a time, j / k across the groups,
 * a merge stopped at conflicts, reading the working tree again when the window regains focus and on
 * Refresh, and a bare repository. Edits happen in a copy, never in the shared fixtures.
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

    // The commit being merged, in History.
    await list(page).getByRole('link', { name: fixtures.repos.merging.shas['feature-tip']!.slice(0, 7) }).click();
    await expect(page).toHaveURL(`${base}/history?sel=${fixtures.repos.merging.shas['feature-tip']}`);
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

test('a bare repository has no working tree', async ({ browser }) => {
  const s = await open(browser, fixtures.repos.branchesOrigin.dir);
  try {
    await s.page.goto(`${s.base}/changes`);
    await expect(s.page.getByRole('heading', { name: 'No working tree' })).toBeVisible();
  } finally {
    await close(s);
  }
});
