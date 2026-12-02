# project/

- [product-scope](product-scope.md) — v1 scope (local read-only+fetch, <10k commits, TS React+Node, pnpm, tsdown) and features left out of v1. tags: scope, stack, read-only, deferred-features, tooling
- [milestone-picks](milestone-picks.md) — per-milestone picks, extras and declines (M2; M3 and M4 as 3 sequential PRs, path globs, branch picker, fetch, switcher, Cmd+K palette). tags: m2, m3, m4, picks, extras, declined
- [branch-merge-checks](branch-merge-checks.md) — "maybe merged": for-each-ref --no-merged union, git cherry, diff A...B + patch-id with fixed diff options, partial clones, stale results. tags: branches, cherry, patch-id, squash, partial
- [branches-view-picks](branches-view-picks.md) — M5 picks: two PRs, one row per branch + upstream, -D behind a warning, squash check, base picker, bulk copy, hosting link. tags: m5, branches, cleanup, squash, extras
- [build-and-runtime-gotchas](build-and-runtime-gotchas.md) — macOS git shim, process-group kill, Fastify static 403, zod validation errors, same-site localhost, Playwright CORS events. tags: gotchas, git, fastify, guard, playwright
- [toolchain-gotchas](toolchain-gotchas.md) — pnpm 12 release age/approvals, no link --global, Playwright skips typecheck (no DOM lib) and shortcut-after-goto races, fixed clock for ages in E2E, streamedQuery export, rebuild under a running server, browser-pane keys/focus. tags: gotchas, pnpm, typecheck, playwright, clock, tanstack, preview, dist
- [git-diff-gotchas](git-diff-gotchas.md) — --cc file lists, diff-tree commit-id line, log on trees/tags, literal pathspecs, quoted patch paths, full-context -U. tags: git, diff, cc, merge, pathspec
- [partial-clone-lazy-fetch](partial-clone-lazy-fetch.md) — git downloads missing objects in partial clones; GIT_NO_LAZY_FETCH, failure wordings, details fallback, 409 objects_missing, fixtures. tags: partial, blobless, promisor, read-only, offline
- [server-search-git](server-search-git.md) — path:/content:/regex: via diff-tree --stdin: echoed ids, -c merge headers, :(glob) needs literal off, -S/-G -i, bad regex, partial 409. tags: search, diff-tree, pickaxe, glob, pathspec
- [fetch-git](fetch-git.md) — git fetch under gittree: FETCH_HEAD per worktree/always rewritten, stdout vs stderr, --all w/o remotes, hanging-SSH tests. tags: fetch, FETCH_HEAD, test
- [repos-and-instance](repos-and-instance.md) — config.json/recents.json/server.json, single-instance hand-off, --new for E2E/previews, scratch folders, folders inside a repo. tags: single-instance, recents, settings, e2e
- [code-scanning](code-scanning.md) — CodeQL default setup on PRs; typed-path path-injection alerts dismissed as won't fix (user's call); no /x+$/ regexes on request input. tags: codeql, security, redos, alerts
