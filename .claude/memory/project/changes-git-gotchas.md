---
name: changes-git-gotchas
description: Verified git quirks behind the Changes view (uncommitted changes) — git diff rewriting the index, status porcelain v2 records, conflict diffs, intent-to-add, nested repositories, operation files per worktree
keywords: [changes, uncommitted, working-tree, status, porcelain-v2, index, autoRefreshIndex, optional-locks, stat-dirty, conflicts, unmerged, cc, intent-to-add, untracked, nested, rebase, merge, worktree, clean-filter, lfs]
updated: 2026-12-07
---

### Rule / Fact
- **`git diff` against the working tree rewrites `.git/index`** when a tracked file's timestamps changed but its
  contents didn't (it refreshes the index), even with `GIT_OPTIONAL_LOCKS=0` or `--no-optional-locks`. `git status`
  with optional locks off and `git diff --cached` don't. The runner passes `-c diff.autoRefreshIndex=false`
  (`src/server/git/env.ts`) to every command.
- With that setting, `git diff --raw` still lists such a file (empty patch, no numstat): unstaged records come from
  `git status`, which compares contents (`src/server/changes/changes.ts` unstagedRecord).
- `git status --porcelain=v2 -z`: after the type letter, `1` has 7 fields then the path, `2` has 8 (the last is
  `R<score>`/`C<score>`) then the path and one more NUL-separated record with the original path, `u` has 9. Paths
  are relative to the work tree root, from any folder. `# branch.ab` is missing when the upstream is gone.
- Conflicts: `git diff -- <path>` on UU/AA prints a combined diff (`diff --cc`, `@@@`, two columns); UD/DU print
  only `* Unmerged path <path>`; DD prints nothing.
- `git add --intent-to-add` shows as `1 .A` with index mode `000000`. Another repository inside shows as `? nested/`
  (trailing slash), never its files. `git diff --cached` works before the first commit (against the empty tree).
- Operation state lives in the worktree's own git dir (`.git/worktrees/<name>` for a linked one): `rebase-merge/`,
  `rebase-apply/` (+ `applying` = git am), `MERGE_HEAD`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `BISECT_START`. Check
  rebase first: a stopped rebase also has `REBASE_HEAD`.
- Clean filters (git-lfs) run when git compares the working tree, as for any `git status`.

### Why
Found by probing real repositories while building the Changes view; the index write was invisible until the
read-only test compared the index's bytes, and the status field counts were off by one until tests ran.

### How to apply
- Before adding a git command that compares the working tree, check it leaves `.git/index` byte-identical;
  `readonly.test.ts` touches two fixture files (`changes`, `merging`) so a regression fails there.
- In tests, run `git status` on shared fixtures with `--no-optional-locks`.

Related: [[git-diff-gotchas]], [[changes-view-picks]], [[partial-clone-lazy-fetch]]
