import fastifyCookie from '@fastify/cookie';
import fastifyRateLimit from '@fastify/rate-limit';
import Fastify, {
  LogController,
  type FastifyBaseLogger,
  type FastifyInstance,
  type RawReplyDefaultExpression,
  type RawRequestDefaultExpression,
  type RawServerDefault,
} from 'fastify';
import type { AddressInfo } from 'node:net';

import { installErrorHandler } from './errors.ts';
import type { GitRunner } from './git/runner.ts';
import { consoleLogger, redactToken } from './logger.ts';
import type { RepoRegistry } from './repos/registry.ts';
import { authRoutes } from './routes/auth.ts';
import { changeRoutes } from './routes/changes.ts';
import { cliRoutes } from './routes/cli.ts';
import { commitRoutes } from './routes/commits.ts';
import { fetchRoutes } from './routes/fetch.ts';
import { fileRoutes } from './routes/files.ts';
import { fsRoutes } from './routes/fs.ts';
import { branchRoutes } from './routes/branches.ts';
import { graphRoutes } from './routes/graph.ts';
import { healthRoutes } from './routes/health.ts';
import { repoRoutes } from './routes/repos.ts';
import { searchRoutes } from './routes/search.ts';
import { settingsRoutes } from './routes/settings.ts';
import { statsRoutes } from './routes/stats.ts';
import { installGuard } from './security/guard.ts';
import { API_RATE_LIMIT, rateLimitOptions, type ApiRateLimit } from './security/rate-limit.ts';
import type { Session } from './security/session.ts';
import { ChangeCache } from './stats/store.ts';
import type { StatsTuning } from './stats/stats.ts';
import { registerWeb } from './web.ts';
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from './zod.ts';

export type App = FastifyInstance<
  RawServerDefault,
  RawRequestDefaultExpression,
  RawReplyDefaultExpression,
  FastifyBaseLogger,
  ZodTypeProvider
>;

export interface AppOptions {
  git: GitRunner;
  gitVersion: string;
  registry: RepoRegistry;
  session: Session;
  /** gittree's settings folder (holds config.json); see defaultConfigDir(). */
  configDir: string;
  /**
   * gittree's cache folder (what each commit changed, for Stats); see defaultCacheDir(). Absent or
   * null: the counts are kept in memory only.
   */
  cacheDir?: string | null;
  /** Stats batch sizes; tests make them small. */
  statsTuning?: Partial<StatsTuning>;
  /** Folder with the built web app (index.html + assets); null serves an explanatory page instead. */
  webRoot: string | null;
  /** Port clients use, for the Host check. Defaults to the listening port; inject()-based tests set it. */
  port?: number;
  /** Extra Origin values to accept (the Vite dev server in `pnpm dev`). */
  extraOrigins?: readonly string[];
  /** Print one line per request (tokens redacted). */
  logRequests?: boolean;
  /** Cap on /api requests. Defaults to API_RATE_LIMIT; tests lower it. */
  rateLimit?: ApiRateLimit;
  /** How long a fetch may run. Defaults to FETCH_TIMEOUT_MS; tests shorten it. */
  fetchTimeoutMs?: number;
  /**
   * The secret in server.json that lets a second `gittree` hand its path to this server (PLAN §8
   * single instance). Without it (`--new`, `pnpm dev`, tests) there is no hand-off route.
   */
  instanceSecret?: string;
}

declare module 'fastify' {
  interface FastifyInstance {
    /** Every registered route as "METHOD /url"; lets tests insist that each endpoint is covered. */
    gittreeRoutes: readonly string[];
  }
}

export async function createApp(options: AppOptions): Promise<App> {
  const fastify = Fastify({
    loggerInstance: consoleLogger('warn'),
    // Fastify's own request logs would include /auth?token=…; logRequests below redacts it.
    logController: new LogController({ disableRequestLogging: true }),
    // Ctrl+C stops gittree at once: close() drops every connection, not only idle ones. Browsers
    // open connections before they need them, and Node waits a minute for one that sent nothing.
    forceCloseConnections: true,
  });

  const routes: string[] = [];
  fastify.decorate('gittreeRoutes', routes);
  fastify.addHook('onRoute', (route) => {
    for (const method of [route.method].flat()) routes.push(`${method} ${route.url}`);
  });

  const port = () => options.port ?? (fastify.server.address() as AddressInfo | null)?.port ?? 0;

  await fastify.register(fastifyCookie); // parses cookies in its own onRequest hook, before the guard runs
  installGuard(fastify, { session: options.session, port, extraOrigins: options.extraOrigins });
  // Awaited before any route exists: the plugin hooks into each route as it is added.
  await fastify.register(fastifyRateLimit, rateLimitOptions(options.rateLimit ?? API_RATE_LIMIT));
  installErrorHandler(fastify);
  if (options.logRequests) {
    fastify.addHook('onResponse', async (request, reply) => {
      const ms = reply.elapsedTime.toFixed(0);
      process.stdout.write(`${request.method} ${redactToken(request.url)} ${reply.statusCode} ${ms}ms\n`);
    });
  }

  const app: App = fastify.withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  const { git, registry, configDir } = options;
  authRoutes(app, { session: options.session, port });
  if (options.instanceSecret) cliRoutes(app, { secret: options.instanceSecret, registry, session: options.session, port });
  healthRoutes(app, { gitVersion: options.gitVersion });
  repoRoutes(app, { git, registry, configDir });
  graphRoutes(app, { git, registry });
  commitRoutes(app, { git, registry });
  searchRoutes(app, { git, registry });
  branchRoutes(app, { git, registry });
  fileRoutes(app, { git, registry });
  changeRoutes(app, { git, registry });
  fetchRoutes(app, { git, registry, timeoutMs: options.fetchTimeoutMs });
  statsRoutes(app, { git, registry, configDir, cache: new ChangeCache(options.cacheDir ?? null), tuning: options.statsTuning });
  settingsRoutes(app, { configDir, registry });
  fsRoutes(app, { home: registry.home });
  await registerWeb(fastify, { webRoot: options.webRoot });

  return app;
}
