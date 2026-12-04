import type { z } from 'zod';

import { ApiErrorBody } from '../../shared/api.ts';
import { noteAnswer, noteNoAnswer } from './outage.ts';

/** The session cookie is missing or stale: the user needs a fresh link from the terminal. */
export class SignedOutError extends Error {
  override readonly name = 'SignedOutError';
}

/** gittree didn't answer at all: it was stopped (Ctrl+C) or restarted. */
export class ServerGoneError extends Error {
  override readonly name = 'ServerGoneError';

  constructor(options?: ErrorOptions) {
    super('gittree isn’t answering: it was stopped or restarted. Run gittree in a terminal for a fresh link.', options);
  }
}

export class ApiError extends Error {
  override readonly name = 'ApiError';
  readonly status: number;
  readonly code: string;
  /** Per-field messages for a form ("jira.baseUrl"). */
  readonly fields: Readonly<Record<string, string>>;
  /** `repo_missing`: where the repository was. */
  readonly path: string | undefined;

  constructor(status: number, code: string, message: string, fields: Record<string, string> = {}, path?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.path = path;
  }
}

/** fetch(), noting whether gittree answered at all (lib/outage.ts). */
async function call(path: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch (error) {
    if (init.signal?.aborted) throw error; // the page went away, or a newer request took over
    noteNoAnswer();
    throw new ServerGoneError({ cause: error });
  }
  if (response.ok || response.status === 401) noteAnswer(path, response.status);
  return response;
}

/** GETs a JSON endpoint and checks the response against its shared schema. */
export async function getJson<T>(path: string, schema: z.ZodType<T>, signal?: AbortSignal): Promise<T> {
  const response = await call(path, { headers: { accept: 'application/json' }, signal });
  return readJson(path, response, schema);
}

/**
 * Sends a change (POST, PUT, DELETE) with an optional JSON body. With a schema, the answer is
 * checked against it; without one, the answer is ignored (204 No Content).
 */
export async function sendJson<T = void>(
  method: 'POST' | 'PUT' | 'DELETE',
  path: string,
  options: { body?: unknown; schema?: z.ZodType<T>; signal?: AbortSignal } = {},
): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  const response = await call(path, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal,
  });
  if (!options.schema) {
    if (response.ok) return undefined as T;
    return readJson(path, response, ApiErrorBody) as never; // throws
  }
  return readJson(path, response, options.schema);
}

async function readJson<T>(path: string, response: Response, schema: z.ZodType<T>): Promise<T> {
  if (response.status === 401) throw new SignedOutError('Signed out');
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw toApiError(path, response, body);
  return schema.parse(body);
}

function toApiError(path: string, response: Response, body: unknown): ApiError {
  const parsed = ApiErrorBody.safeParse(body);
  const error = parsed.success
    ? new ApiError(response.status, parsed.data.error, parsed.data.message, parsed.data.fields, parsed.data.path)
    : new ApiError(response.status, 'http_error', `${response.status} ${response.statusText}`);
  noteAnswer(path, response.status, error);
  return error;
}

/**
 * Reads a newline-delimited JSON stream, checking each line against its shared schema. An error
 * answer before the stream starts throws like getJson; aborting `signal` ends the stream (and
 * the server stops the work behind it).
 */
export async function* streamJson<T>(
  path: string,
  schema: z.ZodType<T>,
  signal: AbortSignal,
  init: { method?: 'GET' | 'POST' } = {},
): AsyncGenerator<T> {
  const response = await call(path, { method: init.method ?? 'GET', headers: { accept: 'application/x-ndjson' }, signal });
  if (response.status === 401) throw new SignedOutError('Signed out');
  if (!response.ok || !response.body) throw toApiError(path, response, await response.json().catch(() => null));
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    for (;;) {
      let chunk: ReadableStreamReadResult<string>;
      try {
        chunk = await reader.read();
      } catch (error) {
        if (signal.aborted) throw error;
        noteNoAnswer(); // gittree went away mid-stream
        throw new ServerGoneError({ cause: error });
      }
      const { value, done } = chunk;
      if (done) break;
      buffer += value;
      for (let newline = buffer.indexOf('\n'); newline !== -1; newline = buffer.indexOf('\n')) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (line.trim() !== '') yield schema.parse(JSON.parse(line));
      }
    }
    if (buffer.trim() !== '') yield schema.parse(JSON.parse(buffer));
  } finally {
    reader.cancel().catch(() => {});
  }
}
