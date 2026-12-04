---
name: stats-render-perf
description: Where warm Stats' time goes — 344 ms on git-lfs with the CPU 4× slower (its budget is ≤ 400 ms), 98 ms unthrottled; no single hotspot: layout from chart width reads, the activity calendar's cells, a 0.8 MB payload; the request is 15 ms
keywords: [performance, bench, stats, warm, throttle, budget, profiling, layout, useWidth, clientWidth, calendar, payload, charts]
source: profiled in M8 part 2; budget raised to 400 ms by the user (2026-12-04)
updated: 2026-12-04
---

### Rule / Fact
- `pnpm bench` on git-lfs v3.8.1 (M3 Pro): warm Stats (a reload once counted) is 98 ms unthrottled and 344 ms with
  `--throttle 4` (worst run ~420 ms). Its budget is ≤ 400 ms (PLAN §11): the user raised it from < 300 ms rather
  than make the page faster. It is the step closest to its budget.
- The stats request itself takes ~15 ms either way: the time is the page's own work.
- Profiled at 4× (Chrome trace of the warm reload), no single hotspot:
  - forced layout from the charts' `useWidth` reading `clientWidth` while rendering: ~87 ms;
  - the activity calendar: ~4,700 day cells with tooltips, ~22 ms of JavaScript plus DOM work;
  - parsing the 782 KB stats JSON (all-history range).
- Candidate fixes, none made: measure chart widths once (ResizeObserver) instead of during render, cheaper
  calendar cells, a smaller payload.

### Why
So an optimisation (if Stats grows or a run goes over 400 ms) starts from this evidence instead of profiling blind,
and nobody proposes fitting the old 300 ms the user dropped.

### How to apply
- Before optimising, re-run `pnpm bench --throttle 4` (it compares with the saved run) and re-profile: numbers
  move with the machine and Chromium.
- Warm Stats must be measured with a page reload: the query client's `staleTime` is Infinity, so navigating
  back reuses the cached data and draws nothing new.

Related: [[polish-picks]], [[stats-picks]], [[e2e-gotchas]]
