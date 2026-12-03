---
name: file-tree-picks
description: Files view file tree (added after M6) — panel beside the history, folder click opens/closes, History button per folder, filter box taken; last commit per row, changed-file marks and deleted files declined
keywords: [files, file-tree, tree, browse, folders, filter, explorer, sidebar, after-m6, picks, declined, layout]
source: user's answers when asking for the tree (2026-12-03)
updated: 2026-12-03
---

### Rule / Fact
- The Files view has a file tree: a hideable panel at the far left, beside the commit list and Diff/Blame, listing
  the view's revision (`at`, else HEAD). It is built in the browser from `/tree`'s flat list, with no endpoint of
  its own. The Files view without a file shows the tree; it no longer opens the ⌘P finder.
- A click on a folder only opens or closes it. A folder's **History** button (on hover), or Enter, shows the
  folder's commits. A click on a file shows its history.
- Extra taken: the filter box. Declined: the last commit per row (GitHub-style), marking the selected commit's
  changed files, listing deleted files.
- Rejected layouts: tree and commits as tabs in one column; a full-page, one-folder-at-a-time listing.

### Why
The user found the finder-only Files view hard to navigate and asked for a tree to browse folders; each pick was
the recommended option.

### How to apply
- Don't re-offer the declined extras unless the user brings them up.
- PLAN.md §4 (Files mockup) and §8 ("File tree" bullet) state these picks; keep them in step.

Related: [[files-view-picks]], [[milestone-picks]]
