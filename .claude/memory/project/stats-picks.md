---
name: stats-picks
description: M7 (Stats) picks — two sequential PRs, gittree's own SVG charts instead of ECharts, extra taken owners per file and folder; declined folder/author scope, change coupling, release markers; part 2 hotspots as list + folder tree, History links, existing files only
keywords: [m7, stats, picks, extras, pr-split, charts, svg, echarts, owners, hotspots, contributors, activity, habits, declined]
source: user's answers at the start of M7 (2026-12-03) and of M7 part 2 (2026-12-04)
updated: 2026-12-04
---

### Rule / Fact
- **Two PRs in sequence**, the second after the first is merged: (1) the numstat cache with progress, the Stats
  page with branch / range / excluded-path controls (excluded paths editable in Settings), Contributors over time
  and Activity (calendar heatmap + punch card); (2) File hotspots, Branch & merge habits and the extra below.
- **Charts are gittree's own SVG**, not Apache ECharts (PLAN's original pick): no dependency, the app's light/dark
  theming, every bar, cell and tile a real link with a tooltip, reachable by keyboard and testable in E2E.
- **Extra taken:** owners per file and folder in File hotspots (who changed each most, with their share).
- **Declined extras:** narrowing every chart to one folder or author, change coupling (files changed together),
  release markers (tags on the time charts).
- **Part 2 picks (File hotspots):** a ranked, sortable list of files switchable to a folder tree that rolls folders
  up, no treemap (rejected: treemap + table, PLAN's first idea); a click opens History (`path:` + range +
  `merges:none` on the branch) and each row has a Files link (rejected: opening the Files view); only files that
  still exist at the branch's tip, with a note on deleted ones (rejected: listing them marked).

### Why
The user picks scope and extras at each milestone start; sequential PRs keep reviews small (as in M3–M6). Own
charts follow the app's hand-rolled UI (palette, pickers, diff viewer); each pick was the recommended option.

### How to apply
- Don't re-offer the declined extras unless the user brings them up.
- PLAN.md §8 "Stats", §9 (Charts row) and §12 M7 state these picks and the design (per-person rows instead of a
  stacked area, lockfile-only commits counting without lines so a column matches its History link, people by
  name, hotspots aggregated on the server with renames folded from the tip down, habits from the commits'
  parents); keep them in step.
- Every stats number should equal what its History link finds: a link that can't express a filter (excluded
  paths, squash vs direct) is a reason to change the count or drop the link, not to accept a mismatch. Merge links
  must not turn on First-parent (it hides what the merge brought in).

Related: [[milestone-picks]], [[files-view-picks]], [[file-tree-picks]], [[product-scope]]
