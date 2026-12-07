/**
 * GIT_* variables passed through from the user's environment: where their own
 * config lives, how to reach remotes (SSH/HTTP/proxy/TLS settings for fetch),
 * and tracing. Everything else starting with GIT_ is dropped, so a stray
 * GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, GIT_CONFIG_PARAMETERS, … in the shell
 * that launched gittree can't redirect or reconfigure the commands we run.
 */
const PASSTHROUGH =
  /^GIT_(?:CONFIG_GLOBAL|CONFIG_SYSTEM|CONFIG_NOSYSTEM|EXEC_PATH|SSH|SSH_COMMAND|SSH_VARIANT|ASKPASS|SSL_\w+|HTTP_\w+|PROXY_\w+|CURL_\w+|TRACE\w*)$/;

/**
 * `-c` overrides applied to every command. They keep output machine-readable
 * whatever the user's own config says.
 */
export const BASE_CONFIG: readonly string[] = [
  'core.quotepath=off', // paths as UTF-8, not "\303\244" escapes
  'core.pager=cat',
  'core.fsmonitor=false', // never start or query an fsmonitor daemon
  'color.ui=false',
  'log.showSignature=false', // no gpg output mixed into log/show
  'log.follow=false', // following renames is an explicit choice per request
  'i18n.logOutputEncoding=UTF-8',
  'diff.noprefix=false',
  // `git diff` against the working tree rewrites the index to refresh files whose stat data changed
  // (a touched file), even with GIT_OPTIONAL_LOCKS=0. Off, it compares their contents instead.
  'diff.autoRefreshIndex=false',
  'diff.mnemonicPrefix=false',
  // Porcelain blame says which lines it passed over a skipped commit (`ignored`) or couldn't (`unblamable`).
  'blame.markIgnoredLines=true',
  'blame.markUnblamableLines=true',
];

/**
 * `-c` overrides for `git fetch` only: never ask for a username or password, not even through an
 * askpass program (an empty core.askPass also keeps git from falling back to SSH_ASKPASS).
 */
export const FETCH_CONFIG: readonly string[] = ['core.askPass='];

/** Default SSH command for fetches: fail instead of asking for a passphrase, password or host-key confirmation. */
export const BATCH_SSH_COMMAND = 'ssh -o BatchMode=yes';

/**
 * The environment for `git fetch` (PLAN §8: it never prompts), from the runner's environment.
 * Terminal prompts are already off; askpass helpers go too, Git Credential Manager may not open
 * windows, and SSH runs in batch mode, unless the user configured their own SSH command
 * (GIT_SSH_COMMAND or GIT_SSH in the environment, or core.sshCommand).
 */
export function fetchEnv(base: NodeJS.ProcessEnv, options: { sshCommandConfigured: boolean }): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base, GCM_INTERACTIVE: 'never' };
  delete env.GIT_ASKPASS;
  delete env.SSH_ASKPASS;
  delete env.SSH_ASKPASS_REQUIRE;
  if (!env.GIT_SSH_COMMAND && !env.GIT_SSH && !options.sshCommandConfigured) env.GIT_SSH_COMMAND = BATCH_SSH_COMMAND;
  return env;
}

export function gitEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined) continue;
    if (key.startsWith('GIT_') && !PASSTHROUGH.test(key)) continue;
    env[key] = value;
  }
  return {
    ...env,
    GIT_OPTIONAL_LOCKS: '0', // never take index.lock for opportunistic refreshes while your IDE works
    GIT_TERMINAL_PROMPT: '0', // fail instead of waiting for a username or password
    GIT_PAGER: 'cat',
    PAGER: 'cat',
    GIT_EDITOR: 'false', // nothing gittree runs should open an editor; fail fast if one tries
    // Paths gittree passes are file names from git's own output: `*`, `?`, `[` and a leading `:` must
    // not turn them into globs or pathspec magic (`a[1].txt` would otherwise also match `a1.txt`).
    GIT_LITERAL_PATHSPECS: '1',
    // In a partial clone (e.g. `--filter=blob:none`), git downloads missing objects from the remote
    // whenever a command needs them: a diff, line counts, a blob size, a bare repo's HEAD:.mailmap.
    // That touches the network and writes packs into .git/objects. With this, git fails instead
    // (see partial.ts). Needs git 2.44+; older git ignores it and still downloads them.
    GIT_NO_LAZY_FETCH: '1',
    LC_ALL: 'C', // stable, untranslated messages
  };
}
