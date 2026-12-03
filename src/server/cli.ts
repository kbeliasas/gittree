#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { tildify } from './fs/paths.ts';
import { resolveGitBinary } from './git/binary.ts';
import { GitError } from './git/errors.ts';
import { GitRunner } from './git/runner.ts';
import { checkGitVersion } from './git/version.ts';
import {
  buildIdOf,
  handOff,
  isRunning,
  readInstance,
  removeInstance,
  SERVER_FILE,
  writeInstance,
  type InstanceRecord,
} from './instance/instance.ts';
import { openBrowser } from './open-browser.ts';
import { Recents } from './repos/recents.ts';
import { RepoRegistry } from './repos/registry.ts';
import { RepoError } from './repos/repo.ts';
import { Scanner } from './repos/scan.ts';
import { historyPath, homePath } from './routes/cli.ts';
import { randomSecret, Session } from './security/session.ts';
import { defaultConfigDir, readSettings } from './settings/settings.ts';
import { defaultCacheDir } from './stats/store.ts';
import { startServer } from './start.ts';
import { VERSION } from './version.ts';

const HELP = `Usage: gittree [path] [options]

Explore the history of the git repository at [path] (default: the current
folder) in your browser. gittree only reads your repository.

If gittree is running already, the repository opens there, in a new tab.
Outside a repository, gittree lists the ones you opened recently and the ones
in your scan roots (set them in Settings).

Options:
  -p, --port <n>   Port to listen on (default: a random free port)
      --new        Start a separate gittree, even if one is running
      --no-open    Don't open the browser; just print the sign-in link
      --verbose    Log every request
  -v, --version    Print the version
  -h, --help       Show this help
`;

/** This code's build: a running gittree of another build doesn't take over this one's paths. */
const BUILD = buildIdOf(fileURLToPath(import.meta.url));

async function main(argv: string[]): Promise<number | undefined> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      allowNegative: true,
      options: {
        port: { type: 'string', short: 'p' },
        new: { type: 'boolean', default: false },
        open: { type: 'boolean', default: true },
        verbose: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
        version: { type: 'boolean', short: 'v', default: false },
      },
    });
  } catch (error) {
    fail(`${errorMessage(error)}\n\n${HELP}`);
    return 2;
  }
  const { values, positionals } = parsed;

  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (values.version) {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (positionals.length > 1) {
    fail(`expected at most one path, got ${positionals.length}\n\n${HELP}`);
    return 2;
  }
  const listenPort = parsePort(values.port);
  if (listenPort === null) {
    fail(`--port must be a whole number from 0 to 65535, got ${JSON.stringify(values.port)}`);
    return 2;
  }

  const configDir = defaultConfigDir();
  const target = resolve(positionals[0] ?? process.cwd());
  if (!values.new) {
    const exitCode = await handOffToRunning(configDir, target, values.open);
    if (exitCode !== undefined) return exitCode;
  }

  const git = new GitRunner({ gitPath: await resolveGitBinary() });
  const gitVersion = await checkGitVersion(git);
  const home = homedir();
  const scanner = new Scanner(async () => (await readSettings(configDir)).scanRoots, { home });
  const registry = new RepoRegistry(git, { recents: new Recents(configDir), scanner, home });
  const opened = await registry.open(target);
  const next = opened.kind === 'repo' ? historyPath(opened.repo.id) : homePath(opened.path);

  const webRoot = findWebRoot();
  if (!webRoot) fail('the web app is not built yet (run `pnpm build`); the API works without it');

  const instanceSecret = values.new ? undefined : randomSecret();
  let server;
  try {
    server = await startServer({
      git,
      gitVersion,
      registry,
      session: new Session({ next }),
      configDir,
      cacheDir: defaultCacheDir(),
      webRoot,
      listenPort,
      logRequests: values.verbose,
      instanceSecret,
    });
  } catch (error) {
    if (isErrno(error) && error.code === 'EADDRINUSE') {
      fail(`port ${listenPort} is already in use; pick another one with --port`);
      return 1;
    }
    throw error;
  }

  let record: InstanceRecord | undefined;
  if (instanceSecret) {
    record = { pid: process.pid, port: server.port, secret: instanceSecret, build: BUILD, version: VERSION };
    await writeInstance(configDir, record).catch((error: unknown) => {
      fail(`couldn't write ${join(configDir, SERVER_FILE)} (${errorMessage(error)}); another gittree will start its own server`);
      record = undefined;
    });
  }

  const what =
    opened.kind === 'repo'
      ? `${opened.repo.name} (${opened.repo.path})`
      : `${tildify(opened.path, home)} isn't a git repository: showing your repositories`;
  process.stdout.write(
    `gittree ${VERSION} · ${what}\n` +
      `Listening on ${server.origin}. Open this one-time sign-in link:\n\n` +
      `  ${server.authUrl}\n\n` +
      `Press Ctrl+C to stop.\n`,
  );
  if (values.open) {
    openBrowser(server.authUrl, () => fail('could not open a browser; open the link above yourself'));
  }

  const stop = () => {
    process.stdout.write('\nStopping gittree…\n');
    const forget = record ? removeInstance(configDir, record).catch(() => {}) : Promise.resolve();
    forget.then(() => server.close()).finally(() => process.exit(0));
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return undefined;
}

/**
 * PLAN §8 single instance: when gittree is running already (same build), it opens `target` and
 * this process just opens the sign-in link it answers with. undefined: start a server here.
 */
async function handOffToRunning(configDir: string, target: string, open: boolean): Promise<number | undefined> {
  const record = await readInstance(configDir);
  if (!record || record.pid === process.pid || !isRunning(record.pid)) return undefined;
  if (record.build !== BUILD) {
    const which = record.version === VERSION ? 'another build' : `version ${record.version}`;
    process.stdout.write(`gittree (${which}) is running on port ${record.port}; starting a new one.\n`);
    return undefined;
  }
  const result = await handOff(record, target);
  if (result === null) return undefined; // it didn't answer (stuck, or the port is someone else's now)
  if (!result.ok) {
    fail(result.message);
    return 1;
  }
  const { authUrl, repo, folder } = result.response;
  const what = repo ? `opened ${repo.name} (${repo.path})` : `${tildify(folder ?? target)} isn't a git repository: showing your repositories`;
  process.stdout.write(
    `gittree is running already, on port ${record.port}: ${what}.\n` +
      `Open this one-time sign-in link (valid for 10 minutes):\n\n` +
      `  ${authUrl}\n\n` +
      `Use --new to start a separate gittree.\n`,
  );
  if (open) openBrowser(authUrl, () => fail('could not open a browser; open the link above yourself'));
  return 0;
}

/** dist/web next to the built CLI, or the build output when running from source. */
function findWebRoot(): string | null {
  const here = fileURLToPath(import.meta.url);
  const dir = here.endsWith('.ts') ? join(here, '../../../dist/web') : join(here, '../../web');
  return existsSync(join(dir, 'index.html')) ? dir : null;
}

function parsePort(value: string | undefined): number | null {
  if (value === undefined) return 0;
  if (!/^\d{1,5}$/.test(value)) return null;
  const port = Number(value);
  return port <= 65_535 ? port : null;
}

function isErrno(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function fail(message: string): void {
  process.stderr.write(`gittree: ${message}\n`);
}

main(process.argv.slice(2)).then(
  (code) => {
    if (code !== undefined) process.exitCode = code;
  },
  (error: unknown) => {
    const expected = error instanceof RepoError || error instanceof GitError;
    fail(expected ? errorMessage(error) : (error instanceof Error && error.stack) || String(error));
    process.exitCode = 1;
  },
);
