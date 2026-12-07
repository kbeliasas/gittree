import { z } from 'zod';

import { isRepoPath } from './paths.ts';

// Request and response shapes shared by the server (validation and
// serialization) and the web client (parsing). Each schema doubles as a type.

export const ApiErrorBody = z.object({
  error: z.string(),
  message: z.string(),
  /** Per-field messages for a form, by field ("jira.baseUrl", "scanRoots.1"). */
  fields: z.record(z.string(), z.string()).optional(),
  /** `repo_missing`: where the repository was. */
  path: z.string().optional(),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBody>;

export const HealthResponse = z.object({
  ok: z.literal(true),
  version: z.string(),
  git: z.object({ version: z.string() }),
});
export type HealthResponse = z.infer<typeof HealthResponse>;

/** Short hash of a repository's absolute path. The client sends raw paths only to open one. */
export const RepoId = z.string().regex(/^[0-9a-f]{12}$/, 'expected a 12-character repository id');

export const RepoSummary = z.object({
  id: RepoId,
  name: z.string(),
  path: z.string(),
  bare: z.boolean(),
});
export type RepoSummary = z.infer<typeof RepoSummary>;

// ---------------------------------------------------------------------------
// Repositories: recents, scan roots, opening a path (PLAN §8)

/** Recent repositories kept (PLAN §8). */
export const RECENT_LIMIT = 20;
/** How many folders below a scan root repositories are looked for. */
export const SCAN_DEPTH = 4;
export const MAX_SCAN_ROOTS = 20;

/** A repository in the switcher and on the home page. */
export const RepoListEntry = z.object({
  id: RepoId,
  name: z.string(),
  path: z.string(),
  /** When it was last opened in gittree (unix seconds); null: found by the scan, never opened. */
  openedAt: z.number().int().nullable(),
  /** The folder isn't there (moved or deleted, or on a disk that isn't mounted). */
  missing: z.boolean(),
});
export type RepoListEntry = z.infer<typeof RepoListEntry>;

export const ScanRootStatus = z.object({
  /** As written in Settings (may start with `~`). */
  path: z.string(),
  /** Repositories found under it. */
  found: z.number().int().nonnegative(),
  /** Why it couldn't be scanned, or not completely ("not found"); null: fine. */
  problem: z.string().nullable(),
});
export type ScanRootStatus = z.infer<typeof ScanRootStatus>;

export const ReposResponse = z.object({
  /** The home folder: paths under it are shown as `~/…`. */
  home: z.string(),
  /** Opened in gittree, newest first (at most RECENT_LIMIT). */
  recent: z.array(RepoListEntry),
  /** Found under the scan roots and not recent, by name. */
  found: z.array(RepoListEntry),
  scan: z.object({
    /** When the scan roots were last scanned (unix seconds); null: not yet. */
    scannedAt: z.number().int().nullable(),
    roots: z.array(ScanRootStatus),
  }),
});
export type ReposResponse = z.infer<typeof ReposResponse>;

/** A path typed into the switcher (`~` allowed): a repository, or a folder that may hold some. */
export const OpenRequest = z.object({ path: z.string().trim().min(1).max(4096) });
export type OpenRequest = z.infer<typeof OpenRequest>;

export const OpenResponse = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('repo'), repo: RepoSummary }),
  z.object({
    kind: z.literal('folder'),
    /** The folder's real path. */
    path: z.string(),
    /** Repositories under it (SCAN_DEPTH levels deep); null: not looked for (the home folder or a disk's root). */
    found: z.number().int().nonnegative().nullable(),
    /** It is a scan root already. */
    scanRoot: z.boolean(),
  }),
]);
export type OpenResponse = z.infer<typeof OpenResponse>;

/** Folder suggestions for a partly typed path. */
export const DirsQuery = z.object({ path: z.string().max(4096) });
export type DirsQuery = z.infer<typeof DirsQuery>;

export const DirSuggestion = z.object({
  name: z.string(),
  /** The path field's text when it is picked (a leading `~` stays). */
  path: z.string(),
  /** A git repository: picking it opens it. */
  repo: z.boolean(),
});
export type DirSuggestion = z.infer<typeof DirSuggestion>;

export const DirsResponse = z.object({ dirs: z.array(DirSuggestion) });
export type DirsResponse = z.infer<typeof DirsResponse>;

/** Full commit hash: 40 hex characters (SHA-1 repositories) or 64 (SHA-256). */
export const Sha = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, 'expected a full commit hash');

export const HeadInfo = z.object({
  /** null: no commits yet (unborn HEAD). */
  sha: Sha.nullable(),
  /** null: detached HEAD. */
  branch: z.string().nullable(),
});
export type HeadInfo = z.infer<typeof HeadInfo>;

/** Where the repository's commits and branches can be viewed on the web, derived from a remote's URL (no API calls). */
export const WebLink = z.object({
  /** "GitHub", "GitLab", "Bitbucket", "Azure DevOps". */
  host: z.string(),
  /** A commit's page; `{sha}` stands for the full hash. */
  commitUrl: z.string(),
  /**
   * A branch's page; `{branch}` stands for its name on the remote with each `/`-separated part
   * URL-encoded, `{branch:query}` for the whole name URL-encoded.
   */
  branchUrl: z.string(),
  /**
   * A file at a commit, and a folder at a commit: `{sha}` stands for the full hash, `{path}` for the
   * path with each `/`-separated part URL-encoded, `{path:query}` for the whole path URL-encoded.
   */
  fileUrl: z.string(),
  folderUrl: z.string(),
  /**
   * Appended to a fileUrl to point at one line (`lineAnchor`) or a range (`rangeAnchor`): `{start}`
   * and `{end}` stand for the first and last line, `{after}` for the line after the last.
   */
  lineAnchor: z.string(),
  rangeAnchor: z.string(),
  /** The remote whose URL the links come from: its branches are the ones on that host. */
  remote: z.string(),
});
export type WebLink = z.infer<typeof WebLink>;

export const RepoInfo = RepoSummary.extend({
  shallow: z.boolean(),
  head: HeadInfo,
  /** Commits reachable from branches, remote branches, tags and HEAD. */
  commitCount: z.number().int().nonnegative(),
  /** From `origin` (or the first remote), when it is a known hosting service. */
  web: WebLink.nullable(),
  /** Names of the configured remotes, sorted; Fetch needs at least one. */
  remotes: z.array(z.string()),
  /** When the repository was last fetched (FETCH_HEAD's modification time, unix seconds); null: never. */
  fetchedAt: z.number().int().nullable(),
});
export type RepoInfo = z.infer<typeof RepoInfo>;

/** The refs snapshot alone (PLAN §5): the page compares it with its graph's to notice that the history changed. */
export const SnapshotPayload = z.object({ snapshot: z.string() });
export type SnapshotPayload = z.infer<typeof SnapshotPayload>;

// ---------------------------------------------------------------------------
// Settings: config.json, edited in the Settings view (or by hand)

export const JiraSettings = z.object({
  /** e.g. https://acme.atlassian.net. Keys link to `<baseUrl>/browse/KEY-1`; null: keys aren't links. */
  baseUrl: z.string().nullable(),
  /** Known project keys ("SHOP"); empty: a generic KEY-123 pattern with a deny-list. */
  projectKeys: z.array(z.string()),
});
export type JiraSettings = z.infer<typeof JiraSettings>;

/**
 * PLAN §8 staleness, for the Branches view: a branch is active until `agingAfterDays` days without
 * commits, then aging, and stale after `staleAfterDays`.
 */
export const StalenessSettings = z.object({
  agingAfterDays: z.number().int().positive(),
  staleAfterDays: z.number().int().positive(),
});
export type StalenessSettings = z.infer<typeof StalenessSettings>;

/** PLAN §14 defaults: active < 30 days, aging 30–90, stale > 90. */
export const DEFAULT_STALENESS: StalenessSettings = { agingAfterDays: 30, staleAfterDays: 90 };
/** Ten years: longer thresholds make no difference. */
export const MAX_STALENESS_DAYS = 3650;

/**
 * PLAN §8 Stats: paths whose changes stats leave out, as patterns much like .gitignore's. A name
 * (`*.lock`) matches files and folders anywhere, a trailing slash (`dist/`) folders only, a slash
 * elsewhere (`/docs/api/`, `src/*.gen.ts`) anchors the pattern at the repository's top; `*` and
 * `?` stay within a name, `**` spans folders.
 */
export const StatsSettings = z.object({ excludedPaths: z.array(z.string()) });
export type StatsSettings = z.infer<typeof StatsSettings>;

/** PLAN §14: lockfiles, build output, vendored code, minified files and source maps. */
export const DEFAULT_EXCLUDED_PATHS: readonly string[] = [
  '*.lock',
  '*-lock.json',
  '*-lock.yaml',
  '*.lockb',
  '*.lockfile',
  'go.sum',
  'npm-shrinkwrap.json',
  'packages.lock.json',
  'Package.resolved',
  'dist/',
  'build/',
  'vendor/',
  '*.min.*',
  '*.map',
];
export const MAX_EXCLUDED_PATHS = 100;
export const MAX_EXCLUDED_PATH_LENGTH = 200;

export const SettingsResponse = z.object({
  /** The config file. */
  path: z.string(),
  /** The file's content as read; a save sends it back, so edits made by hand meanwhile aren't overwritten. */
  revision: z.string(),
  jira: JiraSettings,
  /** Folders searched for repositories, as written (`~` allowed). */
  scanRoots: z.array(z.string()),
  staleness: StalenessSettings,
  /** DEFAULT_EXCLUDED_PATHS unless the file names others (an empty list excludes nothing). */
  stats: StatsSettings,
  /** What couldn't be used (unreadable JSON, invalid values); everything else still applies. */
  problems: z.array(z.string()),
});
export type SettingsResponse = z.infer<typeof SettingsResponse>;

/** The Settings view's Save: everything it edits. Other keys in config.json are kept. */
export const SettingsUpdate = z.object({
  revision: z.string().max(100),
  jira: z.object({
    /** '' or null: keys aren't links. */
    baseUrl: z.string().max(2000).nullable(),
    projectKeys: z.array(z.string().max(100)).max(100),
  }),
  scanRoots: z.array(z.string().max(4096)).max(MAX_SCAN_ROOTS),
  /** Days, as typed: checked on the server, which says what is wrong with each. */
  staleness: z.object({
    agingAfterDays: z.union([z.number(), z.string().max(20)]),
    staleAfterDays: z.union([z.number(), z.string().max(20)]),
  }),
  /** Patterns as typed, one per entry (blank ones are dropped); the server says which it can't use. */
  stats: z.object({ excludedPaths: z.array(z.string().max(4096)).max(1000) }),
});
export type SettingsUpdate = z.infer<typeof SettingsUpdate>;

/** Adds one scan root (the switcher's offer for a folder that holds repositories). */
export const ScanRootRequest = z.object({ path: z.string().trim().min(1).max(4096) });
export type ScanRootRequest = z.infer<typeof ScanRootRequest>;

// ---------------------------------------------------------------------------
// History graph

export const GraphOrder = z.enum(['date', 'topo']);
export type GraphOrder = z.infer<typeof GraphOrder>;

/** Commits per graph page. PLAN targets repositories below this size, so one page is the norm. */
export const GRAPH_PAGE_SIZE = 10_000;
export const GRAPH_MAX_PAGE_SIZE = 50_000;

export const GraphQuery = z.object({
  order: GraphOrder.default('date'),
  limit: z.coerce.number().int().min(1).max(GRAPH_MAX_PAGE_SIZE).default(GRAPH_PAGE_SIZE),
  /** `page.next` from the previous page. */
  cursor: z.string().max(100).optional(),
});
export type GraphQuery = z.infer<typeof GraphQuery>;

export const GraphCommit = z.object({
  sha: Sha,
  /**
   * First parent first. A number is an index into the graph's commits (counting
   * from the first page); a hash is a parent that is on a later page.
   */
  parents: z.array(z.union([z.number().int().nonnegative(), Sha])),
  /** Shallow clone: this commit's parents aren't in the repository. */
  boundary: z.literal(true).optional(),
  /** Index into this page's `authors`. */
  author: z.number().int().nonnegative(),
  /** Unix seconds. */
  authorTime: z.number().int(),
  commitTime: z.number().int(),
  subject: z.string(),
});
export type GraphCommit = z.infer<typeof GraphCommit>;

export const RefKind = z.enum(['local', 'remote', 'tag']);
export type RefKind = z.infer<typeof RefKind>;

export const GraphRef = z.object({
  /** Short name: "main", "origin/main", "v1.2.0". */
  name: z.string(),
  kind: RefKind,
  /** Index into the graph's commits. Annotated tags are peeled to their commit. */
  commit: z.number().int().nonnegative(),
  /** Branches only: the branch this one tracks, e.g. "origin/main". */
  upstream: z.string().optional(),
  /** The upstream branch is gone from the remote (noticed by a pruning fetch). */
  upstreamGone: z.literal(true).optional(),
});
export type GraphRef = z.infer<typeof GraphRef>;

export const GraphPayload = z.object({
  /** Hash of every ref and HEAD: changes whenever the history could look different. */
  snapshot: z.string(),
  order: GraphOrder,
  head: HeadInfo,
  /** A local or remote branch name (as in `refs`), or null when the repository has no branches. */
  defaultBranch: z.string().nullable(),
  authors: z.array(z.object({ name: z.string(), email: z.string() })),
  /** Newest first, in `order`; parents always come after their children. */
  commits: z.array(GraphCommit),
  /** Refs that point at commits on this page. */
  refs: z.array(GraphRef),
  page: z.object({
    /** Index of this page's first commit in the whole graph. */
    offset: z.number().int().nonnegative(),
    /** Commits in the whole graph. */
    total: z.number().int().nonnegative(),
    /** Cursor for the next page; null on the last page. */
    next: z.string().nullable(),
  }),
});
export type GraphPayload = z.infer<typeof GraphPayload>;

/** The same walk as the graph's first page: `order` and `limit` pick the same commits. */
export const MessagesQuery = z.object({
  order: GraphOrder.default('date'),
  limit: z.coerce.number().int().min(1).max(GRAPH_MAX_PAGE_SIZE).default(GRAPH_PAGE_SIZE),
});
export type MessagesQuery = z.infer<typeof MessagesQuery>;

/** Full commit messages for search (PLAN §8); subjects already come with the graph. */
export const MessagesPayload = z.object({
  /** The refs snapshot the walk started from, as in GraphPayload. */
  snapshot: z.string(),
  /** Message bodies, everything after the subject, of the commits that have one, by full hash. */
  bodies: z.record(Sha, z.string()),
});
export type MessagesPayload = z.infer<typeof MessagesPayload>;

// ---------------------------------------------------------------------------
// Branches view (PLAN §8): merges the commit graph can't show

/** Which base branch to check against: a branch's name as in the graph's refs; the default branch when absent. */
export const BranchChecksQuery = z.object({
  base: z.string().min(1).max(1000).optional(),
  /** Local or remote, when a local branch has the same name as a remote one. */
  kind: z.enum(['local', 'remote']).optional(),
});
export type BranchChecksQuery = z.infer<typeof BranchChecksQuery>;

const CheckedBranch = z.object({
  /** "feature/x", "origin/feature/x". */
  name: z.string(),
  kind: z.enum(['local', 'remote']),
  /** The commit that was checked: a result applies only while the branch still points there. */
  tip: Sha,
});

/**
 * A branch the base branch doesn't reach, checked for merges that left no trace in the graph:
 * rebased or cherry-picked copies of its commits (`git cherry`), and a squash merge (one base
 * commit with the same change as the whole branch, by `git patch-id`).
 */
export const BranchCheck = z.discriminatedUnion('state', [
  CheckedBranch.extend({
    state: z.literal('checked'),
    /** The branch's own commits, merges left out. */
    commits: z.number().int().nonnegative(),
    /** Of those, how many have a copy with the same change in the base branch. */
    equivalent: z.number().int().nonnegative(),
    /** Whether the branch changes anything since it forked; false: its commits add nothing. */
    changes: z.boolean(),
    /** The base commit with the same change as the whole branch: where it was squash-merged. */
    squashedIn: Sha.optional(),
  }),
  /** A partial clone without the file contents the checks need (git isn't let to download them). */
  CheckedBranch.extend({ state: z.literal('contents_missing') }),
  CheckedBranch.extend({ state: z.literal('failed'), message: z.string() }),
]);
export type BranchCheck = z.infer<typeof BranchCheck>;

export const BranchChecksPayload = z.object({
  /** The refs snapshot the checks ran on. */
  snapshot: z.string(),
  /** The base branch; null when the repository has no branches. */
  base: z.string().nullable(),
  /** What the checks compared with: the base branch, or its remote twin when that has everything the base has and more. */
  against: z.string().nullable(),
  /** Every branch the base branch (or its twin) doesn't reach. */
  branches: z.array(BranchCheck),
});
export type BranchChecksPayload = z.infer<typeof BranchChecksPayload>;

// ---------------------------------------------------------------------------
// Server search (PLAN §8: path:, content:, regex:)

export const SearchKind = z.enum(['path', 'content', 'regex']);
export type SearchKind = z.infer<typeof SearchKind>;

export const SearchQuery = MessagesQuery.extend({
  kind: SearchKind,
  /** A path or git glob, an exact text, or a POSIX extended regular expression. */
  value: z
    .string()
    .min(1)
    .max(1000)
    .refine((value) => !value.includes('\0'), 'must not contain NUL'),
  /** `i`: ignore case (regex only). */
  flags: z.enum(['', 'i']).default(''),
});
export type SearchQuery = z.infer<typeof SearchQuery>;

/**
 * One line of the search's NDJSON stream. Progress events carry the commits
 * matched since the previous one; the stream ends with `done` or `error`.
 */
export const SearchEvent = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('progress'),
    /** Commits searched so far, of `total`: the graph page's commits. */
    searched: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
    matches: z.array(Sha),
  }),
  z.object({ type: z.literal('done'), searched: z.number().int().nonnegative(), total: z.number().int().nonnegative() }),
  z.object({ type: z.literal('error'), error: z.string(), message: z.string() }),
]);
export type SearchEvent = z.infer<typeof SearchEvent>;

// ---------------------------------------------------------------------------
// Fetch (PLAN §8: `git fetch --all --prune`, the one write)

/** Longest a fetch may run before gittree stops it. */
export const FETCH_TIMEOUT_SECONDS = 60;

/** A ref the fetch created, moved or deleted (pruned). Annotated tags are peeled to their commit. */
export const RefChange = z.object({
  /** Short name: "origin/main", "v1.2.0". */
  name: z.string(),
  kind: RefKind,
  /** The commit before the fetch; absent: the ref is new. */
  from: Sha.optional(),
  /** The commit after the fetch; absent: the ref was deleted. */
  to: Sha.optional(),
});
export type RefChange = z.infer<typeof RefChange>;

/**
 * One line of the fetch's NDJSON stream: progress while git works, then `done` or `error`. The
 * client stops a fetch by going away; git is killed then, and nothing more is sent.
 */
export const FetchEvent = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('progress'),
    /** The remote being fetched, when the repository has several (git names each in turn). */
    remote: z.string().nullable(),
    /** What git is doing, in its words: "Connecting", "Counting objects", "Receiving objects", … */
    phase: z.string(),
    percent: z.number().int().min(0).max(100).nullable(),
  }),
  z.object({
    type: z.literal('done'),
    /** FETCH_HEAD's new modification time (unix seconds). */
    fetchedAt: z.number().int().nullable(),
    changes: z.array(RefChange),
  }),
  z.object({
    type: z.literal('error'),
    error: z.string(),
    message: z.string(),
    /** What to do about it, e.g. for authentication problems gittree can't solve (it never prompts). */
    hint: z.string().optional(),
    /** Refs that did change: with several remotes, the others may have been fetched before one failed. */
    changes: z.array(RefChange),
  }),
]);
export type FetchEvent = z.infer<typeof FetchEvent>;

export const TreeQuery = z.object({ at: Sha });
export type TreeQuery = z.infer<typeof TreeQuery>;

/** Every file at a commit (PLAN §6 "Files at a commit"); `path:` suggestions use HEAD's. */
export const TreePayload = z.object({
  at: Sha,
  /** Paths of files (symlinks and submodules included), sorted the way git sorts them. */
  paths: z.array(z.string()),
});
export type TreePayload = z.infer<typeof TreePayload>;

// ---------------------------------------------------------------------------
// Commit details and diffs

/** Octopus merges rarely have more than a handful of parents; git itself allows many. */
export const MAX_PARENTS = 64;

/**
 * What a commit is compared with: a parent (1 = first) or `cc`, a merge's
 * conflict resolutions (git's `--cc`: only hunks that differ from every parent).
 * In a query string it is `parent=2` or `parent=cc`.
 */
export const CompareWith = z.union([z.literal('cc'), z.coerce.number().int().min(1).max(MAX_PARENTS)]);
export type CompareWith = z.infer<typeof CompareWith>;

export const CommitQuery = z.object({ parent: CompareWith.default(1) });
export type CommitQuery = z.infer<typeof CommitQuery>;

export const Signature = z.object({
  name: z.string(),
  email: z.string(),
  /** Unix seconds. */
  time: z.number().int(),
  /** The signer's UTC offset in minutes, e.g. 120 for +0200. */
  tz: z.number().int(),
});
export type Signature = z.infer<typeof Signature>;

export const FileStatus = z.enum(['added', 'modified', 'deleted', 'renamed', 'copied', 'typechange', 'unmerged', 'unknown']);
export type FileStatus = z.infer<typeof FileStatus>;

export const ChangedFile = z.object({
  /** Path in the commit (for deletions: where the file was). */
  path: z.string(),
  /** Renames and copies: where the file came from. */
  oldPath: z.string().optional(),
  status: FileStatus,
  /** Renames and copies: similarity in percent. */
  similarity: z.number().int().min(0).max(100).optional(),
  /** Lines added and removed; null for binary files, in conflict-resolution lists and without contents (`contentsMissing`). */
  additions: z.number().int().nonnegative().nullable(),
  deletions: z.number().int().nonnegative().nullable(),
  binary: z.literal(true).optional(),
  /** Octal modes ("100644", "100755", "120000" symlink, "160000" submodule); "000000" where the file is absent. */
  oldMode: z.string(),
  newMode: z.string(),
  /** Bytes; absent where the file is absent and for submodules. */
  oldSize: z.number().int().nonnegative().optional(),
  newSize: z.number().int().nonnegative().optional(),
});
export type ChangedFile = z.infer<typeof ChangedFile>;

export const CommitDetails = z.object({
  sha: Sha,
  /** Full hashes, first parent first. Empty for root commits and shallow-clone boundaries. */
  parents: z.array(Sha),
  /** Shallow clone: the parents aren't in the repository. */
  boundary: z.literal(true).optional(),
  author: Signature,
  committer: Signature,
  /** Subject, blank line, body — as written, after re-encoding to UTF-8. */
  message: z.string(),
  /** The changed files; null when they can't be computed (a shallow clone's boundary commit). */
  compare: z
    .object({
      /** A parent number, `cc` (conflict resolutions) or `root` (a root commit: everything is new). */
      with: z.union([z.number().int().min(1), z.literal('cc'), z.literal('root')]),
      files: z.array(ChangedFile),
      /**
       * A partial clone lacks file contents this comparison needs, and gittree doesn't download them:
       * the files have no line counts, and renames show as a deletion plus an addition.
       */
      contentsMissing: z.literal(true).optional(),
    })
    .nullable(),
});
export type CommitDetails = z.infer<typeof CommitDetails>;

export const DiffQuery = z.object({
  sha: Sha,
  parent: CompareWith.default(1),
  /** A path from the commit's file list (`ChangedFile.path`). */
  path: z.string().min(1).max(4096),
  /** `1`: ignore whitespace (`git diff -w`). */
  ws: z.enum(['0', '1']).default('0'),
});
export type DiffQuery = z.infer<typeof DiffQuery>;

const LineRange = z.object({ start: z.number().int().nonnegative(), count: z.number().int().nonnegative() });

export const DiffHunk = z.object({
  /** The range in each parent: one for ordinary diffs, one per parent for combined diffs. */
  old: z.array(LineRange).min(1),
  new: LineRange,
  /** Text after the closing @@, usually the enclosing function. */
  heading: z.string(),
  /**
   * Lines with their markers: one column per parent ('+', '-' or ' '), then the text.
   * A line starting with '\' says the line before it has no final newline.
   */
  lines: z.array(z.string()),
});
export type DiffHunk = z.infer<typeof DiffHunk>;

export const FileDiff = z.object({
  path: z.string(),
  oldPath: z.string().optional(),
  status: FileStatus,
  binary: z.literal(true).optional(),
  /** The hunks hold the whole file; the viewer folds unchanged lines and can unfold them without asking again. */
  fullContext: z.boolean(),
  /** Marker columns per line: 1, or the number of parents in a combined (`cc`) diff. */
  columns: z.number().int().min(1),
  hunks: z.array(DiffHunk),
});
export type FileDiff = z.infer<typeof FileDiff>;

/** Diffs with more changed lines than this wait for a "Load diff" click (PLAN §8: large diffs collapsed). */
export const DIFF_AUTOLOAD_MAX_LINES = 2_000;

// ---------------------------------------------------------------------------
// Files view (PLAN §8 "File history & blame")

/** A file or folder in the repository, as git lists it: `src/api/login.ts`, no leading or trailing slash. */
export const RepoPath = z.string().min(1).max(4096).refine(isRepoPath, 'expected a path inside the repository, like src/app.ts');

export const FileHistoryQuery = z.object({
  path: RepoPath,
  /** The revision whose history is shown: the commits that changed the path up to it. */
  at: Sha,
});
export type FileHistoryQuery = z.infer<typeof FileHistoryQuery>;

/** What a path is at a revision; `missing`: not there (deleted, or not yet added). */
export const PathKind = z.enum(['file', 'symlink', 'submodule', 'folder', 'missing']);
export type PathKind = z.infer<typeof PathKind>;

/** The newest commits that changed a path are listed, up to this many. */
export const FILE_HISTORY_LIMIT = 10_000;

/** One commit of a file's or folder's history, and how it changed the path. */
export const FileHistoryCommit = z.object({
  sha: Sha,
  /** Full hashes, first parent first. */
  parents: z.array(Sha),
  /** After `.mailmap`. */
  author: z.object({ name: z.string(), email: z.string() }),
  /** Unix seconds. */
  authorTime: z.number().int(),
  subject: z.string(),
  /** A file's name in this commit (it changes at renames); for a folder, the folder. */
  path: z.string(),
  /**
   * A file's change, compared with the first parent; a merge is listed only when the file differs
   * from every parent (as with the `path:` search). Absent for folders.
   */
  status: FileStatus.optional(),
  /** Renames and copies: the file's name before. */
  oldPath: z.string().optional(),
  similarity: z.number().int().min(0).max(100).optional(),
  /** Folders: how many files inside changed. */
  files: z.number().int().positive().optional(),
  /** Lines added and removed (a merge: compared with the first parent); null for binary files and without contents. */
  additions: z.number().int().nonnegative().nullable(),
  deletions: z.number().int().nonnegative().nullable(),
  binary: z.literal(true).optional(),
});
export type FileHistoryCommit = z.infer<typeof FileHistoryCommit>;

export const FileHistoryPayload = z.object({
  at: Sha,
  path: z.string(),
  kind: PathKind,
  /** Newest first: `git log --follow` order for files, so renames are followed. */
  commits: z.array(FileHistoryCommit),
  /** Whether renames were followed: files only, and not in a partial clone without the contents. */
  followed: z.boolean(),
  /**
   * A partial clone lacks file contents the history needs, and gittree doesn't download them: no
   * line counts, renames not followed.
   */
  contentsMissing: z.literal(true).optional(),
  /** More than FILE_HISTORY_LIMIT commits changed the path; the oldest aren't listed. */
  truncated: z.literal(true).optional(),
});
export type FileHistoryPayload = z.infer<typeof FileHistoryPayload>;

// ---------------------------------------------------------------------------
// Blame and line history (PLAN §8 "File history & blame", M6 part 2)

/** Bigger files aren't blamed: git would take long, and the result would say little. */
export const MAX_BLAME_BYTES = 4 * 1024 * 1024;

export const BlameQuery = z.object({
  path: RepoPath,
  /** The commit whose version of the file is blamed. */
  at: Sha,
  /** `1`: whitespace-only changes don't count (`git blame -w`). */
  ws: z.enum(['0', '1']).default('0'),
  /** `1`: lines moved within the file, or copied from files the same commit changed, keep their commit (`-M -C`). */
  moves: z.enum(['0', '1']).default('0'),
  /** `0`: don't skip the commits that `.git-blame-ignore-revs` lists (skipped by default, the user's pick). */
  skip: z.enum(['0', '1']).default('1'),
});
export type BlameQuery = z.infer<typeof BlameQuery>;

/** A commit that some lines are blamed on. */
export const BlameCommit = z.object({
  /** After `.mailmap`. */
  author: z.object({ name: z.string(), email: z.string() }),
  /** Unix seconds. */
  authorTime: z.number().int(),
  summary: z.string(),
  /** A shallow clone's boundary: the lines may be older than this commit. */
  boundary: z.literal(true).optional(),
});
export type BlameCommit = z.infer<typeof BlameCommit>;

/** Consecutive lines that git blames on one commit (a porcelain group). */
export const BlameChunk = z.object({
  sha: Sha,
  /** The first line, 1-based, in the blamed version. */
  line: z.number().int().positive(),
  count: z.number().int().positive(),
  /** Where the lines are in that commit's version of the file, 1-based. */
  sourceLine: z.number().int().positive(),
  /** The file's name in that commit; with `moves`, possibly another file the lines were copied from. */
  path: z.string(),
  /** The parent the lines' file is compared with, and its name there: where "blame before this change" goes. Absent where the file was added. */
  previous: z.object({ sha: Sha, path: z.string() }).optional(),
  /** git blamed the lines past a commit that `.git-blame-ignore-revs` lists. */
  ignored: z.literal(true).optional(),
  /** A listed commit added the lines, so git couldn't pass them further back. */
  unblamable: z.literal(true).optional(),
});
export type BlameChunk = z.infer<typeof BlameChunk>;

export const BlamePayload = z.object({
  at: Sha,
  path: z.string(),
  /** The file's lines, without line ends. */
  lines: z.array(z.string()),
  /** In line order, covering every line. */
  chunks: z.array(BlameChunk),
  /** By full hash: every commit the chunks name. */
  commits: z.record(z.string(), BlameCommit),
  /** Unix seconds: the repository's first commit as far as `at` reaches, the old end of the age tint (the user's pick). */
  since: z.number().int(),
  /** `.git-blame-ignore-revs` at `at`, when it has one: how many commits it lists, and how many of those are in the repository. */
  ignoreRevs: z.object({ listed: z.number().int().nonnegative(), found: z.number().int().nonnegative() }).optional(),
  /** Binary contents: no lines. */
  binary: z.literal(true).optional(),
});
export type BlamePayload = z.infer<typeof BlamePayload>;

/** Line history traces at most this many lines at once (each commit's patch holds them all). */
export const MAX_TRACED_LINES = 1_000;
/** The newest commits that changed the lines are listed, up to this many. */
export const LINE_HISTORY_LIMIT = 500;

export const LineHistoryQuery = z
  .object({
    path: RepoPath,
    /** The commit whose version the line numbers refer to; the history goes up to it. */
    at: Sha,
    start: z.coerce.number().int().min(1),
    end: z.coerce.number().int().min(1),
  })
  .refine((query) => query.end >= query.start, { message: 'end must not be before start', path: ['end'] })
  .refine((query) => query.end - query.start < MAX_TRACED_LINES, { message: `at most ${MAX_TRACED_LINES} lines at once`, path: ['end'] });
export type LineHistoryQuery = z.infer<typeof LineHistoryQuery>;

/** One commit that changed the traced lines (`git log -L`), and how. */
export const LineHistoryCommit = z.object({
  sha: Sha,
  parents: z.array(Sha),
  author: z.object({ name: z.string(), email: z.string() }),
  authorTime: z.number().int(),
  subject: z.string(),
  /** The file's name in this commit (git follows renames). */
  path: z.string(),
  /** The name before, where this commit renamed the file. */
  oldPath: z.string().optional(),
  /** `added` where the lines' file was created; absent for merges, whose change git doesn't show. */
  status: FileStatus.optional(),
  /** Where the traced lines are in this commit's version, 1-based; null where git shows no patch (merges). */
  range: z.object({ start: z.number().int().positive(), end: z.number().int().nonnegative() }).nullable(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  /** The commit's change to the traced lines, all of them as context; empty for merges. */
  hunks: z.array(DiffHunk),
});
export type LineHistoryCommit = z.infer<typeof LineHistoryCommit>;

export const LineHistoryPayload = z.object({
  at: Sha,
  path: z.string(),
  start: z.number().int().positive(),
  end: z.number().int().positive(),
  /** Newest first. */
  commits: z.array(LineHistoryCommit),
  /** More than LINE_HISTORY_LIMIT commits changed the lines; the oldest aren't listed. */
  truncated: z.literal(true).optional(),
});
export type LineHistoryPayload = z.infer<typeof LineHistoryPayload>;

// ---------------------------------------------------------------------------
// Stats (PLAN §8 "Stats", M7)

/** `ref` for every branch and tag at once (ref names can't contain `*`). */
export const ALL_REFS = '*';
/** At most this many commits in a date range are counted: the newest. */
export const STATS_COMMIT_LIMIT = 50_000;

const NO_CONTROL_CHARACTERS = (value: string) => ![...value].some((char) => char < ' ' || char === '\x7f');

export const StatsQuery = z
  .object({
    /** A branch or tag ("main", "origin/main", "v1.2.0"), or ALL_REFS; the default branch when absent. */
    ref: z.string().min(1).max(1000).refine(NO_CONTROL_CHARACTERS, 'must not contain control characters').optional(),
    /** Author dates from (inclusive) and before (exclusive), unix seconds; no bound when absent. */
    since: z.coerce.number().int().optional(),
    until: z.coerce.number().int().optional(),
    /** `0`: count changes in the excluded paths too. */
    excl: z.enum(['0', '1']).default('1'),
  })
  .refine((query) => query.since === undefined || query.until === undefined || query.since < query.until, {
    message: 'until must be after since',
    path: ['until'],
  });
export type StatsQuery = z.infer<typeof StatsQuery>;

/** Files listed in File hotspots, at most: the busiest. Folders are always complete. */
export const HOTSPOT_LIMIT = 20_000;
/** Owners listed per file or folder: the top few by commits and the top few by lines. */
export const HOTSPOT_OWNERS = 5;

const Count = z.number().int().nonnegative();

/** A file or folder changed in the range, with its name at the tip (renames folded in). */
export const HotspotNode = z.object({
  /** '' is the top folder. */
  path: z.string(),
  folder: z.boolean(),
  /** Counted commits that changed it (a folder: something inside it). */
  commits: Count,
  additions: Count,
  deletions: Count,
  /** Who changed it most, by commits and by lines: [author index, commits, lines], most commits first. */
  owners: z.array(z.tuple([Count, Count, Count])),
  /** Everyone who changed it, listed in `owners` or not. */
  people: Count,
  /** A file's other names in the counted commits (before renames), for History's `path:` search. */
  names: z.array(z.string()).optional(),
});
export type HotspotNode = z.infer<typeof HotspotNode>;

/** PLAN §8 File hotspots: where the range's changes went, by file and folder, for the files that exist at the tip. */
export const Hotspots = z.object({
  /** The commit whose files are "still there": the ref's (with every ref, the default branch's). */
  at: Sha.nullable(),
  nodes: z.array(HotspotNode),
  /** Files the range changed that don't exist at `at` any more: left out. */
  deleted: z.object({ files: Count, commits: Count, additions: Count, deletions: Count }),
  /** More than HOTSPOT_LIMIT files: only the busiest are listed (folders still count them all). */
  truncated: z.literal(true).optional(),
});
export type Hotspots = z.infer<typeof Hotspots>;

/** How a commit landed on a first-parent line: a merge, a squash merge (estimated from its subject), or directly. */
export const LandingKind = z.enum(['merge', 'squash', 'direct']);
export type LandingKind = z.infer<typeof LandingKind>;

/** PLAN §8 Branch & merge habits: a branch's first-parent line in the range. */
export const Habits = z.object({
  /** The branch (or tag) whose line it is: the ref's, with every ref the default branch's. */
  branch: z.string(),
  /** The line's commits in the range, newest first, as columns. */
  line: z.object({ time: z.array(z.number().int()), kind: z.array(LandingKind) }),
  /** The line's merges in the range, newest first. */
  merges: z.array(
    z.object({
      sha: Sha,
      /** Author date. */
      time: z.number().int(),
      subject: z.string(),
      /** The merged branch, from the subject ("Merge branch 'x'", "Merge pull request #1 from a/x", "Merged in x"); null when it doesn't say. */
      branch: z.string().nullable(),
      /** Commits it brought in, merges among them left out. */
      commits: Count,
      /** The oldest of those commits' author date: the branch's start; null when it brought none. */
      first: z.number().int().nullable(),
    }),
  ),
});
export type Habits = z.infer<typeof Habits>;

export const StatsPayload = z.object({
  snapshot: z.string(),
  /** The branch or tag the stats cover; null: every branch and tag. */
  ref: z.string().nullable(),
  /** What `ref` means when it is absent. */
  defaultBranch: z.string().nullable(),
  /** Branches and tags to pick from. */
  refs: z.array(z.object({ name: z.string(), kind: RefKind })),
  since: z.number().int().nullable(),
  until: z.number().int().nullable(),
  /** The ref's commits (merges left out) regardless of the dates: how many, and the oldest and newest author date. */
  history: z.object({
    commits: z.number().int().nonnegative(),
    first: z.number().int().nullable(),
    last: z.number().int().nullable(),
  }),
  excluded: z.object({
    /** The patterns applied; empty when the request counted everything. */
    patterns: z.array(z.string()),
    /** Commits in the range that changed excluded paths only: they count, without lines or files. */
    commits: z.number().int().nonnegative(),
    /** Lines added and removed in excluded paths, by every commit in the range. */
    additions: z.number().int().nonnegative(),
    deletions: z.number().int().nonnegative(),
  }),
  /** A partial clone lacks file contents, and gittree doesn't download them: no line counts (files still are). */
  contentsMissing: z.literal(true).optional(),
  /** A shallow clone: what its oldest commits changed isn't known. */
  shallow: z.literal(true).optional(),
  /** More than STATS_COMMIT_LIMIT commits in the range: the newest are counted. */
  truncated: z.literal(true).optional(),
  /** By name after .mailmap, each with the email it uses most. */
  authors: z.array(z.object({ name: z.string(), email: z.string() })),
  /** The counted commits, newest first, as columns: entry i of each array is commit i. */
  commits: z.object({
    /** Index into `authors`. */
    author: z.array(z.number().int().nonnegative()),
    /** Author date, unix seconds. */
    time: z.array(z.number().int()),
    /** The author's UTC offset in minutes: their own clock. */
    tz: z.array(z.number().int()),
    /** Lines added and removed outside the excluded paths; 0 for binary files and without contents. */
    additions: z.array(z.number().int().nonnegative()),
    deletions: z.array(z.number().int().nonnegative()),
    /** Files changed outside the excluded paths. */
    files: z.array(z.number().int().nonnegative()),
  }),
  hotspots: Hotspots,
  /** Null without a branch to follow (no commits). */
  habits: Habits.nullable(),
});
export type StatsPayload = z.infer<typeof StatsPayload>;

/**
 * One line of the stats' NDJSON stream. Commits whose changes aren't cached yet are counted first
 * (progress, of `total` such commits); the stream ends with `done` or `error`. Nothing to count: just `done`.
 */
export const StatsEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('progress'), done: z.number().int().nonnegative(), total: z.number().int().nonnegative() }),
  z.object({ type: z.literal('done'), stats: StatsPayload }),
  z.object({ type: z.literal('error'), error: z.string(), message: z.string() }),
]);
export type StatsEvent = z.infer<typeof StatsEvent>;

// ---------------------------------------------------------------------------
// Uncommitted changes (PLAN §8 "Uncommitted changes": the Changes view)

/** Where an uncommitted change is: git status's groups. */
export const ChangeArea = z.enum(['conflicts', 'staged', 'unstaged', 'untracked']);
export type ChangeArea = z.infer<typeof ChangeArea>;

/** How the two sides of a merge, rebase, … disagree about a conflicted file (git status's XY). */
export const ConflictKind = z.enum([
  'both-modified', // UU
  'both-added', // AA
  'both-deleted', // DD
  'added-by-us', // AU
  'added-by-them', // UA
  'deleted-by-us', // DU
  'deleted-by-them', // UD
]);
export type ConflictKind = z.infer<typeof ConflictKind>;

/** Untracked files listed, at most; the rest are counted (a forgotten .gitignore can leave many thousands). */
export const MAX_UNTRACKED_LISTED = 5_000;
/** Untracked files up to this size are shown in full (and their lines counted); bigger ones aren't shown. */
export const MAX_UNTRACKED_BYTES = 4 * 1024 * 1024;

/** A changed file of the working tree or the index: what a commit's file list says, plus what only these have. */
export const WorkingFile = ChangedFile.extend({
  /** Conflicts: how the sides disagree. */
  conflict: ConflictKind.optional(),
  /** A submodule: what changed in it (a different commit checked out, changed files, new files). */
  submodule: z.object({ commit: z.boolean(), modified: z.boolean(), untracked: z.boolean() }).optional(),
  /** Untracked: a folder that holds another repository (git would add it as a submodule). */
  repository: z.literal(true).optional(),
});
export type WorkingFile = z.infer<typeof WorkingFile>;

/** What is going on in the working tree that git status alone doesn't say (from the files git keeps in the git directory). */
export const WorkOperation = z.object({
  kind: z.enum(['merge', 'rebase', 'cherry-pick', 'revert', 'am', 'bisect']),
  /** Commits being merged, cherry-picked or reverted (full hashes); a rebase's commit that stopped, when git says. */
  commits: z.array(Sha),
  /** A merge: the first line of its message ("Merge branch 'feature/login'"). */
  subject: z.string().optional(),
  /** A rebase: the branch being rebased, and the commit it goes onto. */
  branch: z.string().optional(),
  onto: Sha.optional(),
  /** A rebase or `git am`: the step it is at, of how many. */
  step: z.number().int().nonnegative().optional(),
  steps: z.number().int().nonnegative().optional(),
});
export type WorkOperation = z.infer<typeof WorkOperation>;

export const ChangesPayload = z.object({
  /** HEAD as git status saw it. */
  head: HeadInfo,
  /** The branch's upstream and how far apart they are; `gone`: configured, but the remote branch isn't there. */
  upstream: z
    .object({ name: z.string(), ahead: z.number().int().nonnegative(), behind: z.number().int().nonnegative(), gone: z.literal(true).optional() })
    .nullable(),
  operation: WorkOperation.nullable(),
  /** Unmerged files (status `unmerged`), during a merge, rebase, cherry-pick, … */
  conflicts: z.array(WorkingFile),
  /** The index compared with HEAD: what a commit would take. */
  staged: z.array(WorkingFile),
  /** The working tree compared with the index. */
  unstaged: z.array(WorkingFile),
  /** Files git doesn't track and doesn't ignore (status `added`), at most MAX_UNTRACKED_LISTED. */
  untracked: z.array(WorkingFile),
  /** All untracked files, listed or not. */
  untrackedTotal: z.number().int().nonnegative(),
});
export type ChangesPayload = z.infer<typeof ChangesPayload>;

export const ChangeDiffQuery = z.object({
  area: ChangeArea,
  /** A path from the area's list (`WorkingFile.path`). */
  path: RepoPath,
  /** Staged renames and copies: where the file came from (`WorkingFile.oldPath`). */
  old: RepoPath.optional(),
  /** `1`: ignore whitespace (`git diff -w`). */
  ws: z.enum(['0', '1']).default('0'),
});
export type ChangeDiffQuery = z.infer<typeof ChangeDiffQuery>;

/**
 * A stash (PLAN §8 "Uncommitted changes": stashes), as `git stash list` has it. Its changes are read
 * through the commit endpoints: `sha` compared with its first parent (`base`) is what `git stash
 * show` lists, and `untracked`, a commit of its own, holds the untracked files it saved.
 */
export const Stash = z.object({
  /** Its place in the list, newest first: `stash@{index}`. */
  index: z.number().int().nonnegative(),
  /** The stash commit: its tree is the working tree as it was. */
  sha: Sha,
  /** The commit it was made on: HEAD at the time. */
  base: Sha,
  /** The untracked files it saved (`git stash -u` or `-a`), committed on their own; null without. */
  untracked: Sha.nullable(),
  /** The branch it was made on; null on a detached HEAD, or when git's description doesn't say. */
  branch: z.string().nullable(),
  /** The message given to `git stash push -m`, or the base commit's subject (git's "WIP on …"). */
  message: z.string(),
  /** git's own description: "WIP on main: 1a2b3c4 Tune the util constants", "On main: Try a cache". */
  subject: z.string(),
  /** When it was made, in Unix seconds. */
  time: z.number().int(),
});
export type Stash = z.infer<typeof Stash>;

export const StashesPayload = z.object({ stashes: z.array(Stash) });
export type StashesPayload = z.infer<typeof StashesPayload>;
