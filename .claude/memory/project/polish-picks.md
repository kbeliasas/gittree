---
name: polish-picks
description: M8 (Polish) picks — two PRs (dark mode + empty/error states, then pnpm bench + README), theme follows the system, part 1 extras (stopped/moved-repo screens, SHA-256 fixture, axe), part 2 (pinned git-lfs bench, README check, throttle, compare, screenshots, 1.0.0), warm Stats budget 400 ms
keywords: [m8, polish, picks, extras, dark-mode, theme, empty-states, error-states, shallow, git-missing, xcrun, sha256, axe, contrast, performance, bench, budget, git-lfs, throttle, screenshots, readme, version, release, pr-split]
source: user's answers at the start of M8 part 1 and part 2, and on the warm-Stats budget (2026-12-04)
updated: 2026-12-04
---

### Rule / Fact
- **Two PRs in sequence**, the second after the first is merged: (1) dark-mode pass + empty/error states;
  (2) performance budget + README.
- **The theme follows the system** light/dark setting (PLAN's default). Declined: a System / Light / Dark switch
  in Settings and the palette.
- **Base states (PLAN):** empty repo, shallow clone, git missing, including a clear message for macOS without the
  Command Line Tools (the `/usr/bin/git` xcrun shim fails).
- **Extras taken (part 1):** a "gittree stopped" screen; a screen for a repository moved or deleted while open;
  a SHA-256 fixture checked in every view; an axe colour-contrast check in E2E (light and dark).
- **Part 2, performance:** `pnpm bench [path]` (scripts/bench.ts) times the budget in Chromium; run by hand;
  numbers recorded in PLAN §11 and the README's Performance section; misses fixed. Without a path it measures
  **git-lfs/git-lfs pinned at v3.8.1**, cloned once into the gitignored `.bench/` (about 21 MB; the user approved
  the download). Rejected: a one-off measurement; budget assertions in E2E (flaky on a busy machine).
- **Warm Stats' budget is ≤ 400 ms**, not PLAN's first < 300 ms: with the CPU 4× slower it measured 344 ms, and
  the user raised the budget rather than make the page faster ([[stats-render-perf]]).
- **Part 2, README:** "check and tidy": every section checked against the app and fixed, status and roadmap say
  v1 is complete, a Performance section, screenshots retaken.
- **Part 2 extras (all four taken):** `--throttle <n>` (CDP CPU throttling); each run saved in `.bench/results`
  and compared with the last; `pnpm screenshots` (each view in light and dark from the fixtures,
  `docs/screenshots`, `<picture>` in the README); version 1.0.0 in package.json and the README.
- **Tagging and releasing v1.0.0 is the user's.** Don't create git tags or GitHub releases.

### Why
The user picks scope and extras at each milestone start; sequential PRs keep reviews small (as in M3–M7). Every
pick was the recommended option, and every offered extra was taken.

### How to apply
- Don't re-offer the theme switch unless the user brings it up.
- Don't propose making warm Stats faster to fit 300 ms; only a run over 400 ms is a miss.
- Cloning any other repository (for the bench or otherwise) is a download: name it and its size, and ask first.
- After UI changes that show in the README's screenshots, run `pnpm screenshots` and check the images.

Related: [[milestone-picks]], [[stats-picks]], [[product-scope]], [[stats-render-perf]], [[e2e-gotchas]]
