import type { FileHistoryPayload, WebLink } from '../../../shared/api.ts';
import { pathTerm } from '../palette/terms.ts';

/** The page of a file or folder at a commit on the hosting service (PLAN §8: links only, no API calls). */
export function webUrlFor(web: WebLink, sha: string, path: string, folder: boolean): string {
  const template = folder ? web.folderUrl : web.fileUrl;
  const parts = path.split('/').map(encodeURIComponent).join('/');
  return template.replaceAll('{sha}', sha).replaceAll('{path:query}', encodeURIComponent(path)).replaceAll('{path}', parts);
}

/** Every name the file had in its listed history, newest first; a folder is just itself. */
export function namesOf(history: Pick<FileHistoryPayload, 'path' | 'commits'>): string[] {
  const names = new Set<string>();
  for (const commit of history.commits) {
    names.add(commit.path);
    if (commit.oldPath !== undefined) names.add(commit.oldPath);
  }
  if (names.size === 0) names.add(history.path);
  return [...names];
}

/**
 * The History search for a file's commits (the user's pick for M6): a `path:` term per name it had,
 * which match either way. It also lights up other branches' changes to those paths.
 */
export function historyQueryFor(history: Pick<FileHistoryPayload, 'path' | 'commits'>): string {
  return namesOf(history).map(pathTerm).join(' ');
}

/** "src/api" for "src/api/login.ts"; "" at the top. */
export function parentFolder(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? '' : path.slice(0, slash);
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** Whether `path` is `folder` itself or inside it. */
export function isInside(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder}/`);
}
