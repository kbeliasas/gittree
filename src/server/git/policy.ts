import { GitError } from './errors.ts';

/**
 * The git subcommands gittree may run. All are read-only; `fetch` is the one
 * deliberate write (it only updates remote-tracking refs and FETCH_HEAD) and is
 * reachable only through a dedicated runner method, never through `run()`.
 * Anything else is refused before a process is spawned.
 */
export const READ_SUBCOMMANDS = [
  'log',
  'show',
  'diff',
  'diff-tree',
  'rev-parse',
  'rev-list',
  'for-each-ref',
  'ls-tree',
  'cat-file',
  'blame',
  'cherry',
  'patch-id', // hashes a diff read from stdin (the Branches view's squash-merge check)
  'symbolic-ref',
  'config',
  'version',
  'status', // the Changes view; GIT_OPTIONAL_LOCKS=0 keeps it from writing the index (env.ts)
] as const;

export type ReadSubcommand = (typeof READ_SUBCOMMANDS)[number];
export type Subcommand = ReadSubcommand | 'fetch';

export interface ArgParts {
  /** Options written by gittree's own code, e.g. `--format=%H`. Never user input. */
  args: readonly string[];
  /** User-influenced revisions; they go after `--end-of-options`. */
  revs: readonly string[];
  /** User-influenced paths; they go after `--`. */
  paths: readonly string[];
  /** `git log -L<start>,<end>:<path>`: the path is user input inside an option, so it is checked here like `paths`. */
  lineRange?: LineRange;
}

/** Lines `start` to `end` (1-based, inclusive) of a file, for `git log -L`. */
export interface LineRange {
  start: number;
  end: number;
  path: string;
}

const READ_SET: ReadonlySet<string> = new Set(READ_SUBCOMMANDS);

/**
 * Long options that would make an otherwise read-only command write a file,
 * run an external diff program, or read files outside the repository. Git
 * accepts unambiguous abbreviations (`--outp`), so prefixes are matched too.
 */
const FORBIDDEN_LONG_OPTIONS = ['output', 'ext-diff', 'no-index'];

export function assertAllowed(sub: string, parts: ArgParts, opts: { allowWrite: boolean }): void {
  if (sub === 'fetch') {
    if (!opts.allowWrite) throw disallowed('git fetch is only available through the dedicated fetch method');
  } else if (!READ_SET.has(sub)) {
    throw disallowed(`git ${sub} is not on gittree's allowlist`);
  }

  for (const arg of parts.args) {
    if (arg.includes('\0')) throw disallowed('arguments must not contain NUL bytes');
    const forbidden = forbiddenLongOption(arg);
    if (forbidden) throw disallowed(`option --${forbidden} is not allowed`);
  }
  for (const rev of parts.revs) {
    if (rev === '' || rev.startsWith('-') || /[\0\r\n]/.test(rev)) {
      throw disallowed(`invalid revision ${JSON.stringify(rev)}`);
    }
  }
  for (const path of parts.paths) {
    if (path === '' || path.includes('\0')) throw disallowed(`invalid path ${JSON.stringify(path)}`);
  }
  if (parts.lineRange) assertLineRange(sub, parts.lineRange, parts.paths);

  SUBCOMMAND_RULES[sub]?.(parts);
}

/** `-L<start>,<end>:<path>` for git log only: whole line numbers, and a path git can't read as anything else. */
function assertLineRange(sub: string, range: LineRange, paths: readonly string[]): void {
  const { start, end, path } = range;
  if (sub !== 'log') throw disallowed(`git ${sub} doesn't take a line range`);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start) {
    throw disallowed(`invalid line range ${JSON.stringify(`${start},${end}`)}`);
  }
  // git refuses pathspecs next to -L; the path inside it is a plain file name (no pathspec magic).
  if (path === '' || path.includes('\0') || paths.length > 0) throw disallowed(`invalid line range path ${JSON.stringify(path)}`);
}

function forbiddenLongOption(arg: string): string | undefined {
  if (!arg.startsWith('--') || arg === '--') return undefined;
  const name = arg.slice(2).split('=', 1)[0] ?? '';
  // Git needs at least a few characters to resolve an abbreviation unambiguously.
  if (name.length < 3) return undefined;
  return FORBIDDEN_LONG_OPTIONS.find((option) => option.startsWith(name));
}

type Rule = (parts: ArgParts) => void;

const CONFIG_READ_MODES: ReadonlySet<string> = new Set(['--get', '--get-all', '--get-regexp']);
const CONFIG_SAFE_FLAG =
  /^(?:--null|-z|--bool|--int|--path|--bool-or-int|--type=[a-z-]+|--default=.*|--local|--global|--system|--includes|--no-includes|--show-origin|--show-scope|--name-only)$/;

const SYMBOLIC_REF_SAFE_FLAG = /^(?:-q|--quiet|--short|--no-recurse)$/;
/**
 * Blame reads one revision's file: no `--contents` (a file from disk or stdin), no `-S` or a non-empty
 * `--ignore-revs-file` (files from disk); revisions to skip only as full hashes. The empty
 * `--ignore-revs-file=` drops the files the user's config names.
 */
const FULL_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const BLAME_SAFE_FLAG = /^(?:--porcelain|--root|-w|-M|-C|--ignore-revs-file=|--ignore-rev=(?:[0-9a-f]{40}|[0-9a-f]{64}))$/;
const FETCH_SAFE_FLAG = /^(?:--all|--prune|--progress|--quiet|--verbose)$/;
/** Machine-readable output only: no long format (it may suggest commands and run submodule summaries). */
const STATUS_SAFE_FLAG =
  /^(?:--porcelain=v2|-z|--branch|--show-stash|--find-renames|--no-renames|--untracked-files=(?:all|normal|no)|--ignore-submodules=(?:none|untracked|dirty|all))$/;

const SUBCOMMAND_RULES: Partial<Record<string, Rule>> = {
  // Only `config --get[-all|-regexp] <key> [<value-pattern>]`: never set, unset or edit.
  config: ({ args, revs }) => {
    const flags = args.filter((a) => a.startsWith('-'));
    const positionals = [...args.filter((a) => !a.startsWith('-')), ...revs];
    const modes = flags.filter((f) => CONFIG_READ_MODES.has(f));
    const unsafe = flags.find((f) => !CONFIG_READ_MODES.has(f) && !CONFIG_SAFE_FLAG.test(f));
    if (modes.length !== 1 || unsafe !== undefined || positionals.length < 1 || positionals.length > 2) {
      throw disallowed('git config is limited to --get, --get-all and --get-regexp lookups');
    }
  },
  // Reading takes one name; two names (or -d) would point HEAD somewhere else.
  'symbolic-ref': ({ args, revs }) => {
    const flags = args.filter((a) => a.startsWith('-'));
    const positionals = [...args.filter((a) => !a.startsWith('-')), ...revs];
    if (flags.some((f) => !SYMBOLIC_REF_SAFE_FLAG.test(f)) || positionals.length !== 1) {
      throw disallowed('git symbolic-ref may only read a single ref');
    }
  },
  // Its revision goes without --end-of-options (runner.ts), so it must be a full hash.
  blame: ({ args, revs, paths }) => {
    if (args.some((a) => !BLAME_SAFE_FLAG.test(a)) || revs.length !== 1 || !FULL_HASH.test(revs[0]!) || paths.length !== 1) {
      throw disallowed('git blame takes one full commit hash and one path, with --porcelain, --root, -w, -M, -C and --ignore-rev=<hash> only');
    }
  },
  // Porcelain v2 with known flags; pathspecs only (no revisions: status has none).
  status: ({ args, revs }) => {
    if (args.some((a) => !STATUS_SAFE_FLAG.test(a)) || !args.includes('--porcelain=v2') || revs.length > 0) {
      throw disallowed('git status is limited to --porcelain=v2 output with -z, --branch, --show-stash, rename, untracked and submodule options');
    }
  },
  // Fixed shape: no remote names, refspecs or --upload-pack style options.
  fetch: ({ args, revs, paths }) => {
    if (args.some((a) => !FETCH_SAFE_FLAG.test(a)) || revs.length > 0 || paths.length > 0) {
      throw disallowed('git fetch only accepts --all, --prune, --progress, --quiet and --verbose');
    }
  },
};

function disallowed(message: string): GitError {
  return new GitError('GIT_DISALLOWED', message);
}
