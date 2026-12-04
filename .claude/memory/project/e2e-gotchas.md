---
name: e2e-gotchas
description: Playwright E2E traps in gittree (no DOM types in specs, shortcut-after-goto races, last build vs dist/ under a running gittree and GITTREE_E2E_CLI, frozen clock, one-time sign-in links, waiting before axe, browser-pane keys/focus)
keywords: [e2e, playwright, typecheck, dom, evaluate, shortcut, dist, GITTREE_E2E_CLI, scratch-build, clock, clipboard, sign-in, axe, contrast, browser-pane, preview, focus]
updated: 2026-12-04
---

### Rule / Fact
- **Specs aren't type-checked by Playwright, and the root tsconfig has no DOM lib:** a DOM type name, or a DOM
  global inside `page.evaluate(() => window…)`, passes Playwright but breaks `pnpm typecheck`. Pass a string
  (`page.evaluate('window.dispatchEvent(new Event("focus"))')`) or check properties structurally
  (`'selectionStart' in el`).
- **A global shortcut (⌘K, ⌘P) right after `page.goto`** can beat the app's key listener: press it inside
  `expect(…).toPass()` until the dialog shows.
- **`pnpm exec playwright test` runs the last build; `pnpm test:e2e` rebuilds `dist/`**, which a running gittree
  (a preview, the user's own) serves from. To leave `dist/` alone: `vite build --outDir <dir>/dist/web
  --emptyOutDir`, `tsdown --out-dir <dir>/dist/server`, then `GITTREE_E2E_CLI=<dir>/dist/server/cli.js`.
- **Ages:** fixture dates are fixed (2025); specs that check ages fix the page clock,
  `page.clock.setFixedTime(new Date(fixtures.now * 1000))` (timers keep running). Labels like "fetched next year"
  in such pages are the frozen clock, not a bug. Clipboard checks need
  `context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin })`.
- **Sign-in links work once:** a second `goto(authUrl)` gets the "already used" page. After signing in, navigate by
  URL.
- **axe (`test/e2e/contrast.spec.ts`)** measures the page as it is: move the mouse away (hover colours) and wait
  for colour that arrives late (Shiki's `data-highlighted`, Stats' body without `opacity-60`, Branches'
  `[data-checking]` gone), or it reports half-loaded states.
- **Browser pane:** the `computer` tool's `key bracketright` / `type ]` deliver no `[`/`]` keydown, and focus events
  don't fire while the pane's window lacks focus. Check such keys and focus-driven UI with `javascript_tool` or in
  Playwright. Previews (`.claude/launch.json`) read the fixture's own gittree config and pass `--new`.

### Why
Each symptom points elsewhere (a red typecheck after green E2E, UI that "doesn't react", a sign-in that fails the
second time, contrast findings that vanish on a rerun).

### How to apply
- After editing specs, run `pnpm typecheck` as well as the specs.
- Before a build into `dist/`, check `ps aux | grep gittree` (see [[toolchain-gotchas]]), or use a scratch build.

Related: [[toolchain-gotchas]], [[build-and-runtime-gotchas]], [[repos-and-instance]]
