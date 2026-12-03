// API server for `pnpm dev`, restarted by `node --watch` on every server change.
// scripts/dev.ts passes the session token and secret in the environment, so a
// restart keeps the browser signed in. The production CLI never reads these.
import { resolveGitBinary } from '../src/server/git/binary.ts';
import { GitRunner } from '../src/server/git/runner.ts';
import { checkGitVersion } from '../src/server/git/version.ts';
import { Recents } from '../src/server/repos/recents.ts';
import { RepoRegistry } from '../src/server/repos/registry.ts';
import { Scanner } from '../src/server/repos/scan.ts';
import { historyPath, homePath } from '../src/server/routes/cli.ts';
import { Session } from '../src/server/security/session.ts';
import { defaultConfigDir, readSettings } from '../src/server/settings/settings.ts';
import { startServer } from '../src/server/start.ts';
import { defaultCacheDir } from '../src/server/stats/store.ts';

const env = process.env;
const required = (name: string): string => {
  const value = env[name];
  if (!value) throw new Error(`${name} is not set; start the dev setup with \`pnpm dev\``);
  return value;
};

const git = new GitRunner({ gitPath: await resolveGitBinary() });
const gitVersion = await checkGitVersion(git);
const configDir = defaultConfigDir();
const scanner = new Scanner(async () => (await readSettings(configDir)).scanRoots);
const registry = new RepoRegistry(git, { recents: new Recents(configDir), scanner });
const opened = await registry.open(required('GITTREE_REPO'));

const server = await startServer({
  git,
  gitVersion,
  registry,
  session: new Session({
    token: required('GITTREE_DEV_TOKEN'),
    secret: required('GITTREE_DEV_SECRET'),
    next: opened.kind === 'repo' ? historyPath(opened.repo.id) : homePath(opened.path),
  }),
  configDir,
  cacheDir: defaultCacheDir(),
  webRoot: null, // Vite serves the web app in dev
  listenPort: Number(required('GITTREE_API_PORT')),
  extraOrigins: [required('GITTREE_DEV_ORIGIN')],
  logRequests: true,
});

const what = opened.kind === 'repo' ? `${opened.repo.name} (${opened.repo.path})` : `no repository (${opened.path})`;
process.stdout.write(`[api] ${what} on ${server.origin}\n`);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void server.close().finally(() => process.exit(0)));
}
