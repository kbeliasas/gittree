---
name: changes-extras-picks
description: Changes view PR 2 picks — History "Uncommitted changes" row right above HEAD, nav count of changed files (each once), stashes listed like git stash show and opened under themselves in the list
keywords: [changes, uncommitted, history-row, wip, head, nav-count, badge, stashes, stash-show, untracked, reflog, refresh, focus, picks, extras]
source: user's answers when starting the Changes view's second PR (2026-12-07)
updated: 2026-12-07
---

### Rule / Fact
- **History row:** "Uncommitted changes" sits **right above HEAD's commit**, wherever it is in the list, joined to it
  by a dashed line, and scrolls with the list. It shows only when something is uncommitted (never in a bare
  repository) and goes away when branch picks, First-parent or a search set to Hide leave HEAD's commit out.
  Selecting it shows the Changes summary and groups in the details panel; a file's diff opens in History's diff
  panel (j / k, Esc). Rejected: always the top row (unjoined when HEAD isn't first).
- **Nav count:** changed files, **each once** (staged and edited again = 1; untracked count), with a tooltip that
  breaks it down; hidden at 0. Rejected: group entries added up; tracked files only.
- **Stashes:** listed under the changes, newest first, read through `git log -g refs/stash`; nothing applied or
  dropped; stash commits stay out of the History graph. A stash lists **what `git stash show` lists** (tracked
  changes against the commit it was made on, staged and unstaged together) plus the untracked files it saved
  (-u), marked. It **opens under itself in the left list**, one at a time; a file's diff shows on the right and j / k
  step through its files. Rejected: Staged / Unstaged / Untracked split per stash; stash details on the right like a
  commit.
- **One read** feeds the nav count, the History row and the Changes view: the working tree is read on focus (at most
  once a second) and on Refresh in every view, since the count shows everywhere.

### Why
All four answers were the recommended options; the read-everywhere default follows from the nav count, which the
user took as "kept up to date by the same refresh".

### How to apply
- PLAN.md's Changes section and the README state these; keep them in step.

Related: [[changes-view-picks]], [[changes-git-gotchas]]
