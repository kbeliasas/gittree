import type { FastifyError, FastifyInstance } from 'fastify';

import { GitError } from './git/errors.ts';
import { RepoMissingError } from './repos/repo.ts';

/** Thrown by route handlers for expected failures; becomes `{ error, message }` JSON. */
export class HttpError extends Error {
  override readonly name = 'HttpError';
  readonly statusCode: number;
  readonly code: string;
  /** Per-field messages for a form. */
  readonly fields: Record<string, string> | undefined;
  /** More of the answer's body (ApiErrorBody), such as `path` for repo_missing. */
  readonly extra: { path?: string } | undefined;

  constructor(statusCode: number, code: string, message: string, fields?: Record<string, string>, extra?: { path?: string }) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.fields = fields;
    this.extra = extra;
  }
}

export function installErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error: FastifyError | HttpError | GitError, request, reply) => {
    reply.header('Cache-Control', 'no-store');

    if (error instanceof HttpError) {
      if (error.statusCode >= 500) request.log.error({ err: error }, 'request failed');
      const fields = error.fields ? { fields: error.fields } : {};
      return reply.code(error.statusCode).send({ error: error.code, message: error.message, ...fields, ...error.extra });
    }
    if (error instanceof GitError) {
      // The repository's folder went away between the request's check (findRepo) and git starting.
      if (error.code === 'GIT_CWD_MISSING' && error.cwd !== undefined) {
        const missing = new RepoMissingError(error.cwd);
        return reply.code(410).send({ error: 'repo_missing', message: missing.message, path: missing.path });
      }
      request.log.warn({ err: error }, 'git command failed');
      const status = error.code === 'GIT_TIMEOUT' ? 504 : error.code === 'GIT_DISALLOWED' ? 403 : error.code === 'GIT_NOT_FOUND' ? 503 : 500;
      return reply.code(status).send({ error: error.code.toLowerCase(), message: error.message });
    }
    if (('validation' in error && error.validation) || error.code === 'FST_ERR_VALIDATION') {
      return reply.code(400).send({ error: 'bad_request', message: error.message });
    }
    const status = 'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : 500;
    if (status >= 500) {
      request.log.error({ err: error }, 'request failed');
      return reply.code(500).send({ error: 'internal_error', message: 'Internal server error.' });
    }
    return reply.code(status).send({ error: error.code ?? 'request_error', message: error.message });
  });
}
