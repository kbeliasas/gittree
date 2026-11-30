import type { QueryClient } from '@tanstack/react-query';

import { OpenResponse, ReposResponse, SettingsResponse } from '../../../shared/api.ts';
import { sendJson } from '../../lib/api.ts';
import { reposQuery, settingsQuery } from '../../lib/queries.ts';

/** Opens a typed path: a repository, or a folder and what it holds. */
export function openPath(path: string): Promise<OpenResponse> {
  return sendJson('POST', '/api/repos', { body: { path }, schema: OpenResponse });
}

/** The repository page was opened: it moves to the top of Recent. */
export async function markOpened(client: QueryClient, repoId: string): Promise<void> {
  await sendJson('POST', `/api/repos/${repoId}/open`);
  await client.invalidateQueries({ queryKey: reposQuery().queryKey });
}

/** Takes a repository off Recent (the repository itself is untouched). */
export async function forgetRecent(client: QueryClient, repoId: string): Promise<void> {
  await sendJson('DELETE', `/api/recents/${repoId}`);
  await client.invalidateQueries({ queryKey: reposQuery().queryKey });
}

/** Adds a scan root; the server scans it before answering, so the lists show its repositories next. */
export async function addScanRoot(client: QueryClient, path: string): Promise<SettingsResponse> {
  const settings = await sendJson('POST', '/api/settings/scan-roots', { body: { path }, schema: SettingsResponse });
  client.setQueryData(settingsQuery().queryKey, settings);
  await client.invalidateQueries({ queryKey: reposQuery().queryKey });
  return settings;
}

/** Scans the scan roots again. */
export async function rescan(client: QueryClient): Promise<void> {
  client.setQueryData(reposQuery().queryKey, await sendJson('POST', '/api/scan', { schema: ReposResponse }));
}
