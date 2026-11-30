import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { join } from 'node:path';

import { z } from 'zod';

import { RepoSummary } from '../../shared/api.ts';
import { writeFileAtomic } from '../fs/atomic.ts';

/**
 * PLAN §8 single instance: a running gittree describes itself in server.json (mode 600, so only
 * you can read the secret); a second `gittree` asks it to open its path and opens the sign-in
 * link it gets back, instead of starting another server.
 */
export const SERVER_FILE = 'server.json';
/** Where the CLI hands a path to a running server. Not under /api: browsers never call it. */
export const CLI_OPEN_PATH = '/cli/open';

export const InstanceRecord = z.object({
  pid: z.number().int().positive(),
  port: z.number().int().min(1).max(65_535),
  /** Lets the CLI ask the server to open a path; never sent to a browser. */
  secret: z.string().min(32),
  /** A hash of the server's code: a server of another build doesn't take requests from this CLI. */
  build: z.string(),
  version: z.string(),
});
export type InstanceRecord = z.infer<typeof InstanceRecord>;

export const CliOpenRequest = z.object({ path: z.string().min(1).max(4096) });
export type CliOpenRequest = z.infer<typeof CliOpenRequest>;

export const CliOpenResponse = z.object({
  /** A fresh one-time sign-in link that leads to the repository (or the home page). */
  authUrl: z.string(),
  repo: RepoSummary.nullable(),
  /** The folder, when the path is in no repository: the home page offers what to do with it. */
  folder: z.string().nullable(),
});
export type CliOpenResponse = z.infer<typeof CliOpenResponse>;

/** Identifies the code of the running gittree (the built cli.js, or cli.ts from source). */
export function buildIdOf(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 16);
}

export async function readInstance(configDir: string): Promise<InstanceRecord | null> {
  try {
    return InstanceRecord.parse(JSON.parse(await readFile(join(configDir, SERVER_FILE), 'utf8')));
  } catch {
    return null;
  }
}

export function writeInstance(configDir: string, record: InstanceRecord): Promise<void> {
  return writeFileAtomic(join(configDir, SERVER_FILE), `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
}

/** Removes server.json if it still describes this server (a newer gittree may have taken over). */
export async function removeInstance(configDir: string, record: InstanceRecord): Promise<void> {
  const current = await readInstance(configDir);
  if (current?.pid === record.pid && current.secret === record.secret) await rm(join(configDir, SERVER_FILE), { force: true });
}

export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The server opened the path; it refused it (no such folder); or nothing usable answered (null). */
export type HandOff = { ok: true; response: CliOpenResponse } | { ok: false; message: string } | null;

/** Asks the running gittree to open `path` (absolute). */
export function handOff(record: InstanceRecord, path: string, timeoutMs = 5_000): Promise<HandOff> {
  return new Promise((resolve) => {
    const body = JSON.stringify({ path } satisfies CliOpenRequest);
    const outgoing = request(
      {
        host: '127.0.0.1',
        port: record.port,
        path: CLI_OPEN_PATH,
        method: 'POST',
        timeout: timeoutMs,
        agent: false, // no kept-alive socket: the CLI exits as soon as it is done
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
          authorization: `Bearer ${record.secret}`,
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('error', () => resolve(null));
        response.on('end', () => {
          let data: unknown = null;
          try {
            data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch {
            // not gittree
          }
          if (response.statusCode === 200) {
            const parsed = CliOpenResponse.safeParse(data);
            resolve(parsed.success ? { ok: true, response: parsed.data } : null);
          } else if (response.statusCode === 400 && typeof data === 'object' && data !== null && 'message' in data) {
            resolve({ ok: false, message: String(data.message) });
          } else {
            resolve(null);
          }
        });
      },
    );
    outgoing.on('timeout', () => outgoing.destroy());
    outgoing.on('error', () => resolve(null));
    outgoing.end(body);
  });
}
