import type { LightMyRequestResponse } from 'fastify';
import { mkdtempSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

import { inject } from 'vitest';

import { createApp, type App } from '../../src/server/app.ts';
import { GitRunner } from '../../src/server/git/runner.ts';
import { Recents } from '../../src/server/repos/recents.ts';
import { RepoRegistry } from '../../src/server/repos/registry.ts';
import { resolveRepo, type Repo } from '../../src/server/repos/repo.ts';
import { Scanner } from '../../src/server/repos/scan.ts';
import type { ApiRateLimit } from '../../src/server/security/rate-limit.ts';
import type { StatsTuning } from '../../src/server/stats/stats.ts';
import { Session } from '../../src/server/security/session.ts';
import { readSettings } from '../../src/server/settings/settings.ts';

/** inject() never listens, so tests pick the port the Host check expects. */
export const TEST_PORT = 47_123;
export const HOST = `127.0.0.1:${TEST_PORT}`;

export interface TestApp {
  app: App;
  session: Session;
  repos: Repo[];
  git: GitRunner;
  registry: RepoRegistry;
  /** gittree's settings folder for this app (config.json, recents.json). */
  configDir: string;
}

export interface TestAppOptions {
  webRoot?: string | null;
  extraOrigins?: string[];
  /** Default: a new empty folder in the run's scratch folder (never the user's settings, never the fixtures). */
  configDir?: string;
  /** The home folder, for `~` in paths. Default: the real one. */
  home?: string;
  rateLimit?: ApiRateLimit;
  fetchTimeoutMs?: number;
  /** Turns on the CLI's hand-off route. */
  instanceSecret?: string;
  /** Where Stats keeps what each commit changed. Default: memory only (nothing written). */
  cacheDir?: string | null;
  statsTuning?: Partial<StatsTuning>;
}

/** A new empty settings folder in the test run's scratch folder. */
export function tempConfigDir(): string {
  return realpathSync(mkdtempSync(join(inject('scratch'), 'config-')));
}

/** The app with these repositories opened (not recorded as recent: recents.json starts empty). */
export async function makeTestApp(repoDirs: readonly string[], options: TestAppOptions = {}): Promise<TestApp> {
  const git = new GitRunner();
  const configDir = options.configDir ?? tempConfigDir();
  const scanner = new Scanner(async () => (await readSettings(configDir)).scanRoots, { home: options.home });
  const registry = new RepoRegistry(git, { recents: new Recents(configDir), scanner, home: options.home, warn: () => {} });
  const repos: Repo[] = [];
  for (const dir of repoDirs) repos.push(registry.add(await resolveRepo(git, dir)));
  const session = new Session();
  const app = await createApp({
    git,
    gitVersion: '2.99.0',
    registry,
    session,
    configDir,
    cacheDir: options.cacheDir ?? null,
    statsTuning: options.statsTuning,
    webRoot: options.webRoot ?? null,
    port: TEST_PORT,
    extraOrigins: options.extraOrigins,
    rateLimit: options.rateLimit,
    fetchTimeoutMs: options.fetchTimeoutMs,
    instanceSecret: options.instanceSecret,
  });
  return { app, session, repos, git, registry, configDir };
}

/** Signs in through /auth and returns the Cookie header value. */
export async function signIn({ app, session }: TestApp): Promise<string> {
  const response = await app.inject({ url: `/auth?token=${session.token}`, headers: { host: HOST } });
  const cookie = response.cookies[0];
  if (response.statusCode !== 302 || !cookie) throw new Error(`sign-in failed with ${response.statusCode}`);
  return `${cookie.name}=${cookie.value}`;
}

export function json<T = unknown>(response: LightMyRequestResponse): T {
  return response.json<T>();
}
