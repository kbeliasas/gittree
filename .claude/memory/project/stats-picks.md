---
name: stats-picks
description: M7 (Stats) picks — two sequential PRs, gittree's own SVG charts instead of ECharts, extra taken owners per file and folder; declined folder/author scope, change coupling, release markers
keywords: [m7, stats, picks, extras, pr-split, charts, svg, echarts, owners, hotspots, contributors, activity, habits, declined]
source: user's answers at the start of M7 (2026-12-03)
updated: 2026-12-03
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

### Why
The user picks scope and extras at each milestone start; sequential PRs keep reviews small (as in M3–M6). Own
charts follow the app's hand-rolled UI (palette, pickers, diff viewer); each pick was the recommended option.

### How to apply
- Don't re-offer the declined extras unless the user brings them up.
- PLAN.md §8 "Stats", §9 (Charts row) and §12 M7 state these picks and part 1's design (per-person rows instead of a
  stacked area, lockfile-only commits counting without lines so a column matches its History link, people by
  name); keep them in step.
- Part 2 builds on part 1: the ChangeStore already holds every counted commit's files (renames as `oldPath`) for
  hotspots; aggregate them on the server (per-file data is too big to send), and reuse `historyFor` for links.

Related: [[milestone-picks]], [[files-view-picks]], [[file-tree-picks]], [[product-scope]]
