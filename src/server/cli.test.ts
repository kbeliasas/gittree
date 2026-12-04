import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { connect } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { SERVER_FILE } from './instance/instance.ts';
import { repoIdFor } from './repos/repo.ts';
import { VERSION } from './version.ts';

/**
 * PLAN §8 single instance, with real processes: the CLI from source, each run with its own
 * settings folder (XDG_CONFIG_HOME), never the user's.
 */
const CLI = fileURLToPath(new URL('./cli.ts', import.meta.url));
const LINK = /http:\/\/127\.0\.0\.1:\d+\/auth\?token=[\w-]+/;
const fixtures = inject('fixtures');

interface Run {
  child: ChildProcess;
  output(): string;
  exited: Promise<number | null>;
}

function gittree(args: string[], configHome: string, env: NodeJS.ProcessEnv = {}): Run {
  const child = spawn(process.execPath, [CLI, ...args, '--no-open'], {
    env: { ...process.env, XDG_CONFIG_HOME: configHome, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr?.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const exited = once(child, 'exit').then(([code]) => code as number | null);
  return { child, output: () => output, exited };
}

/** The sign-in link a starting gittree prints (it keeps running). */
async function linkFrom(run: Run, timeoutMs = 15_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const match = LINK.exec(run.output());
    if (match) return match[0];
    if (run.child.exitCode !== null || Date.now() > deadline) throw new Error(`gittree printed no sign-in link:\n${run.output()}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function stop(run: Run): Promise<void> {
  if (run.child.exitCode !== null || run.child.signalCode !== null) return;
  run.child.kill('SIGTERM');
  await run.exited;
}

/** Opens a sign-in link like a browser that isn't signed in yet: where does it lead? */
function signInAt(link: string): Promise<{ status: number; location: string | undefined }> {
  const url = new URL(link);
  return new Promise((resolve, reject) => {
    request({ host: url.hostname, port: url.port, path: `${url.pathname}${url.search}`, agent: false }, (response) => {
      response.resume();
      resolve({ status: response.statusCode ?? 0, location: response.headers.location });
    })
      .on('error', reject)
      .end();
  });
}

describe('gittree run while another is running', () => {
  const configHome = realpathSync(mkdtempSync(join(inject('scratch'), 'cli-')));
  const serverFile = join(configHome, 'gittree', SERVER_FILE);
  let first: Run;
  let firstLink: string;

  beforeAll(async () => {
    first = gittree([fixtures.repos.linear.dir], configHome);
    firstLink = await linkFrom(first);
  }, 30_000);
  afterAll(() => stop(first));

  it('describes the running server in server.json, which only you can read', () => {
    expect(JSON.parse(readFileSync(serverFile, 'utf8'))).toEqual({
      pid: first.child.pid,
      port: Number(new URL(firstLink).port),
      secret: expect.stringMatching(/^[\w-]{43}$/),
      build: expect.stringMatching(/^[0-9a-f]{16}$/),
      version: VERSION,
    });
    expect(statSync(serverFile).mode & 0o777).toBe(0o600);
  });

  it('hands its repository to the running gittree, prints a link to it there, and exits', async () => {
    const second = gittree([fixtures.repos.merges.dir], configHome);
    expect(await second.exited).toBe(0);
    expect(second.output()).toContain(`gittree is running already, on port ${new URL(firstLink).port}: opened merges`);
    const link = (LINK.exec(second.output()) ?? [''])[0];
    expect(new URL(link).origin).toBe(new URL(firstLink).origin);
    expect(await signInAt(link)).toEqual({ status: 302, location: `/r/${repoIdFor(fixtures.repos.merges.dir)}/history` });
  });

  it('outside a repository, the running gittree shows the repository list', async () => {
    const second = gittree([fixtures.root], configHome);
    expect(await second.exited).toBe(0);
    expect(second.output()).toContain("isn't a git repository: showing your repositories");
    const link = (LINK.exec(second.output()) ?? [''])[0];
    expect(await signInAt(link)).toEqual({ status: 302, location: `/?folder=${encodeURIComponent(fixtures.root)}` });
  });

  it('fails for a path that is not there', async () => {
    const second = gittree([join(fixtures.root, 'nope')], configHome);
    expect(await second.exited).toBe(1);
    expect(second.output()).toContain(`path not found: ${join(fixtures.root, 'nope')}`);
  });

  it('starts a separate server with --new, which leaves server.json alone', async () => {
    const separate = gittree(['--new', fixtures.repos.merges.dir], configHome);
    const link = await linkFrom(separate);
    expect(new URL(link).port).not.toBe(new URL(firstLink).port);
    await stop(separate);
    expect(JSON.parse(readFileSync(serverFile, 'utf8')).pid).toBe(first.child.pid);
  });

  it('removes server.json when stopped: the next gittree starts its own server', async () => {
    await stop(first);
    expect(existsSync(serverFile)).toBe(false);
    const next = gittree([fixtures.repos.merges.dir], configHome);
    const link = await linkFrom(next);
    expect(next.output()).toContain(`gittree ${VERSION} · merges (${fixtures.repos.merges.dir})`);
    expect(await signInAt(link)).toMatchObject({ status: 302, location: `/r/${repoIdFor(fixtures.repos.merges.dir)}/history` });
    await stop(next);
  });
});

describe('stopping gittree', () => {
  const configHome = realpathSync(mkdtempSync(join(inject('scratch'), 'cli-')));

  it('exits at once on Ctrl+C, even while a browser holds a connection it sent nothing on', async () => {
    const run = gittree(['--new', fixtures.repos.linear.dir], configHome);
    const { port } = new URL(await linkFrom(run));
    // Browsers open connections before they need them. Node counts one without a request as busy:
    // server.close() alone would wait for it until headersTimeout, a minute.
    const socket = connect(Number(port), '127.0.0.1');
    socket.on('error', () => {});
    await once(socket, 'connect');
    try {
      run.child.kill('SIGINT');
      const code = await Promise.race([run.exited, new Promise((resolve) => setTimeout(resolve, 5_000, 'still running'))]);
      expect(code).toBe(0);
      expect(run.output()).toContain('Stopping gittree…');
    } finally {
      socket.destroy();
      if (run.child.exitCode === null && run.child.signalCode === null) run.child.kill('SIGKILL');
    }
  });
});

describe('gittree and an old server.json', () => {
  const configHome = realpathSync(mkdtempSync(join(inject('scratch'), 'cli-')));
  const serverFile = join(configHome, 'gittree', SERVER_FILE);
  const write = (record: object) => {
    mkdirSync(dirname(serverFile), { recursive: true });
    writeFileSync(serverFile, JSON.stringify(record));
  };

  it('ignores one left behind by a gittree that is gone', async () => {
    const gone = spawnSync(process.execPath, ['-e', '']).pid;
    write({ pid: gone, port: 9, secret: 'x'.repeat(43), build: 'old', version: VERSION });
    const run = gittree([fixtures.repos.linear.dir], configHome);
    await linkFrom(run);
    expect(JSON.parse(readFileSync(serverFile, 'utf8')).pid).toBe(run.child.pid);
    await stop(run);
  });

  it('starts its own server next to a running gittree of another build', async () => {
    write({ pid: process.pid, port: 9, secret: 'x'.repeat(43), build: 'another', version: '0.0.1' });
    const run = gittree([fixtures.repos.linear.dir], configHome);
    await linkFrom(run);
    expect(run.output()).toContain('gittree (version 0.0.1) is running on port 9; starting a new one.');
    expect(JSON.parse(readFileSync(serverFile, 'utf8')).pid).toBe(run.child.pid);
    await stop(run);
  });
});

describe('gittree without a git it can run', () => {
  const configHome = realpathSync(mkdtempSync(join(inject('scratch'), 'cli-')));
  const bin = (name: string, git?: string) => {
    const dir = join(configHome, name);
    mkdirSync(dir);
    if (git !== undefined) {
      writeFileSync(join(dir, 'git'), `#!/bin/sh\n${git}\n`);
      chmodSync(join(dir, 'git'), 0o755);
    }
    return dir;
  };

  it('says how to install git when there is none', async () => {
    const run = gittree([fixtures.repos.linear.dir, '--new'], configHome, { PATH: bin('empty') });
    expect(await run.exited).toBe(1);
    expect(run.output()).toMatch(/^gittree: git isn’t installed: there’s no git command on your PATH\. Install git 2\.30 or newer/);
  });

  it('says how to get macOS’s git when the Command Line Tools are missing', async () => {
    const shim = bin('shim', 'echo "xcrun: error: invalid active developer path (/Library/Developer/CommandLineTools), missing xcrun at: /Library/Developer/CommandLineTools/usr/bin/xcrun" >&2; exit 1');
    const run = gittree([fixtures.repos.linear.dir, '--new'], configHome, { PATH: shim });
    expect(await run.exited).toBe(1);
    expect(run.output()).toBe(
      'gittree: git isn’t installed: on macOS it comes with the Command Line Tools, which are missing. Install them with xcode-select --install, then start gittree again.\n',
    );
  });
});
