import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

import { fixtureGit } from '../fixtures/build.ts';
import { fixtures, startGittree, type Gittree, type StartOptions } from './gittree.ts';

/**
 * PLAN §11 E2E for M8: unusual repositories in every view (empty, shallow, SHA-256), and what keeps
 * gittree from answering: gittree stopped or restarted, a repository moved away while it's open, git
 * that stopped working.
 */
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'gittree-e2e-states-')));
test.afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Session {
  gittree: Gittree;
  context: BrowserContext;
  page: Page;
  /** The repository's page, without the view. */
  base: string;
}

async function open(browser: Browser, dir: string, options: StartOptions = {}): Promise<Session> {
  const gittree = await startGittree(dir, options);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'UTC', locale: 'en-US' });
  const page = await context.newPage();
  // Stats count the last 12 months back from the fixtures' "now".
  await page.clock.setFixedTime(new Date(fixtures.now * 1000));
  await page.goto(gittree.authUrl);
  await expect(page).toHaveURL(/\/r\/[0-9a-f]{12}\/history$/);
  return { gittree, context, page, base: page.url().replace(/\/history$/, '') };
}

async function close(session: Session | undefined): Promise<void> {
  await session?.context.close();
  await session?.gittree.stop();
}

const view = (page: Page, name: string) => page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name });
const details = (page: Page) => page.getByRole('complementary', { name: 'Selected commit' });
const rows = (page: Page) => page.locator('[role=option]');

/** The window regains focus until `check` passes: that's when gittree asks the server again. */
async function refocusUntil(page: Page, check: () => Promise<void>): Promise<void> {
  await expect(async () => {
    await page.evaluate('window.dispatchEvent(new Event("focus"))'); // a string: the specs' tsconfig has no DOM types
    await check();
  }).toPass({ intervals: [1_100] }); // one check a second
}

test.describe('unusual repositories', () => {
  test('an empty repository says so in every view', async ({ browser }) => {
    const s = await open(browser, fixtures.repos.empty.dir);
    try {
      const { page } = s;
      await expect(page.getByRole('heading', { name: 'No commits yet' })).toBeVisible();
      await view(page, 'Changes').click();
      await expect(page.getByRole('heading', { name: 'No uncommitted changes' })).toBeVisible();
      await expect(page.getByText('No commits yet, nothing staged and no new files.')).toBeVisible();
      await view(page, 'Branches').click();
      await expect(page.getByRole('heading', { name: 'No branches' })).toBeVisible();
      await expect(page.getByText('This repository has no commits yet.')).toBeVisible();
      await view(page, 'Files').click();
      await expect(page.getByRole('heading', { name: 'No commits yet' })).toBeVisible();
      await view(page, 'Stats').click();
      await expect(page.getByRole('heading', { name: 'No commits to count' })).toBeVisible();
    } finally {
      await close(s);
    }
  });

  test('a shallow clone says where its history stops', async ({ browser }) => {
    const { dir } = fixtures.repos.shallow;
    const boundary = readFileSync(join(dir, '.git', 'shallow'), 'utf8').trim().split('\n')[0]!;
    const s = await open(browser, dir);
    try {
      const { page } = s;
      await expect(page.getByRole('banner').getByText('shallow clone')).toBeVisible();
      await page.goto(`${s.base}/history?sel=${boundary}`);
      await expect(details(page)).toContainText('history before this is not in this shallow clone');
      await expect(details(page)).toContainText('This commit’s parents aren’t in this shallow clone, so its changes can’t be shown.');
      await view(page, 'Stats').click();
      await expect(page.getByText(/^This is a shallow clone/)).toBeVisible();
    } finally {
      await close(s);
    }
  });

  test('a SHA-256 repository works in every view', async ({ browser }) => {
    const { dir, shas } = fixtures.repos.sha256;
    const s = await open(browser, dir);
    try {
      const { page } = s;
      await expect(page.locator(`[role=option][data-sha="${shas.head}"]`)).toHaveAttribute('aria-selected', 'true');
      await expect(details(page)).toContainText('Polish API errors');
      await details(page).locator('button[data-path="src/api/client.ts"]').click();
      await expect(page.getByRole('region', { name: 'Diff' })).toContainText('export const client18 = 18;');

      await view(page, 'Changes').click();
      await expect(page.getByRole('navigation', { name: 'Changed files' })).toContainText(shas.head!.slice(0, 7));
      await expect(page.getByRole('heading', { name: 'No uncommitted changes' })).toBeVisible();

      await view(page, 'Branches').click();
      await expect(page.locator('tr[data-branch]')).toHaveCount(5); // the stats fixture's four, and its own
      await expect(page.locator('tr[data-branch]').filter({ hasText: 'chore/blame-ignore-revs' })).toBeVisible();

      await page.goto(`${s.base}/files?path=src%2Fapp.ts`);
      await expect(page.locator('[data-blame-lines] [data-line="15"]')).toBeVisible();

      await page.goto(`${s.base}/stats`);
      await expect(page.locator('[data-tile="Commits"]')).toHaveText('17');
      await expect(page.locator('[data-tile="Lines changed"]')).toHaveText('+129 −31');
    } finally {
      await close(s);
    }
  });
});

test.describe('when gittree can’t answer', () => {
  const bar = (page: Page) => page.locator('[data-connection-bar]');

  test('a stopped gittree: every page says so, and what wasn’t loaded says why', async ({ browser }) => {
    const s = await open(browser, fixtures.repos.linear.dir);
    try {
      const { page } = s;
      await expect(rows(page).first()).toBeVisible();
      await s.gittree.stop();
      await refocusUntil(page, () => expect(bar(page)).toBeVisible({ timeout: 500 }));
      await expect(bar(page)).toHaveText(/^gittree isn’t answering: it was stopped or restarted\. Run gittree in a terminal for a fresh link\./);
      await rows(page).filter({ hasText: 'Initial commit' }).click();
      await expect(details(page)).toContainText('gittree isn’t answering', { timeout: 10_000 }); // after one retry
      await bar(page).getByRole('button', { name: 'Try again' }).click();
      await expect(bar(page)).toBeVisible();
    } finally {
      await close(s);
    }
  });

  test('a gittree restarted on the same port: the tab needs a fresh link', async ({ browser }) => {
    const port = await freePort();
    const s = await open(browser, fixtures.repos.linear.dir, { args: ['--port', String(port)] });
    let second: Gittree | undefined;
    try {
      const { page } = s;
      await expect(rows(page).first()).toBeVisible();
      await s.gittree.stop();
      second = await startGittree(fixtures.repos.linear.dir, { args: ['--port', String(port)] });
      await refocusUntil(page, () => expect(bar(page)).toContainText('gittree was restarted', { timeout: 500 }));
      await expect(bar(page)).toHaveText('gittree was restarted: this tab isn’t signed in to it any more. Run gittree again for a fresh link.');
    } finally {
      await close(s);
      await second?.stop();
    }
  });

  test('a repository moved away while it’s open: its own screen, Try again once it’s back, Remove from Recent', async ({ browser }) => {
    const dir = join(scratch, 'code', 'shop');
    fixtureGit(fixtures, scratch, ['clone', '-q', fixtures.repos.linear.dir, dir]);
    const s = await open(browser, dir, { configHome: join(scratch, 'config') });
    try {
      const { page } = s;
      const screen = page.getByRole('heading', { name: 'This repository isn’t there any more' });
      await expect(rows(page).first()).toBeVisible();

      renameSync(dir, `${dir}-moved`);
      await refocusUntil(page, () => expect(screen).toBeVisible({ timeout: 500 }));
      await expect(page.getByText(dir, { exact: true })).toBeVisible();
      renameSync(`${dir}-moved`, dir);
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect(rows(page).first()).toBeVisible();

      // A page (re)loaded while it's away.
      renameSync(dir, `${dir}-moved`);
      await page.reload();
      await expect(screen).toBeVisible();
      renameSync(`${dir}-moved`, dir);
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect(rows(page).first()).toBeVisible();

      // Gone for good.
      rmSync(dir, { recursive: true, force: true });
      await refocusUntil(page, () => expect(screen).toBeVisible({ timeout: 500 }));
      await page.getByRole('button', { name: 'Remove from Recent' }).click();
      await expect(page).toHaveURL(`${s.gittree.origin}/`);
      await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
      await expect(page.locator('[data-repo-row]')).toHaveCount(0);
    } finally {
      await close(s);
    }
  });

  test('git that stops working: its own screen, and Try again once it works', async ({ browser }) => {
    // A git that answers --exec-path with its own folder, so gittree runs it rather than the git it finds there.
    const bin = join(scratch, 'bin');
    mkdirSync(bin);
    const realGit = join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), 'git');
    writeFileSync(
      join(bin, 'git'),
      [
        '#!/bin/sh',
        'here=$(dirname "$0")',
        'if [ "$1" = "--exec-path" ]; then echo "$here"; exit 0; fi',
        'if [ -e "$here/broken" ]; then',
        '  echo "xcrun: error: invalid active developer path (/Library/Developer/CommandLineTools), missing xcrun at: /Library/Developer/CommandLineTools/usr/bin/xcrun" >&2',
        '  exit 1',
        'fi',
        `exec "${realGit}" "$@"`,
        '',
      ].join('\n'),
    );
    chmodSync(join(bin, 'git'), 0o755);
    const s = await open(browser, fixtures.repos.linear.dir, { env: { PATH: `${bin}:${process.env.PATH ?? ''}` } });
    try {
      const { page } = s;
      const screen = page.getByRole('heading', { name: 'gittree can’t run git' });
      await expect(rows(page).first()).toBeVisible();
      writeFileSync(join(bin, 'broken'), '');
      await refocusUntil(page, () => expect(screen).toBeVisible({ timeout: 500 }));
      await expect(page.getByText('git isn’t installed: on macOS it comes with the Command Line Tools, which are missing. Install them with xcode-select --install, then start gittree again.')).toBeVisible();
      rmSync(join(bin, 'broken'));
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect(rows(page).first()).toBeVisible();
    } finally {
      await close(s);
    }
  });
});

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => (typeof address === 'object' && address ? resolve(address.port) : reject(new Error('no port'))));
    });
  });
}
