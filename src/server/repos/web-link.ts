import type { WebLink } from '../../shared/api.ts';
import { trimSlashes } from '../../shared/paths.ts';

/**
 * Where the repository's commits and branches can be viewed on the web, from the URL of
 * `origin` (or else `upstream`, or else the first remote; see readRemoteUrls).
 * Only a link is built; no hosting API is called (PLAN §2: hosting APIs are out of v1).
 */
export function pickWebLink(remotes: ReadonlyMap<string, string>): WebLink | null {
  const remote = ['origin', 'upstream'].find((name) => remotes.has(name)) ?? remotes.keys().next().value;
  const link = remote === undefined ? null : webLinkFor(remotes.get(remote)!);
  return link && { ...link, remote: remote! };
}

type HostLinks = Omit<WebLink, 'remote'>;

interface Location {
  /** https, or http when the remote itself uses plain http. */
  scheme: 'https' | 'http';
  /** Host name, plus the port for http(s) remotes (SSH ports aren't web ports). */
  host: string;
  /** Repository path without leading slash and `.git`. */
  path: string;
}

/** Builds the commit, branch, file and folder page templates for a remote URL, or null for local paths and unknown hosts. */
export function webLinkFor(remoteUrl: string): HostLinks | null {
  const location = parseRemote(remoteUrl);
  if (!location) return null;
  const { scheme, path } = location;
  const host = location.host.toLowerCase();
  const base = `${scheme}://${location.host}`;
  const name = host.split(':', 1)[0]!;

  if (name === 'ssh.dev.azure.com' || name === 'vs-ssh.visualstudio.com') {
    // v3/<org>/<project>/<repo>
    const [version, org, project, repoName] = path.split('/');
    if (version !== 'v3' || !org || !project || !repoName) return null;
    return azureDevOps(`https://dev.azure.com/${org}/${project}/_git/${repoName}`);
  }
  if (path.includes('/_git/')) return azureDevOps(`${base}/${path}`);
  const repoUrl = `${base}/${path}`;
  if (name === 'bitbucket.org') {
    const src = `${repoUrl}/src/{sha}/{path}`;
    return {
      host: 'Bitbucket',
      commitUrl: `${repoUrl}/commits/{sha}`,
      branchUrl: `${repoUrl}/branch/{branch}`,
      fileUrl: src,
      folderUrl: src,
      lineAnchor: '#lines-{start}',
      rangeAnchor: '#lines-{start}:{end}',
    };
  }
  if (name.includes('bitbucket')) return bitbucketServer(base, path);
  if (name.includes('github')) {
    return {
      host: 'GitHub',
      commitUrl: `${repoUrl}/commit/{sha}`,
      branchUrl: `${repoUrl}/tree/{branch}`,
      fileUrl: `${repoUrl}/blob/{sha}/{path}`,
      folderUrl: `${repoUrl}/tree/{sha}/{path}`,
      // plain=1: rendered files (Markdown, …) show their source, which has the line anchors.
      lineAnchor: '?plain=1#L{start}',
      rangeAnchor: '?plain=1#L{start}-L{end}',
    };
  }
  if (name.includes('gitlab')) {
    return {
      host: 'GitLab',
      commitUrl: `${repoUrl}/-/commit/{sha}`,
      branchUrl: `${repoUrl}/-/tree/{branch}`,
      fileUrl: `${repoUrl}/-/blob/{sha}/{path}`,
      folderUrl: `${repoUrl}/-/tree/{sha}/{path}`,
      lineAnchor: '?plain=1#L{start}',
      rangeAnchor: '?plain=1#L{start}-{end}',
    };
  }
  if (name === 'codeberg.org' || name.includes('gitea') || name.includes('forgejo')) {
    const src = `${repoUrl}/src/commit/{sha}/{path}`;
    return {
      host: name === 'codeberg.org' ? 'Codeberg' : 'Gitea',
      commitUrl: `${repoUrl}/commit/{sha}`,
      branchUrl: `${repoUrl}/src/branch/{branch}`,
      fileUrl: src,
      folderUrl: src,
      lineAnchor: '#L{start}',
      rangeAnchor: '#L{start}-L{end}',
    };
  }
  if (name === 'git.sr.ht') {
    const item = `${repoUrl}/tree/{sha}/item/{path}`;
    return {
      host: 'SourceHut',
      commitUrl: `${repoUrl}/commit/{sha}`,
      branchUrl: `${repoUrl}/tree/{branch}`,
      fileUrl: item,
      folderUrl: item,
      // Single lines only: a range points at its first line.
      lineAnchor: '#L{start}',
      rangeAnchor: '#L{start}',
    };
  }
  return null;
}

/** Azure DevOps: files and folders are both a `path` query on the repository's page. */
function azureDevOps(repoUrl: string): HostLinks {
  const item = `${repoUrl}?path=%2F{path:query}&version=GC{sha}`;
  // As Azure DevOps selects lines itself: from the first line's start to the start of the line after the last.
  const select = (end: string) => `&line={start}&lineEnd=${end}&lineStartColumn=1&lineEndColumn=1&lineStyle=plain&_a=contents`;
  return {
    host: 'Azure DevOps',
    commitUrl: `${repoUrl}/commit/{sha}`,
    branchUrl: `${repoUrl}?version=GB{branch:query}`,
    fileUrl: item,
    folderUrl: item,
    lineAnchor: select('{after}'),
    rangeAnchor: select('{after}'),
  };
}

/** Bitbucket Server / Data Center: `scm/<project>/<repo>` (HTTP) or `<project>/<repo>` (SSH). */
function bitbucketServer(base: string, path: string): HostLinks | null {
  const parts = path.split('/');
  if (parts[0] === 'scm') parts.shift();
  const [owner, repoName] = parts;
  if (!owner || !repoName || parts.length !== 2) return null;
  const repoUrl = owner.startsWith('~')
    ? `${base}/users/${owner.slice(1)}/repos/${repoName}`
    : `${base}/projects/${owner.toUpperCase()}/repos/${repoName}`;
  const browse = `${repoUrl}/browse/{path}?at={sha}`;
  return {
    host: 'Bitbucket',
    commitUrl: `${repoUrl}/commits/{sha}`,
    branchUrl: `${repoUrl}/browse?at=refs%2Fheads%2F{branch:query}`,
    fileUrl: browse,
    folderUrl: browse,
    lineAnchor: '#{start}',
    rangeAnchor: '#{start}-{end}',
  };
}

function parseRemote(remoteUrl: string): Location | null {
  const url = remoteUrl.trim();
  if (url === '') return null;

  // scp-like: [user@]host:path (no scheme; a slash before the colon makes it a local path).
  const scp = /^(?:[^@/]+@)?([^:/]+):(?!\/\/)(.+)$/.exec(url);
  if (scp && !url.includes('://')) {
    const host = scp[1]!;
    if (!host.includes('.') && host !== 'localhost') return null; // "C:\…" or a bare alias from ~/.ssh/config
    return location('https', host, scp[2]!);
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const scheme = parsed.protocol.slice(0, -1);
  if (!['https', 'http', 'ssh', 'git', 'git+ssh', 'ssh+git'].includes(scheme) || parsed.hostname === '') return null;
  // User names and tokens in the URL never make it into a link; only web ports are kept.
  const web = scheme === 'http' || scheme === 'https';
  const host = web && parsed.port !== '' ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
  return location(scheme === 'http' ? 'http' : 'https', host, parsed.pathname); // still percent-encoded, as a link needs it
}

function location(scheme: Location['scheme'], host: string, rawPath: string): Location | null {
  if (!/^[a-z0-9.-]+(?::\d{1,5})?$/i.test(host)) return null; // only plain host names make it into a link
  const path = trimSlashes(rawPath.replace(/^\/+/, '')).replace(/\.git$/, '');
  if (path === '' || path.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')) return null;
  return { scheme, host, path };
}
