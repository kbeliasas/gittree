---
name: changes-view-picks
description: Changes view (uncommitted changes, the user's request after v1) picks — list + one diff, git-status groups, refresh on focus + Refresh, extras (History row, nav count, stashes) in a second PR; copy as patch declined
keywords: [changes, uncommitted, working-tree, status, staged, unstaged, untracked, conflicts, refresh, focus, history-row, nav-count, stashes, copy-patch, picks, extras, pr-split, after-v1]
source: user's answers when asking for the view (2026-12-07)
updated: 2026-12-07
---

### Rule / Fact
- **A Changes view** (side nav, between History and Branches) shows the uncommitted changes of the working tree
  gittree opened. It came after v1 (1.0.0), at the user's request.
- **Layout:** changed files on the left, the selected file's diff on the right in the existing diff viewer.
  Rejected: every diff stacked in one scrolling page.
- **Groups like `git status`:** Conflicts (during a merge, rebase, …), Staged (index vs HEAD), Unstaged (working
  tree vs index), Untracked. A file staged and then edited again shows in both groups, each with its own diff.
  Rejected: one list vs HEAD with staged markers; a toggle between the two.
- **Refresh:** re-read when the view opens or the tab regains focus, plus the header's Refresh. Rejected: polling
  while open; file watching (live refresh stays out, as in v1).
- **Two PRs in sequence:** (1) the view; (2) after the user merges (1), the extras taken: an "Uncommitted
  changes" row above HEAD in History (its details panel shows the same files and diffs), the changed-file count
  next to Changes in the nav, stashes listed under the changes (read through `git log -g refs/stash`, nothing
  applied). Declined: copy as patch. How each extra works: [[changes-extras-picks]].
- Defaults stated up front and accepted: `git status` joins the allowlist (run with `GIT_OPTIONAL_LOCKS=0`);
  untracked files' contents read from disk with a size limit and a binary check; ignored files hidden; a bare
  repository gets a "no working tree" screen.

### Why
The user picks scope and extras when a feature starts. Every layout, grouping and refresh pick was the
recommended option; three of the four extras offered were taken. Sequential PRs keep reviews small (as in M3–M8).

### How to apply
- Don't re-offer copy as patch, polling, file watching or the one-list grouping unless the user brings them up.
- PLAN.md's Changes section states these picks; keep them in step.

Related: [[changes-extras-picks]], [[product-scope]], [[polish-picks]], [[milestone-picks]]
