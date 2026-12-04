---
name: repos-and-instance
description: gittree's own files (config.json, recents.json, server.json), single-instance hand-off and --new, and how tests and previews must work around them (scratch folders, --new, folders inside a repo)
keywords: [single-instance, server.json, recents, config.json, scan-roots, handoff, --new, previews, e2e, scratch, tempConfigDir, settings, revision, launch.json]
updated: 2026-12-03
---

### Rule / Fact
- Stats keep each commit's changes in the cache folder (`defaultCacheDir()`: `$XDG_CACHE_HOME/gittree`, else
  `~/.cache/gittree`), `changes/<repo id>.json`, mode 600; `createApp` without `cacheDir` keeps them in memory
  (tests). E2E `startGittree` and every launch.json preview set `XDG_CACHE_HOME` under the fixtures' `.home`, so
  they never write the user's cache.
- gittree keeps three files in its settings folder (`defaultConfigDir()`, always absolute): `config.json` (written
  only by Settings' Save or "Add as a scan root", keeping unknown keys, refused when the revision changed),
  `recents.json` (touched whenever a repo opens, also by every CLI start) and `server.json` (mode 600, written by a
  server started without `--new`).
- A second `gittree` (same build hash of cli.js/cli.ts) hands its path to the running server via `POST /cli/open`
  and exits; `--new` neither hands off nor writes server.json.
- A typed folder inside a repository, even a gitignored one like `test/fixtures/.repos`, opens the enclosing
  repository (`rev-parse` searches upward).

### Why
Without `--new`, every gittree sharing an `XDG_CONFIG_HOME` hands its path to the first one and exits: E2E specs
running in parallel workers and the `.claude/launch.json` previews (which share the fixtures' config home) broke
each other. Recents and scans write on routes that look read-only, which the read-only test would flag if they
wrote under the fixtures root.

### How to apply
- E2E `startGittree` and every launch.json preview pass `--new`; a spec that asserts on Recent uses its own
  `configHome` (repos.spec.ts copies the fixture Jira config).
- Vitest: settings folders come from `tempConfigDir()` (makeTestApp's default), files from `inject('scratch')`
  (removed after the run); never under `fixtures.root`.
- Trying "folder → scan root" by hand: use a folder outside any repository (e.g. the session scratchpad with a few
  `git init`s), not `test/fixtures/.repos`.
- `expect.poll` throws inside `beforeAll`; poll by hand there (cli.test.ts `linkFrom`).
- Previews write recents.json and scan roots into `test/fixtures/.repos/.home/.config/gittree`; `pnpm fixtures`
  resets it.

Related: [[toolchain-gotchas]], [[e2e-gotchas]], [[fetch-git]], [[milestone-picks]]
