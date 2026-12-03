import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  DEFAULT_EXCLUDED_PATHS,
  DEFAULT_STALENESS,
  MAX_EXCLUDED_PATHS,
  MAX_SCAN_ROOTS,
  MAX_STALENESS_DAYS,
  type JiraSettings,
  type SettingsResponse,
  type StalenessSettings,
  type StatsSettings,
} from '../../shared/api.ts';
import { trimSlashes } from '../../shared/paths.ts';
import { isFullPath } from '../fs/paths.ts';
import { patternProblem } from '../stats/exclude.ts';

/**
 * gittree's settings folder (PLAN §8): `$XDG_CONFIG_HOME/gittree`, else
 * `~/.config/gittree`. Settings never live inside your repositories.
 */
export function defaultConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_CONFIG_HOME && env.XDG_CONFIG_HOME !== '' ? env.XDG_CONFIG_HOME : join(homedir(), '.config');
  return resolve(base, 'gittree');
}

export const CONFIG_FILE = 'config.json';

/** Jira project keys: an uppercase letter, then uppercase letters, digits or underscores. */
export const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,49}$/;

/** The config file as it is on disk: its text (null: there is none) and the revision that names it. */
export interface ConfigFile {
  path: string;
  text: string | null;
  revision: string;
}

export async function readConfigFile(configDir: string): Promise<ConfigFile> {
  const path = join(configDir, CONFIG_FILE);
  let text: string | null = null;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return { path, text, revision: revisionOf(text) };
}

/** Names a version of the file, so a save can tell that it changed on disk meanwhile. */
export function revisionOf(text: string | null): string {
  return text === null ? 'none' : createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/**
 * Reads the config file, on every request: it can be edited by hand as well as in the Settings
 * view. Problems are reported rather than fatal: a missing file means defaults, a bad value is
 * skipped.
 */
export async function readSettings(configDir: string): Promise<SettingsResponse> {
  const problems: string[] = [];
  let file: ConfigFile;
  try {
    file = await readConfigFile(configDir);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    problems.push(`Couldn't read the file (${code ?? String(error)}).`);
    file = { path: join(configDir, CONFIG_FILE), text: null, revision: 'unreadable' };
  }
  const settings: SettingsResponse = {
    path: file.path,
    revision: file.revision,
    jira: { baseUrl: null, projectKeys: [] },
    scanRoots: [],
    staleness: { ...DEFAULT_STALENESS },
    stats: { excludedPaths: [...DEFAULT_EXCLUDED_PATHS] },
    problems,
  };
  if (file.text === null) return settings;

  let config: unknown;
  try {
    config = JSON.parse(file.text);
  } catch (error) {
    problems.push(`The file isn't valid JSON: ${(error as Error).message}`);
    return settings;
  }
  if (!isObject(config)) {
    problems.push('The file should contain a JSON object.');
    return settings;
  }
  if (config.jira !== undefined) settings.jira = readJira(config.jira, problems);
  if (config.scanRoots !== undefined) settings.scanRoots = readScanRoots(config.scanRoots, problems);
  if (config.staleness !== undefined) settings.staleness = readStaleness(config.staleness, problems);
  if (config.stats !== undefined) settings.stats = readStats(config.stats, problems);
  return settings;
}

/** `stats.excludedPaths`: patterns that can't be used are skipped and named; an empty list excludes nothing. */
function readStats(value: unknown, problems: string[]): StatsSettings {
  const stats: StatsSettings = { excludedPaths: [...DEFAULT_EXCLUDED_PATHS] };
  if (!isObject(value)) {
    problems.push('"stats" should be an object with "excludedPaths".');
    return stats;
  }
  if (value.excludedPaths === undefined) return stats;
  if (!Array.isArray(value.excludedPaths)) {
    problems.push('"stats.excludedPaths" should be a list of patterns such as ["*.lock", "dist/"].');
    return stats;
  }
  const patterns: string[] = [];
  for (const item of value.excludedPaths) {
    const pattern = typeof item === 'string' ? item.trim() : null;
    const problem = pattern === null ? 'isn’t text' : patternProblem(pattern);
    if (problem) problems.push(`Ignored the excluded path ${JSON.stringify(item)}: it ${problem}.`);
    else if (pattern !== '' && !patterns.includes(pattern!)) patterns.push(pattern!);
  }
  if (patterns.length > MAX_EXCLUDED_PATHS) problems.push(`Only the first ${MAX_EXCLUDED_PATHS} excluded paths are used.`);
  return { excludedPaths: patterns.slice(0, MAX_EXCLUDED_PATHS) };
}

const STALENESS_FIELDS = ['agingAfterDays', 'staleAfterDays'] as const;

/** A whole number of days from 1 to MAX_STALENESS_DAYS, or null. */
export function parseDays(value: unknown): number | null {
  const days = typeof value === 'string' && /^\s*\d+\s*$/.test(value) ? Number(value) : value;
  return typeof days === 'number' && Number.isInteger(days) && days >= 1 && days <= MAX_STALENESS_DAYS ? days : null;
}

function readStaleness(value: unknown, problems: string[]): StalenessSettings {
  const staleness = { ...DEFAULT_STALENESS };
  if (!isObject(value)) {
    problems.push('"staleness" should be an object with "agingAfterDays" and "staleAfterDays".');
    return staleness;
  }
  for (const field of STALENESS_FIELDS) {
    if (value[field] === undefined) continue;
    const days = parseDays(value[field]);
    if (days === null) problems.push(`"staleness.${field}" should be a whole number of days from 1 to ${MAX_STALENESS_DAYS}.`);
    else staleness[field] = days;
  }
  if (staleness.agingAfterDays >= staleness.staleAfterDays) {
    problems.push('"staleness.agingAfterDays" should be less than "staleness.staleAfterDays"; the defaults are used.');
    return { ...DEFAULT_STALENESS };
  }
  return staleness;
}

function readScanRoots(value: unknown, problems: string[]): string[] {
  if (!Array.isArray(value)) {
    problems.push('"scanRoots" should be a list of folders such as ["~/code"].');
    return [];
  }
  const roots: string[] = [];
  const invalid: string[] = [];
  for (const item of value) {
    const root = typeof item === 'string' ? trimSlashes(item.trim()) : '';
    if (root !== '' && isFullPath(root)) {
      if (!roots.includes(root)) roots.push(root);
    } else {
      invalid.push(JSON.stringify(item));
    }
  }
  if (invalid.length > 0) problems.push(`Ignored scan roots that aren't full paths: ${invalid.join(', ')}.`);
  if (roots.length > MAX_SCAN_ROOTS) problems.push(`Only the first ${MAX_SCAN_ROOTS} scan roots are used.`);
  return roots.slice(0, MAX_SCAN_ROOTS);
}

function readJira(value: unknown, problems: string[]): JiraSettings {
  const jira: JiraSettings = { baseUrl: null, projectKeys: [] };
  if (!isObject(value)) {
    problems.push('"jira" should be an object with "baseUrl" and "projectKeys".');
    return jira;
  }

  if (value.baseUrl !== undefined && value.baseUrl !== null && value.baseUrl !== '') {
    const url = typeof value.baseUrl === 'string' ? parseHttpUrl(value.baseUrl.trim()) : null;
    if (url) jira.baseUrl = url;
    else problems.push('"jira.baseUrl" should be an http(s) URL such as "https://acme.atlassian.net".');
  }

  if (value.projectKeys !== undefined) {
    // A list, or one string such as "SHOP, OPS".
    const raw = typeof value.projectKeys === 'string' ? value.projectKeys.split(',') : value.projectKeys;
    if (!Array.isArray(raw)) {
      problems.push('"jira.projectKeys" should be a list of keys such as ["SHOP", "OPS"].');
    } else {
      const invalid: string[] = [];
      for (const item of raw) {
        const key = typeof item === 'string' ? item.trim().toUpperCase() : '';
        if (PROJECT_KEY.test(key)) {
          if (!jira.projectKeys.includes(key)) jira.projectKeys.push(key);
        } else if (key !== '' || typeof item !== 'string') {
          invalid.push(JSON.stringify(item));
        }
      }
      if (invalid.length > 0) problems.push(`Ignored invalid Jira project keys: ${invalid.join(', ')}.`);
    }
  }
  return jira;
}

export function parseHttpUrl(text: string): string | null {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username !== '' || url.password !== '') return null;
  return trimSlashes(`${url.origin}${url.pathname}`);
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
