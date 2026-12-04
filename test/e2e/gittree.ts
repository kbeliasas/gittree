import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';

import { FIXTURE_CONFIG_HOME, type Fixtures } from '../fixtures/build.ts';

export const fixtures = JSON.parse(process.env.GITTREE_E2E_FIXTURES ?? 'null') as Fixtures;

export interface Gittree {
  process: ChildProcess;
  authUrl: string;
  origin: string;
  /** Everything gittree printed so far (with --verbose: one line per request). */
  output(): string;
  stop(): Promise<void>;
}

export interface StartOptions {
  /** XDG_CONFIG_HOME: where gittree keeps config.json and recents.json. Default: the fixtures' (Jira keys and base URL). */
  configHome?: string;
  /** The folder gittree is started in (what it opens when no path is given). */
  cwd?: string;
  /** More options for the CLI, such as `--port`. */
  args?: string[];
  /** More environment, such as a PATH with another git. */
  env?: NodeJS.ProcessEnv;
}

/**
 * Starts the built CLI the way a user would, and reads the sign-in link it prints. Its settings
 * come from the fixtures (or `configHome`), never from the user's own config folder. `--new`: each
 * spec gets a server of its own instead of handing its path to another spec's.
 */
export async function startGittree(repoDir: string | null, options: StartOptions = {}): Promise<Gittree> {
  // GITTREE_E2E_CLI: a build elsewhere, so a run doesn't replace dist/ under a gittree that's still running.
  const cli = process.env.GITTREE_E2E_CLI ?? join(process.cwd(), 'dist', 'server', 'cli.js');
  const args = [cli, ...(repoDir === null ? [] : [repoDir]), '--new', '--no-open', '--verbose', ...(options.args ?? [])];
  const child = spawn(process.execPath, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    cwd: options.cwd,
    env: {
      ...process.env,
      XDG_CONFIG_HOME: options.configHome ?? join(fixtures.root, FIXTURE_CONFIG_HOME),
      // Stats' counts go to the run's fixture folder, never to the user's ~/.cache.
      XDG_CACHE_HOME: join(fixtures.root, '.home', '.cache'),
      ...options.env,
    },
  });
  let output = '';
  const collect = (chunk: Buffer) => {
    output += chunk.toString();
  };
  child.stdout?.on('data', collect);
  child.stderr?.on('data', collect);
  const authUrl = await new Promise<string>((resolve, reject) => {
    const timer = setInterval(() => {
      const match = /http:\/\/127\.0\.0\.1:\d+\/auth\?token=[\w-]+/.exec(output);
      if (match) {
        clearInterval(timer);
        resolve(match[0]);
      }
    }, 50);
    setTimeout(() => {
      clearInterval(timer);
      reject(new Error(`gittree printed no sign-in link:\n${output}`));
    }, 15_000);
    child.once('exit', (code) => {
      clearInterval(timer);
      reject(new Error(`gittree exited with code ${code}:\n${output}`));
    });
  });
  return {
    process: child,
    authUrl,
    origin: new URL(authUrl).origin,
    output: () => output,
    stop: async () => {
      if (child.exitCode !== null) return;
      child.kill('SIGTERM');
      await once(child, 'exit');
    },
  };
}
