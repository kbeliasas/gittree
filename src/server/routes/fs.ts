import { DirsQuery, DirsResponse } from '../../shared/api.ts';
import type { App } from '../app.ts';
import { suggestFolders } from '../fs/suggest.ts';

/** Folder suggestions while a path is typed into the switcher or Settings (names only, never files). */
export function fsRoutes(app: App, options: { home: string }): void {
  app.get('/api/fs/dirs', { schema: { querystring: DirsQuery, response: { 200: DirsResponse } } }, async (request) => ({
    dirs: await suggestFolders(request.query.path, options.home),
  }));
}
