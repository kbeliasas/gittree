import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import { repoIdFor } from '../../src/server/repos/repo.ts';
import { FIXTURE_JIRA, type FixtureName } from '../fixtures/build.ts';
import { fixtures, startGittree } from './gittree.ts';

/**
 * PLAN §11 E2E for M8: text has the contrast WCAG AA asks for (axe's color-contrast rule: 4.5:1,
 * 3:1 for large text) in the light theme and in the dark one, which gittree takes from the system.
 * Each theme's run goes through the views in the states that add colour (a selection, branch
 * statuses, syntax colours in a diff, blame's age tint, matches, the bar that says gittree stopped)
 * and reports every finding at the end.
 */
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'gittree-e2e-contrast-')));
const configHome = join(scratch, 'config');

test.beforeAll(() => {
  mkdirSync(join(configHome, 'gittree'), { recursive: true });
  // The fixtures as a scan root: every fixture repository opens by its id.
  writeFileSync(join(configHome, 'gittree', 'config.json'), JSON.stringify({ jira: FIXTURE_JIRA, scanRoots: [fixtures.root] }));
});
test.afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const repo = (name: FixtureName) => `/r/${repoIdFor(fixtures.repos[name].dir)}`;

/** axe's color-contrast findings on the page as it is now, one line each. */
async function contrastFindings(page: Page, where: string): Promise<string[]> {
  await page.mouse.move(0, 0); // no hover colours
  const { violations } = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
  return violations.flatMap((violation) =>
    violation.nodes.map((node) => {
      const data = (node.any[0]?.data ?? {}) as { fgColor?: string; bgColor?: string; contrastRatio?: number; expectedContrastRatio?: string };
      const html = node.html.replace(/\s+/g, ' ').slice(0, 160);
      return `${where}: ${data.fgColor} on ${data.bgColor} is ${data.contrastRatio}:1, needs ${data.expectedContrastRatio} · ${node.target.join(' ')} · ${html}`;
    }),
  );
}

for (const scheme of ['light', 'dark'] as const) {
  test(`${scheme} theme: text has enough contrast in every view`, async ({ browser }) => {
    test.setTimeout(120_000);
    const gittree = await startGittree(fixtures.repos.merges.dir, { configHome });
    const context = await browser.newContext({ colorScheme: scheme, viewport: { width: 1440, height: 900 }, timezoneId: 'UTC', locale: 'en-US' });
    const findings: string[] = [];
    try {
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date(fixtures.now * 1000)); // branches' ages, stats' last 12 months
      const check = async (where: string) => findings.push(...(await contrastFindings(page, `${scheme} · ${where}`)));
      const at = (path: string) => page.goto(`${gittree.origin}${path}`);

      // The server's own page, for a browser that isn't signed in.
      await at('/');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await check('the page for a browser that isn’t signed in');

      await page.goto(gittree.authUrl);
      await expect(page).toHaveURL(/\/history$/);

      await at('/');
      await expect(page.locator('[data-repo-row]').first()).toBeVisible();
      await check('the repository list');

      const details = page.getByRole('complementary', { name: 'Selected commit' });
      await at(`${repo('merges')}/history?sel=${fixtures.repos.merges.shas['merge-login']}`);
      await expect(details.locator('[data-merged-summary]')).toBeVisible();
      await check('History: a merge and its details');

      await at(`${repo('stats')}/history?sel=${fixtures.repos.stats.shas.head}`);
      await details.locator('button[data-path="src/api/client.ts"]').click();
      await expect(page.getByRole('region', { name: 'Diff' }).locator('[data-highlighted="typescript"]')).toBeVisible();
      await check('History: a diff with syntax colours');

      const palette = page.getByRole('dialog', { name: 'Command palette' });
      await expect(async () => {
        if (!(await palette.isVisible())) await page.keyboard.press('ControlOrMeta+k');
        await expect(palette.getByRole('combobox')).toBeFocused({ timeout: 1_000 });
      }).toPass();
      await palette.getByRole('combobox').fill('login');
      await expect(palette.getByRole('option').first()).toBeVisible();
      await check('the command palette');
      await page.keyboard.press('Escape');

      await at(`${repo('branches')}/branches?sel=feature%2FSHOP-3-search`);
      await expect(page.getByRole('complementary', { name: 'Branch details' })).toBeVisible();
      await expect(page.locator('tr[data-branch]').first()).toBeVisible();
      await expect(page.locator('[data-checking]')).toHaveCount(0);
      await check('Branches: statuses and a branch’s details');

      await at(`${repo('changes')}/changes?area=staged&file=src%2Fapp.ts`);
      await expect(page.getByRole('region', { name: 'Diff' }).locator('[data-highlighted="typescript"]')).toBeVisible();
      await check('Changes: every group, a diff with syntax colours');

      await at(`${repo('changes')}/changes?area=stash&file=src%2Fapp.ts&stash=${fixtures.repos.changes.shas['stash-wip']}`);
      await expect(page.getByRole('region', { name: 'Diff' }).locator('[data-highlighted="typescript"]')).toBeVisible();
      await check('Changes: an open stash');

      await at(`${repo('merging')}/changes?area=conflicts&file=src%2Fconfig.ts`);
      await expect(page.getByRole('region', { name: 'Diff' })).toContainText('<<<<<<< HEAD');
      await check('Changes: a merge stopped at conflicts');

      await at(`${repo('merging')}/history?uncommitted=1`);
      await expect(page.getByRole('complementary', { name: 'Uncommitted changes' })).toContainText('Merge in progress');
      await check('History: the uncommitted changes of a merge stopped at conflicts');

      await at(`${repo('files')}/files`);
      await page.getByRole('searchbox', { name: 'Filter files' }).fill('help');
      await expect(page.getByRole('tree', { name: 'Files' }).locator('mark').first()).toBeVisible();
      await check('Files: the tree, filtered');

      const finder = page.getByRole('dialog', { name: 'File finder' });
      await expect(async () => {
        if (!(await finder.isVisible())) await page.keyboard.press('ControlOrMeta+p');
        await expect(finder.getByRole('combobox')).toBeFocused({ timeout: 1_000 });
      }).toPass();
      await finder.getByRole('combobox').fill('help');
      await expect(finder.getByRole('option').first()).toBeVisible();
      await check('the file finder');
      await page.keyboard.press('Escape');

      // Lines 3–5 picked: marked over blame's lines.
      await at(`${repo('blame')}/files?path=src%2Fcart.ts&lines=3-5`);
      const change = page.getByRole('region', { name: 'Change' });
      await expect(change.locator('[data-blame-lines] [data-line="14"]')).toBeVisible();
      await expect(change.locator('[data-age-legend]')).toBeVisible();
      await expect(change.locator('[data-blame-lines] [data-marked]')).toHaveCount(3);
      await check('Files: a file’s history and blame, lines picked');

      for (const [search, what] of [
        ['', 'Stats'],
        ['?files=tree', 'Stats: hotspots as a folder tree'],
      ] as const) {
        await at(`${repo('stats')}/stats${search}`);
        await expect(page.locator('[data-stats-card="hotspots"]')).toBeVisible();
        await expect(page.locator('[data-stats-body]')).not.toHaveClass(/opacity-60/);
        await check(what);
      }

      await at('/settings');
      await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
      await check('Settings');
      await at(`${repo('merges')}/settings`);
      await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
      await check('a repository’s Settings');

      await at('/no-such-page');
      await expect(page.getByText('Page not found')).toBeVisible();
      await check('a page that isn’t there');

      // gittree stops: the bar says so over the page.
      await at(`${repo('merges')}/history`);
      await expect(page.locator('[role=option]').first()).toBeVisible();
      await gittree.stop();
      await expect(async () => {
        await page.evaluate('window.dispatchEvent(new Event("focus"))'); // a string: the specs' tsconfig has no DOM types
        await expect(page.locator('[data-connection-bar]')).toBeVisible({ timeout: 500 });
      }).toPass({ intervals: [1_100] });
      await check('the bar that says gittree stopped');
    } finally {
      await context.close();
      await gittree.stop();
    }
    expect(findings).toEqual([]);
  });
}
