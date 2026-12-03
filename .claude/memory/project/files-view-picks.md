---
name: files-view-picks
description: M6 (Files view, file history & blame) picks — two sequential PRs, history list + Diff/Blame toggle, path: hand-over, extras; part 2 blame picks (repo-age tint, chunk click → Diff, ignore-revs on, line history in the list)
keywords: [m6, files, files-view, file-history, blame, picks, extras, pr-split, follow, renames, log-L, line-history, permalink, hosting, find, folder, finder, cmd-p, age-tint, ignore-revs, moves, whitespace]
source: user's answers at the start of M6 and of M6 part 2 (2026-12-02)
updated: 2026-12-02
---

### Rule / Fact
- **Two PRs in sequence**, the second after the first is merged: (1) the Files view — Cmd+P finder, a file's
  history across renames with each commit's change to the file, links from commit file lists, diffs and the
  palette; (2) blame — age tint, "blame before this change", ignore whitespace (`-w`), moved/copied lines
  (`-M -C`), `.git-blame-ignore-revs`.
- **Layout:** left, the file's commits (renames followed); right, a toggle between the selected commit's change
  to the file (Diff) and blame at that commit (Blame, the default once PR 2 lands). Picking another commit
  updates the right side.
- **Hand-over to History:** "Show in History" runs M3's `path:` search with every name the file had
  (`path:a path:b`, either matches); it also lights up other branches' changes to those paths. Rejected: a new
  exact `file:` term (git log --follow list), skipping the hand-over.
- **Extras taken (all four offered):** line history (select lines in blame → `git log -L`), hosting permalink
  (file at the commit, with `#L10-L20`-style line anchors, from origin's URL, no API calls), find in file
  (Cmd+F inside the virtualized blame view), folder history (pick a folder in the finder; no blame, renames
  inside not followed).
- **Part 2 picks:**
  - Age tint measures against the **repository's history**: from its first commit to the blamed commit, recent
    end stretched out, so a shade means the same age in every file. Rejected: the file's own range (spreads one
    week over all shades), fixed steps (an inactive repo comes out in one shade).
  - **Clicking a chunk** selects its commit in the left list and switches to Diff, scrolled to those lines;
    a commit not in the list (lines copied from another file) opens in History. Each chunk also has a ↶
    *Blame before this change*. Rejected: a details card, leaving for History.
  - **Defaults:** `.git-blame-ignore-revs` on (read from the blamed commit, lines marked); `-w` and `-M -C` off.
  - **Line history lives in the left list:** it switches to the commits that changed the selected lines (a
    "lines 10–20 ×" chip goes back); the right side shows each one's change to them, or blame with them marked.
    Rejected: one scrolling page of patches.

### Why
The user picks scope and extras at each milestone start; sequential PRs keep reviews small (as in M3–M5).

### How to apply
- Part 1 carries folder history and the file permalink; part 2 carries blame, line history, line anchors and
  find in file (they need blame's line selection and view).
- PLAN.md §8 "File history & blame" and §12 M6 state these picks; keep them in step.

Related: [[milestone-picks]], [[branches-view-picks]], [[product-scope]]
