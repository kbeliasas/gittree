---
name: branches-view-picks
description: M5 (Branches view) picks — two sequential PRs, one row per branch incl. its upstream, -D behind a warning, extras squash check, base picker, bulk copy, hosting link
keywords: [m5, branches, branches-view, picks, extras, pr-split, cleanup, delete, force, squash, patch-id, cherry, base, bulk, hosting, upstream, row]
source: user's answers at the start of M5 (2026-12-01)
updated: 2026-12-02
---

### Rule / Fact
- **Two PRs in sequence**, the second after the first is merged: (1) the Branches table computed in the browser
  from the graph — rows, ahead/behind, merged, upstream state, active/aging/stale with thresholds in Settings,
  filters, focus in History, copy name and cleanup commands; (2) server-side checks — "maybe merged" via
  `git cherry` — plus the extras below.
- **One row per branch:** a local branch and the branch it tracks share a row even when they point at different
  commits; the Upstream column says in sync, ↑n ↓m, gone or none. Remote branches no local branch tracks get
  their own rows. A row's cleanup deletes both copies.
- **Delete commands:** merged rows copy `git branch -d`; unmerged ones (stale, gone, maybe merged) copy
  `git branch -D` only through a separate "Copy (force)" that says how many commits it drops.
- **Extras taken (all four offered):** squash-merge check (read-only `git patch-id`, added to the allowlist; a
  branch whose whole change equals one default-branch commit), base picker ("vs main ▾", in the URL), bulk copy
  (checkboxes, one grouped command list), a hosting link per branch (from origin's URL, no API calls).
- **Included by default, not objected to:** sortable columns, a name filter, ↑/↓ + Enter in the table, Jira links
  in branch names, a "Branches view" palette entry.

### Why
The user picks scope and extras at each milestone start; sequential PRs keep reviews small (as in M3 and M4).

### How to apply
- PLAN.md §8 "Branches & staleness" and §12 state these picks; keep them in step.
- `git branch -d` checks "merged" against the branch's upstream (HEAD when it has none or it's gone), not the
  default branch, so it may refuse a branch gittree calls merged; the panel says `-D` is safe then.
- Names starting with `-`: `git branch -d -- -x` and `git push origin --delete -- -x` both work (checked on git
  2.50); `cleanup.ts` `names()` adds the `--`, `commandsFor()` groups several rows (-d, -D, one push per remote).
- The default branch never gets delete commands or a pick box, even when another base is picked.

Related: [[milestone-picks]], [[product-scope]]
