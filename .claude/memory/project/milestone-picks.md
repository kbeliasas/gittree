---
name: milestone-picks
description: What the user picked, added and declined at the start of each milestone (M2, M3 incl. its three-PR split, M4 incl. its three-PR split, part 2's switcher and part 3's palette), beyond PLAN's original list, plus the Tickets list's newest-first order
keywords: [m2, m3, m4, picks, extras, declined, search, glob, first-parent, branches, picker, topology, keys, badge-menu, pr-split, fetch, settings, palette, recents, scan-roots, switcher, home-page, suggestions, cmd-k, recent-picks, tickets, jira, order, newest-first]
source: user's answers at the start of M2 (2026-11-27), M3 (2026-11-27), M3 part 3 (2026-11-30), M4 (2026-11-30), M4 part 2 and part 3 (2026-11-30); Tickets order (2026-12-07)
updated: 2026-12-07
---

### Rule / Fact
- **M2:** Jira settings from `~/.config/gittree/config.json` by hand until M4; selecting a merge marks its merged
  commits without dimming; own diff renderer instead of @git-diff-view/react. Extras taken: the `--cc`
  conflict-resolution view, a "view on GitHub/…" link. Declined: image previews of binary files, a full-file-at-
  commit view (overlaps M6's Files view).
- **M3** landed as three PRs in sequence (#3 search bar, #4 server search, then the graph views), each started after the
  user merged the previous one. `path:` uses git globs only when the value has `*`, `?` or `[`. First-parent
  follows one branch (default, or focused). Extras taken: negated tokens, search suggestions, a Jira ticket list.
  Declined: remembering branch picks per repo in the browser.
- **M3 part 3:** Branches picker = presets (All, Local + origin, Local, Current) + Tags switch + filterable
  checklist; Topology only shows `+N` fold counts; extras taken: keys (f, t, b), right-click badge menu (Focus /
  Show only / Hide), "N of M commits shown".
- **Tickets list order (after v1):** newest first by the author date of each key's latest commit (ties: higher
  issue number first), each row showing that commit's age; `jira:` suggestions use the same order. Declined:
  first-mention order, issue-number order, a Newest / Most commits switch.
- **M4** lands as three PRs in sequence, each after the previous merge: (1) Fetch with progress + "history changed"
  banner; (2) Settings view, recents, scan roots, repo switcher, single instance; (3) Cmd+K palette. Settings view
  edits only Jira + scan roots (thresholds come with M5, excluded paths with M7; no per-repo overrides). Palette is
  hand-rolled (no cmdk/Radix), like the Branches picker. Extras taken: palette actions (Fetch, Reload, order,
  First-parent, Topology, Branches, Settings), a fetch summary (changed refs, click selects), a repo picker when
  `gittree` runs outside a repository, a Stop button for a running fetch.
- **M4 part 2:** switcher = header menu on the repo name + the same list as the home page (`/`); rows show name,
  path, last opened (no git calls, no branch/last-commit info). Extras taken: remove from Recent (✕), path
  suggestions while typing a path, a folder that isn't a repo but holds some → "Add as a scan root".
- **M4 part 3 (Cmd+K palette):** Enter on a branch/tag selects its commit, Shift+Enter focuses the branch; commits
  by hash prefix and subject words (up to 20); a file pick = `path:` search until M6. Extra taken: recent picks
  first (per repo, in the browser). Declined: kind prefixes (`>` `@` `#` `/`), more actions (copy hash, open on
  the hosting site, go to HEAD, clear search, diff options, Rescan).

### Why
The user chooses scope and extras at each milestone start; these answers are the source for what PLAN.md says
about them. A large milestone split into sequential PRs keeps each review small (their pick for M3 and M4).

### How to apply
- Offer extras at a milestone's start; don't re-offer a declined one unless the user brings it up.
- Details live in PLAN.md §6–§9 and §12.

Related: [[product-scope]], [[branches-view-picks]] (M5)
