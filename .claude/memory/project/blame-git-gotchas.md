---
name: blame-git-gotchas
description: Verified git blame and git log -L quirks behind the blame and line-history endpoints (no --end-of-options for blame, porcelain marks need config, ignore-rev failures, the user's ignoreRevsFile, -L rules, partial-clone wordings)
keywords: [git, blame, porcelain, ignore-revs, ignoreRevsFile, end-of-options, log-L, line-log, line-history, partial, cat-file, boundary, m6]
updated: 2026-12-03
---

### Rule / Fact
- **`git blame --end-of-options <rev> -- <path>` fails** ("bad revision '<path>'"): blame looks for `--` itself after
  option parsing, which `--end-of-options` hides. The runner leaves it out for blame, and the policy then allows
  only one full commit hash (`src/server/git/runner.ts`, `policy.ts`).
- Porcelain prints `ignored` / `unblamable` only with `blame.markIgnoredLines` / `blame.markUnblamableLines`
  (BASE_CONFIG in `env.ts`). `filename` and `previous` come with a commit's first group (and with every group when
  its lines come from several files); later groups reuse them (`src/server/git/blame.ts`). Without `--root`, root
  commits are marked `boundary`.
- `--ignore-rev=<hash>` that isn't a commit here is fatal ("cannot find revision … to ignore"); in a revs file such
  hashes are skipped, but a line that isn't a hash is fatal. gittree reads `.git-blame-ignore-revs` from the blamed
  commit and keeps the hashes `cat-file --batch-check` finds as `<hash>^{commit}` (`src/server/files/blame.ts`).
- The user's `blame.ignoreRevsFile` is opened before the empty `--ignore-revs-file=` clears the list, so a missing
  file kills blame ("could not open object name list"). No `-c` removes a config value and `:(optional)` isn't in
  git 2.50: gittree answers 409 `ignore_revs_file_missing` with the fix.
- `git log -L<a>,<b>:<path>`: no pathspecs next to it ("cannot be used with pathspec"); it follows renames itself;
  it lists merges whose lines differ from every parent, without a patch; a start past the end fails ("file … has
  only N lines"), an end past it is clamped. Each patch holds the whole range as context.
- Partial clones: blame fails "fatal: Cannot read blob <oid> for path …" (matched in `partial.ts`);
  `cat-file blob <oid>` says "bad file" instead, so the binary probe uses `cat-file --batch` ("<oid> missing").

### Why
Found while building M6 part 2; each failed as a confusing 500 or silently wrong output.

### How to apply
- Changing blame or line-history arguments: re-check these on fixture `blame` (reindent listed in
  `.git-blame-ignore-revs`, rename, merge, moved and copied functions) and on `partial` / `partialBare`.

Related: [[git-diff-gotchas]], [[partial-clone-lazy-fetch]], [[files-view-picks]]
