---
name: fetch-git
description: How git fetch behaves under gittree's Fetch (FETCH_HEAD per worktree and always rewritten, stdout/stderr split, --all without remotes) and how to test it (throwaway clones, hanging-SSH remote)
keywords: [fetch, FETCH_HEAD, worktree, progress, stderr, stdout, prune, remotes, batch-mode, sshCommand, timeout, stop, test, throwaway, readonly]
updated: 2026-11-30
---

### Rule / Fact
- **FETCH_HEAD belongs to a worktree** (`.git/worktrees/<name>/FETCH_HEAD` in a linked one) and git rewrites it on
  every fetch, even one that brings nothing; `fetch --all` truncates it at the start, so a failed or stopped fetch
  moves its mtime too. "Last fetch" = newest of `rev-parse --git-path FETCH_HEAD` and `<--git-common-dir>/FETCH_HEAD`.
  A fresh clone has none ("never fetched").
- **Output split (git 2.50, C locale):** progress (`remote: Counting objects:  25% (1/4)`, `Receiving objects: …`)
  and ref-update lines go to stderr, redrawn with `\r`; `Fetching <remote>` goes to **stdout**, and only when there
  are several remotes. A single remote gives no remote name.
- **`git fetch --all` with no remotes exits 0** (and writes an empty FETCH_HEAD): the route answers 409 `no_remotes`
  before running it.
- What changed is computed by comparing `for-each-ref` before and after, not by parsing git's ref-update lines.

### Why
These looked like bugs while building M4 part 1 ("fetched just now · stopped", no remote name with one remote, a
"successful" fetch of a repo without remotes); each is git's normal behavior.

### How to apply
- Fetch tests write, so they run on throwaway clones in `os.tmpdir()`, **never under the fixtures root**: the
  read-only test hashes that whole tree while other Vitest files run in parallel.
- A remote that hangs: an `ssh://git@example.invalid/x.git` remote plus repo-local
  `core.sshCommand "sh -c 'sleep 30' --"` (gittree keeps a configured SSH command). Stop or the timeout kill git's
  process group, so no `sleep` survives; `pgrep -fl "sleep 30"` checks.
- An auth failure without a network: `core.sshCommand "sh -c 'echo \"git@x: Permission denied (publickey).\" >&2; exit 255' --"`.
- Specs in `test/e2e` have no DOM types: dispatch focus with `page.evaluate("window.dispatchEvent(new Event('focus'))")`.

Related: [[build-and-runtime-gotchas]], [[partial-clone-lazy-fetch]], [[toolchain-gotchas]]
