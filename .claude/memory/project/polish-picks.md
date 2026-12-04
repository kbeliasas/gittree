---
name: polish-picks
description: M8 (Polish) picks — two PRs (dark mode + empty/error states, then perf budget + README), theme follows the system, extras: gittree-stopped and moved-repo screens, SHA-256 fixture, axe contrast check; perf as a pnpm bench script
keywords: [m8, polish, picks, extras, dark-mode, theme, empty-states, error-states, shallow, git-missing, xcrun, sha256, axe, contrast, performance, bench, readme, pr-split]
source: user's answers at the start of M8 (2026-12-04)
updated: 2026-12-04
---

### Rule / Fact
- **Two PRs in sequence**, the second after the first is merged: (1) dark-mode pass + empty/error states;
  (2) performance budget + README. Part 2's questions (which ~10k-commit repo to clone, how far the README pass
  goes) are asked at its start.
- **The theme follows the system** light/dark setting (PLAN's default). Declined: a System / Light / Dark switch
  in Settings and the palette.
- **Base states (PLAN):** empty repo, shallow clone, git missing, including a clear message for macOS without the
  Command Line Tools (the `/usr/bin/git` xcrun shim fails).
- **Extras taken (part 1):** a "gittree stopped" screen (the server is gone: say so and how to get a fresh link,
  not "Failed to fetch"); a screen for a repository moved or deleted while open (its path, Pick a repository,
  remove from Recent); a SHA-256 fixture checked in every view; an automated color-contrast check in E2E
  (axe-core, a new dev dependency, light and dark).
- **Performance budget (part 2):** a repeatable `pnpm bench <repo>` that times the server and the browser
  (Playwright) and prints each number against PLAN's budget; run by hand; numbers recorded in PLAN and README;
  misses fixed. Rejected: a one-off measurement; budget assertions in the E2E suite (flaky on a busy machine).

### Why
The user picks scope and extras at each milestone start; sequential PRs keep reviews small (as in M3–M7). Every
pick was the recommended option; of the extras, all four offered were taken.

### How to apply
- Don't re-offer the theme switch unless the user brings it up.
- Cloning a public repository for the bench is a download: name the repository and its size, and ask first.

Related: [[milestone-picks]], [[stats-picks]], [[product-scope]]
