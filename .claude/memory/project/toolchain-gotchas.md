---
name: toolchain-gotchas
description: Silent failure modes in gittree's tooling (pnpm 12 release age and skill approvals, no pnpm link --global, Playwright skipping typecheck, fixed clock for ages in E2E, TanStack's streamedQuery export, fixture .repos, rebuilding dist under a running server, browser-pane keys and previews)
keywords: [gotchas, clock, clipboard, fixture-now, pnpm, approve, skills, link, global, symlink, install, typecheck, dom, playwright, tanstack, streamedQuery, vitest, fixtures, browser, preview, keyboard]
updated: 2026-12-03
---

### Rule / Fact
- **The Bash tool's PATH can put nvm's Node 18 first** (`pnpm fixtures` / `build` then die under "Node.js v18");
  the project needs ≥ 22.18: prefix `~/.nvm/versions/node/v24.18.0/bin`. Preview servers run with the app's Node.
- **pnpm 12** enforces a minimum release age (it installs a slightly older version than `npm view` shows) and holds
  packages that ship agent "skills" for approval. tsdown's and @tanstack/react-router's skills are deliberately
  unapproved; the build doesn't need them. Installing third-party agent skills into the project is the user's call —
  don't `pnpm approve --all`.
- **pnpm 12 has no `pnpm link --global`.** Put `gittree` on PATH by symlinking `dist/server/cli.js` into a PATH folder
  (`~/.local/bin` here). Node runs the link's real path, so `findWebRoot` and runtime deps resolve inside the repo.
  After code changes, `pnpm build` again; no re-link needed.
- **Playwright doesn't type-check specs**, and the root tsconfig has no DOM lib: a DOM type name such as
  `HTMLInputElement` in `test/e2e` passes Playwright but breaks `pnpm typecheck`. A global shortcut (⌘K) pressed right
  after `page.goto` can beat the app's key listener: press it inside `expect(…).toPass()` until the dialog shows. Run typecheck after editing specs;
  check DOM properties structurally (`'selectionStart' in el`). `pnpm exec playwright test` runs the last build:
  `pnpm test:e2e <spec>` rebuilds first.
- **Ages in E2E:** fixture dates are fixed (2025), so in real time every fixture branch is stale. Specs that check
  ages fix the page clock first: `page.clock.setFixedTime(new Date(fixtures.now * 1000))` (timers keep running).
  Clipboard checks need `context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin })`.
- TanStack Query 5.108 exports `streamedQuery` only as `experimental_streamedQuery`.
- `test/fixtures/.repos` (from `pnpm fixtures`) contains `*.test.ts` files; Vitest and tsconfig exclude it.
- **`pnpm build` (and `pnpm test:e2e`) replace `dist/` under a gittree that is still running** (e.g. another
  session's preview, or the user's own `gittree`: `~/.local/bin/gittree` links to this checkout's
  `dist/server/cli.js`): it keeps its old server code but serves the new web app, which fails on API fields the old
  server doesn't send. Before building, check `ps aux | grep gittree` and ask the user about their own instance
  (they stopped it for M7); restart previews after a build.
- **Web unit tests run in Node but compile with the web tsconfig (no Node types):** a test that needs a time zone
  sets it through `globalThis` (`stats.test.ts`), before any Date work, not `process.env` directly.
- **`Intl.DateTimeFormat#formatRange`** may put thin spaces (U+2009) around the en dash: match `\s–\s` in E2E
  regexes. The stats spec pins `timezoneId: 'UTC'` and `locale: 'en-US'` on its browser context.
- **Browser pane:** the `computer` tool's `key bracketright` / `type ]` deliver no `[`/`]` keydown to the page, and
  focus events don't fire while the pane's window lacks focus (`document.hasFocus()` false). Check such keys and
  focus-driven UI with `javascript_tool` or in Playwright E2E. Previews (`.claude/launch.json`) read the fixture's own
  gittree config, not `~/.config/gittree`, and pass `--new` (see [[repos-and-instance]]).

### Why
Each symptom points somewhere else (odd versions, a red typecheck after green E2E, UI that "doesn't react"), so they
are easy to misdiagnose.

### How to apply
- An "old" version after `pnpm add` is the release-age policy, not a resolution bug.
- After E2E edits: `pnpm typecheck` as well as the specs.

Related: [[build-and-runtime-gotchas]], [[product-scope]]
