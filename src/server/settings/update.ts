import { realpath, stat } from 'node:fs/promises';

import {
  DEFAULT_EXCLUDED_PATHS,
  DEFAULT_STALENESS,
  MAX_EXCLUDED_PATHS,
  MAX_SCAN_ROOTS,
  MAX_STALENESS_DAYS,
  type SettingsResponse,
  type SettingsUpdate,
  type StalenessSettings,
} from '../../shared/api.ts';
import { HttpError } from '../errors.ts';
import { writeFileAtomic } from '../fs/atomic.ts';
import { trimSlashes } from '../../shared/paths.ts';
import { expandHome, isFullPath, tildify } from '../fs/paths.ts';
import { patternProblem } from '../stats/exclude.ts';
import { isObject, parseDays, parseHttpUrl, PROJECT_KEY, readConfigFile, readSettings, type ConfigFile } from './settings.ts';

/** A form field's problem, keyed like the field ("jira.baseUrl", "scanRoots.2"). */
export type FieldErrors = Record<string, string>;

/**
 * The Settings view's Save. Writes only what the view edits; every other key in config.json stays
 * as it was. Refuses when the file changed since the view read it (a hand edit isn't silently
 * overwritten), when it isn't JSON (it would be lost), and when a value is invalid.
 */
export async function saveSettings(configDir: string, update: SettingsUpdate, home: string): Promise<SettingsResponse> {
  const fields: FieldErrors = {};
  const baseUrl = checkBaseUrl(update.jira.baseUrl, fields);
  const projectKeys = checkProjectKeys(update.jira.projectKeys, fields);
  const scanRoots = await checkScanRoots(update.scanRoots, home, fields);
  const staleness = checkStaleness(update.staleness, fields);
  const excludedPaths = checkExcludedPaths(update.stats.excludedPaths, fields);
  if (Object.keys(fields).length > 0) {
    throw new HttpError(400, 'invalid_settings', 'Some settings need fixing before they can be saved.', fields);
  }

  const file = await readConfigFile(configDir);
  if (file.revision !== update.revision) {
    throw new HttpError(409, 'settings_changed', `${file.path} changed since the settings were loaded. Reload them, then save again.`);
  }
  const config = parseForWriting(file);
  const jira = isObject(config.jira) ? { ...config.jira } : {};
  setOrDelete(jira, 'baseUrl', baseUrl);
  setOrDelete(jira, 'projectKeys', projectKeys.length > 0 ? projectKeys : null);
  setOrDelete(config, 'jira', Object.keys(jira).length > 0 ? jira : null);
  setOrDelete(config, 'scanRoots', scanRoots.length > 0 ? scanRoots : null);
  // Only thresholds that differ from the defaults are written.
  const kept = isObject(config.staleness) ? { ...config.staleness } : {};
  for (const field of ['agingAfterDays', 'staleAfterDays'] as const) {
    setOrDelete(kept, field, staleness[field] === DEFAULT_STALENESS[field] ? null : staleness[field]);
  }
  setOrDelete(config, 'staleness', Object.keys(kept).length > 0 ? kept : null);
  // The excluded paths only when they differ from the defaults: an empty list (nothing excluded) does.
  const stats = isObject(config.stats) ? { ...config.stats } : {};
  const defaults = excludedPaths.length === DEFAULT_EXCLUDED_PATHS.length && excludedPaths.every((pattern, i) => pattern === DEFAULT_EXCLUDED_PATHS[i]);
  setOrDelete(stats, 'excludedPaths', defaults ? null : excludedPaths);
  setOrDelete(config, 'stats', Object.keys(stats).length > 0 ? stats : null);
  await writeConfig(file, config);
  return readSettings(configDir);
}

/** Adds a scan root (written `~/…` under the home folder), unless it is one already. */
export async function addScanRoot(configDir: string, input: string, home: string): Promise<SettingsResponse> {
  const fields: FieldErrors = {};
  const [root] = await checkScanRoots([input], home, fields);
  if (root === undefined) throw new HttpError(400, 'invalid_scan_root', fields['scanRoots.0'] ?? 'Not a folder.');

  const file = await readConfigFile(configDir);
  const config = parseForWriting(file);
  const roots = Array.isArray(config.scanRoots) ? config.scanRoots.filter((r): r is string => typeof r === 'string') : [];
  const real = await realpath(expandHome(root, home));
  const known = await Promise.all(roots.map((r) => realpath(expandHome(r, home)).catch(() => null)));
  if (known.includes(real)) return readSettings(configDir);
  if (roots.length >= MAX_SCAN_ROOTS) {
    throw new HttpError(400, 'invalid_scan_root', `There are ${MAX_SCAN_ROOTS} scan roots already; remove one in Settings first.`);
  }
  config.scanRoots = [...roots, tildify(real, home)];
  await writeConfig(file, config);
  return readSettings(configDir);
}

function checkBaseUrl(value: string | null, fields: FieldErrors): string | null {
  const text = value?.trim() ?? '';
  if (text === '') return null;
  const url = parseHttpUrl(text);
  if (!url) fields['jira.baseUrl'] = 'Use an http(s) address such as https://acme.atlassian.net, without a user name or password.';
  return url;
}

function checkProjectKeys(values: readonly string[], fields: FieldErrors): string[] {
  const keys: string[] = [];
  const invalid: string[] = [];
  for (const value of values) {
    const key = value.trim().toUpperCase();
    if (key === '') continue;
    if (!PROJECT_KEY.test(key)) invalid.push(value.trim());
    else if (!keys.includes(key)) keys.push(key);
  }
  if (invalid.length > 0) {
    fields['jira.projectKeys'] =
      `Not a project key: ${invalid.join(', ')}. A key is 2 to 50 letters, digits or underscores and starts with a letter.`;
  }
  return keys;
}

/** The thresholds; with field errors (which stop the save), the defaults. */
function checkStaleness(values: SettingsUpdate['staleness'], fields: FieldErrors): StalenessSettings {
  const aging = parseDays(values.agingAfterDays);
  const stale = parseDays(values.staleAfterDays);
  const message = `Use a whole number of days from 1 to ${MAX_STALENESS_DAYS}.`;
  if (aging === null) fields['staleness.agingAfterDays'] = message;
  if (stale === null) fields['staleness.staleAfterDays'] = message;
  if (aging === null || stale === null) return { ...DEFAULT_STALENESS };
  if (aging >= stale) {
    fields['staleness.staleAfterDays'] = `Make it more than the ${aging} days after which a branch is aging.`;
    return { ...DEFAULT_STALENESS };
  }
  return { agingAfterDays: aging, staleAfterDays: stale };
}

/** The patterns in the order typed, blank ones and repeats dropped; one message names those that can't be used. */
function checkExcludedPaths(values: readonly string[], fields: FieldErrors): string[] {
  const patterns: string[] = [];
  const problems: string[] = [];
  for (const value of values) {
    const pattern = value.trim();
    const problem = patternProblem(pattern);
    if (problem) problems.push(`${pattern.length > 40 ? `${pattern.slice(0, 40)}…` : pattern} ${problem}`);
    else if (pattern !== '' && !patterns.includes(pattern)) patterns.push(pattern);
  }
  if (problems.length > 0) fields['stats.excludedPaths'] = `${problems.join('; ')}.`;
  else if (patterns.length > MAX_EXCLUDED_PATHS) fields['stats.excludedPaths'] = `Use at most ${MAX_EXCLUDED_PATHS} patterns.`;
  return patterns;
}

async function checkScanRoots(values: readonly string[], home: string, fields: FieldErrors): Promise<string[]> {
  const roots: string[] = [];
  const reals = new Set<string>();
  for (const [index, value] of values.entries()) {
    const root = trimSlashes(value.trim());
    const field = `scanRoots.${index}`;
    if (!isFullPath(root)) {
      fields[field] = 'Use a full path, such as ~/code or /work.';
      continue;
    }
    let real: string;
    try {
      real = await realpath(expandHome(root, home));
      if (!(await stat(real)).isDirectory()) {
        fields[field] = `${root} isn't a folder.`;
        continue;
      }
    } catch {
      fields[field] = `There is no folder ${root}.`;
      continue;
    }
    if (reals.has(real)) continue; // the same folder twice
    reals.add(real);
    roots.push(root);
  }
  return roots;
}

function parseForWriting(file: ConfigFile): Record<string, unknown> {
  if (file.text === null) return {};
  let config: unknown;
  try {
    config = JSON.parse(file.text);
  } catch {
    config = undefined;
  }
  if (!isObject(config)) {
    throw new HttpError(409, 'config_invalid', `${file.path} isn't a JSON object, so saving would lose it. Fix or remove it by hand first.`);
  }
  return config;
}

function setOrDelete(target: Record<string, unknown>, key: string, value: unknown): void {
  if (value === null) delete target[key];
  else target[key] = value;
}

async function writeConfig(file: ConfigFile, config: Record<string, unknown>): Promise<void> {
  try {
    await writeFileAtomic(file.path, `${JSON.stringify(config, null, 2)}\n`);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? String(error);
    throw new HttpError(500, 'config_unwritable', `Couldn't write ${file.path} (${code}).`);
  }
}
