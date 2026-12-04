---
name: toolchain-gotchas
description: Silent failure modes in gittree's tooling (Node 18 on the Bash PATH, pnpm 12 release age and skill approvals, no pnpm link --global, rebuilding dist under a running gittree, Vite's relative outDir, TanStack's streamedQuery export, fixture .repos, TZ in web tests, formatRange spaces, Tailwind's order for same-property classes)
keywords: [gotchas, node, pnpm, approve, skills, link, global, symlink, install, dist, rebuild, vite, outDir, tanstack, streamedQuery, vitest, fixtures, timezone, intl, tailwind, class-order, text-muted]
updated: 2026-12-04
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
- **`pnpm build` (and `pnpm test:e2e`) replace `dist/` under a gittree that is still running** (another session's
  preview, or the user's own `gittree`, which links to this checkout's `dist/server/cli.js`): it keeps its old
  server code but serves the new web app, which fails on API fields the old server doesn't send. Check
  `ps aux | grep gittree` and ask the user about their own instance; restart previews after a build. E2E can run a
  scratch build instead ([[e2e-gotchas]]).
- **Vite resolves a relative `--outDir` against its root, `src/web`:** `vite build --outDir .bench/x` writes
  `src/web/.bench/x`, and the built CLI then says the web app isn't built. Pass an absolute path.
- TanStack Query 5.108 exports `streamedQuery` only as `experimental_streamedQuery`.
- `test/fixtures/.repos` (from `pnpm fixtures`) contains `*.test.ts` files; Vitest and tsconfig exclude it.
- **Web unit tests run in Node but compile with the web tsconfig (no Node types):** a test that needs a time zone
  sets it through `globalThis` (`stats.test.ts`), before any Date work, not `process.env` directly.
- **`Intl.DateTimeFormat#formatRange`** may put thin spaces (U+2009) around the en dash: match `\s–\s` in E2E
  regexes. The stats spec pins `timezoneId: 'UTC'` and `locale: 'en-US'` on its browser context.
- **Tailwind 4 orders utilities of one property alphabetically**, whatever the order in `className`: in
  `cx('text-muted', on && 'text-sky-700')` sky wins, but `text-amber-700` would lose to `text-muted`. For colours
  that replace each other, use a ternary.

### Why
Each symptom points somewhere else (odd versions, a web app that breaks after a build, a class that "doesn't
apply"), so they are easy to misdiagnose.

### How to apply
- An "old" version after `pnpm add` is the release-age policy, not a resolution bug.
- Secondary text is `text-muted` (styles.css), not a zinc grey: `test/e2e/contrast.spec.ts` checks the contrast.

Related: [[e2e-gotchas]], [[build-and-runtime-gotchas]], [[product-scope]]
