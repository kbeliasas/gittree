import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { HOST, json, makeTestApp, signIn, TEST_PORT, type TestApp } from '../../../test/helpers/app.ts';
import { CLI_OPEN_PATH, type CliOpenResponse } from '../instance/instance.ts';
import { repoIdFor } from '../repos/repo.ts';
import { randomSecret } from '../security/session.ts';

const fixtures = inject('fixtures');
const SECRET = randomSecret();
let t: TestApp;
let cookie: string;

const handOff = (path: string, headers: Record<string, string> = { authorization: `Bearer ${SECRET}` }) =>
  t.app.inject({ method: 'POST', url: CLI_OPEN_PATH, payload: { path }, headers: { host: HOST, ...headers } });

/** Opens a sign-in link in a browser that isn't signed in. */
const follow = (authUrl: string) => {
  const url = new URL(authUrl);
  return t.app.inject({ url: `${url.pathname}${url.search}`, headers: { host: HOST } });
};

beforeAll(async () => {
  t = await makeTestApp([fixtures.repos.linear.dir], { instanceSecret: SECRET });
  cookie = await signIn(t);
});
afterAll(() => t.app.close());

describe('the CLI hand-off', () => {
  it('opens a repository for a second gittree and answers with a one-time link to it', async () => {
    const response = await handOff(fixtures.repos.merges.dir);
    expect(response.statusCode).toBe(200);
    const body = json<CliOpenResponse>(response);
    expect(body).toEqual({
      authUrl: expect.stringMatching(new RegExp(`^http://127\\.0\\.0\\.1:${TEST_PORT}/auth\\?token=[\\w-]+$`)),
      repo: expect.objectContaining({ name: 'merges', path: fixtures.repos.merges.dir }),
      folder: null,
    });

    const signedIn = await follow(body.authUrl);
    expect(signedIn.statusCode).toBe(302);
    expect(signedIn.headers.location).toBe(`/r/${repoIdFor(fixtures.repos.merges.dir)}/history`);
    expect(signedIn.cookies).toHaveLength(1);
    expect((await follow(body.authUrl)).statusCode).toBe(401); // once
  });

  it('leads to the home page for a folder that is not a repository', async () => {
    const body = json<CliOpenResponse>(await handOff(fixtures.root));
    expect(body).toMatchObject({ repo: null, folder: fixtures.root });
    expect((await follow(body.authUrl)).headers.location).toBe(`/?folder=${encodeURIComponent(fixtures.root)}`);
  });

  it('sends a browser that is signed in already straight to the repository', async () => {
    const { authUrl } = json<CliOpenResponse>(await handOff(fixtures.repos.people.dir));
    const url = new URL(authUrl);
    const response = await t.app.inject({ url: `${url.pathname}${url.search}`, headers: { host: HOST, cookie } });
    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe(`/r/${repoIdFor(fixtures.repos.people.dir)}/history`);
  });

  it('needs the secret from server.json, and refuses browsers even with it', async () => {
    expect((await handOff(fixtures.repos.merges.dir, {})).statusCode).toBe(401);
    expect((await handOff(fixtures.repos.merges.dir, { authorization: 'Bearer guess' })).statusCode).toBe(401);
    const fromPage = await handOff(fixtures.repos.merges.dir, { authorization: `Bearer ${SECRET}`, origin: `http://127.0.0.1:${TEST_PORT}` });
    expect(fromPage.statusCode).toBe(403);
    const fetched = await handOff(fixtures.repos.merges.dir, { authorization: `Bearer ${SECRET}`, 'sec-fetch-mode': 'cors' });
    expect(fetched.statusCode).toBe(403);
    expect((await handOff(fixtures.repos.merges.dir, { cookie })).statusCode).toBe(401); // the browser's cookie isn't enough
  });

  it('answers a path that is not there with its reason', async () => {
    const response = await handOff('/surely/not/here');
    expect(response.statusCode).toBe(400);
    expect(json(response)).toMatchObject({ error: 'path_not_found', message: 'path not found: /surely/not/here' });
  });

  it('does not exist on a server started without a secret (--new)', async () => {
    const plain = await makeTestApp([]);
    const response = await plain.app.inject({ method: 'POST', url: CLI_OPEN_PATH, payload: { path: '/' }, headers: { host: HOST } });
    expect(response.statusCode).toBe(404);
    await plain.app.close();
  });
});
