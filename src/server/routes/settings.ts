import { ScanRootRequest, SettingsResponse, SettingsUpdate } from '../../shared/api.ts';
import type { App } from '../app.ts';
import type { RepoRegistry } from '../repos/registry.ts';
import { readSettings } from '../settings/settings.ts';
import { addScanRoot, saveSettings } from '../settings/update.ts';

/**
 * config.json: read on every request (it can be edited by hand), written by the Settings view's
 * Save and by "Add as scan root". Changed scan roots are scanned again.
 */
export function settingsRoutes(app: App, options: { configDir: string; registry: RepoRegistry }): void {
  const { configDir, registry } = options;

  app.get('/api/settings', { schema: { response: { 200: SettingsResponse } } }, async () => readSettings(configDir));

  app.put('/api/settings', { schema: { body: SettingsUpdate, response: { 200: SettingsResponse } } }, async (request) => {
    const before = (await readSettings(configDir)).scanRoots;
    const saved = await saveSettings(configDir, request.body, registry.home);
    if (saved.scanRoots.join('\0') !== before.join('\0')) registry.scanner?.invalidate();
    return saved;
  });

  app.post('/api/settings/scan-roots', { schema: { body: ScanRootRequest, response: { 200: SettingsResponse } } }, async (request) => {
    const saved = await addScanRoot(configDir, request.body.path, registry.home);
    await registry.scanner?.rescan(); // what the page shows next lists the new root's repositories
    return saved;
  });
}
