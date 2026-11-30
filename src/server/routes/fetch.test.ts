import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { fixtureGit } from '../../../test/fixtures/build.ts';
import { HOST, json, makeTestApp, signIn, type TestApp } from '../../../test/helpers/app.ts';
import { FetchEvent, type RepoInfo, type SnapshotPayload } from '../../shared/api.ts';
import { AUTH_HINT } from '../fetch/fetch.ts';

/**
 * Fetch writes, so it runs on throwaway repositories outside the fixtures root: a bare `origin`
 * (a copy of `linear`), `work` (the clone gittree fetches into) and `other` (a second clone that
 * pushes new work to origin).
 */
const fixtures = inject('fixtures');
const scratch = mkdtempSync(join(realpathSync(tmpdir()), 'gittree-fetch-'));
const origin = join(scratch, 'origin.git');
const work = join(scratch, 'work');
const other = join(scratch, 'other');
const lonely = join(scratch, 'lonely');
const git = (dir: string, ...args: string[]) => fixtureGit(fixtures, dir, args);
/** An SSH command that never answers, for remotes that hang. */
const HANGING_SSH = "sh -c 'sleep 30' --";

let t: TestApp;
let cookie: string;
let workId: string;

beforeAll(async () => {
  git(scratch, 'clone', '-q', '--bare', '--no-hardlinks', fixtures.repos.linear.dir, origin);
  git(origin, 'branch', 'topic', 'HEAD~1');
  git(scratch, 'clone', '-q', origin, work);
  git(scratch, 'clone', '-q', origin, other);
  mkdirSync(lonely);
  git(lonely, 'init', '-q');
  git(lonely, 'commit', '-q', '--allow-empty', '-m', 'Alone');
  t = await makeTestApp([work, lonely], { fetchTimeoutMs: 3_000 });
  cookie = await signIn(t);
  workId = t.repos[0]!.id;
});
afterAll(async () => {
  await t.app.close();
  rmSync(scratch, { recursive: true, force: true });
});

const post = (id = workId) => t.app.inject({ method: 'POST', url: `/api/repos/${id}/fetch`, headers: { host: HOST, cookie } });
const get = (path: string) => t.app.inject({ url: `/api/repos/${workId}${path}`, headers: { host: HOST, cookie } });

/** The stream's events, checked against the shared schema. */
function events(response: Awaited<ReturnType<typeof post>>): FetchEvent[] {
  expect(response.statusCode, response.body).toBe(200);
  expect(response.headers['content-type']).toBe('application/x-ndjson; charset=utf-8');
  return response.body
    .trimEnd()
    .split('\n')
    .map((line) => FetchEvent.parse(JSON.parse(line)));
}

/** Commits in `other` and pushes it to origin's main. */
function pushNewWork(subject: string): string {
  git(other, 'commit', '-q', '--allow-empty', '-m', subject);
  git(other, 'push', '-q', 'origin', 'HEAD:main');
  return git(other, 'rev-parse', 'HEAD');
}

describe('POST /api/repos/:id/fetch', () => {
  it('fetches, streams progress, reports which refs changed and when, and moves the snapshot', async () => {
    const before = { main: git(work, 'rev-parse', 'origin/main'), topic: git(work, 'rev-parse', 'origin/topic') };
    const snapshot = json<SnapshotPayload>(await get('/snapshot')).snapshot;
    const head = pushNewWork('Remote work');
    git(other, 'push', '-q', 'origin', 'HEAD:refs/heads/fresh');
    git(other, 'tag', 'v9');
    git(other, 'push', '-q', 'origin', 'v9');
    git(other, 'push', '-q', 'origin', '--delete', 'topic');

    const started = Math.floor(Date.now() / 1000);
    const stream = events(await post());
    expect(stream[0]).toEqual({ type: 'progress', remote: null, phase: 'Connecting', percent: null });
    const done = stream.at(-1);
    expect(done).toEqual({
      type: 'done',
      fetchedAt: expect.any(Number),
      changes: [
        { kind: 'remote', name: 'origin/fresh', to: head },
        { kind: 'remote', name: 'origin/main', from: before.main, to: head },
        { kind: 'remote', name: 'origin/topic', from: before.topic },
        { kind: 'tag', name: 'v9', to: head },
      ],
    });
    const fetchedAt = (done as Extract<FetchEvent, { type: 'done' }>).fetchedAt!;
    expect(fetchedAt).toBeGreaterThanOrEqual(started - 1);

    expect(json<SnapshotPayload>(await get('/snapshot')).snapshot).not.toBe(snapshot);
    expect(json<RepoInfo>(await get(''))).toMatchObject({ remotes: ['origin'], fetchedAt });
    // Only remote-tracking refs and tags moved: the checked-out branch stays where it was.
    expect(git(work, 'rev-parse', 'main')).toBe(before.main);
  });

  it('reports no changes when there is nothing new', async () => {
    expect(events(await post()).at(-1)).toMatchObject({ type: 'done', changes: [] });
  });

  it('refuses a repository without remotes, and an unknown one', async () => {
    const id = t.repos[1]!.id;
    const response = await post(id);
    expect(response.statusCode).toBe(409);
    expect(json(response)).toMatchObject({ error: 'no_remotes' });
    expect(json<RepoInfo>(await t.app.inject({ url: `/api/repos/${id}`, headers: { host: HOST, cookie } }))).toMatchObject({
      remotes: [],
      fetchedAt: null,
    });
    expect((await post('0123456789ab')).statusCode).toBe(404);
  });

  it("reports git's error, and what the remotes before the broken one brought", async () => {
    const head = pushNewWork('Before the failure');
    git(work, 'remote', 'add', 'zz-broken', join(scratch, 'no-such-repo.git'));
    try {
      const last = events(await post()).at(-1);
      expect(last).toMatchObject({ type: 'error', error: 'fetch_failed', changes: [{ name: 'origin/main', to: head }] });
      const { message } = last as Extract<FetchEvent, { type: 'error' }>;
      expect(message).toContain('does not appear to be a git repository');
      expect(message).toContain('could not fetch zz-broken');
    } finally {
      git(work, 'remote', 'remove', 'zz-broken');
    }
  });

  it('explains that it never prompts when a remote wants credentials', async () => {
    git(work, 'remote', 'add', 'zz-locked', 'ssh://git@example.invalid/locked.git');
    git(work, 'config', 'core.sshCommand', "sh -c 'echo \"git@example.invalid: Permission denied (publickey).\" >&2; exit 255' --");
    try {
      expect(events(await post()).at(-1)).toMatchObject({ type: 'error', error: 'fetch_auth', hint: AUTH_HINT });
    } finally {
      git(work, 'remote', 'remove', 'zz-locked');
      git(work, 'config', '--unset', 'core.sshCommand');
    }
  });

  it('runs one fetch per repository at a time, and stops one that outlasts its time', async () => {
    const head = pushNewWork('Before the hang');
    git(work, 'remote', 'add', 'zz-slow', 'ssh://git@example.invalid/slow.git');
    git(work, 'config', 'core.sshCommand', HANGING_SSH);
    try {
      const first = post();
      await new Promise((resolve) => setTimeout(resolve, 300));
      const second = await post();
      expect(second.statusCode).toBe(409);
      expect(json(second)).toMatchObject({ error: 'fetch_running' });
      // origin came first and was fetched; zz-slow hung until the (shortened) timeout.
      expect(events(await first).at(-1)).toMatchObject({
        type: 'error',
        error: 'fetch_timeout',
        message: 'The fetch took longer than 3 seconds and was stopped.',
        changes: [{ name: 'origin/main', to: head }],
      });
    } finally {
      git(work, 'remote', 'remove', 'zz-slow');
      git(work, 'config', '--unset', 'core.sshCommand');
    }
    expect(events(await post()).at(-1)).toMatchObject({ type: 'done' }); // free again
  });

  it('stops git as soon as the client goes away', async () => {
    // A long timeout: only the disconnect can end this fetch quickly.
    const patient = await makeTestApp([work], { fetchTimeoutMs: 60_000 });
    const patientCookie = await signIn(patient);
    await patient.app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = patient.app.server.address() as AddressInfo;
    const id = patient.repos[0]!.id;
    const fetchAgain = () => patient.app.inject({ method: 'POST', url: `/api/repos/${id}/fetch`, headers: { host: HOST, cookie: patientCookie } });

    git(work, 'remote', 'add', 'zz-slow', 'ssh://git@example.invalid/slow.git');
    git(work, 'config', 'core.sshCommand', HANGING_SSH);
    try {
      // Read the first event, then hang up.
      const first = await new Promise<string>((resolve, reject) => {
        const request = httpRequest({ host: '127.0.0.1', port, method: 'POST', path: `/api/repos/${id}/fetch`, headers: { host: HOST, cookie: patientCookie } });
        request.on('response', (response) => {
          response.once('data', (chunk: Buffer) => {
            request.destroy();
            resolve(chunk.toString('utf8'));
          });
        });
        request.on('error', reject);
        request.end();
      });
      expect(first).toContain('"phase":"Connecting"');
      expect((await fetchAgain()).statusCode).toBe(409);
    } finally {
      git(work, 'remote', 'remove', 'zz-slow');
      git(work, 'config', '--unset', 'core.sshCommand');
    }

    // Free again well before the 30 s the hanging SSH command would take.
    const started = Date.now();
    let status = 409;
    while (status === 409 && Date.now() - started < 10_000) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      status = (await fetchAgain()).statusCode;
    }
    expect(status).toBe(200);
    expect(Date.now() - started).toBeLessThan(5_000);
    await patient.app.close();
  });
});
