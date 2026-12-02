---
name: branch-merge-checks
description: How the Branches view's "maybe merged" checks use git cherry, three-dot diff and patch-id (verified on git 2.50), and their pitfalls (diff options, partial clones, stale results)
keywords: [branches, maybe-merged, cherry, patch-id, squash, rebase, no-merged, partial, contents_missing, three-dot, diff]
updated: 2026-12-02
---

### Rule / Fact
- Server side: `src/server/branches/checks.ts`, route `GET /api/repos/:id/branches/checks`; client: `hints.ts`.
- Which branches: `git for-each-ref --no-merged=<base> --no-merged=<twin>` lists refs reachable from **neither**
  (union semantics, matching the graph's "merged").
- Rebased / cherry-picked: `git cherry <against> <tip>` (`-` = a copy with the same patch id is in the base).
  It leaves merge commits out, and exits early when one side is empty, so it reads no contents then.
- Squash: one `git patch-id --stable` over `commit <tip>\n` + `git diff <against>...<tip>` + `git log -p
  --no-merges --format='commit %H' <tip>..<against> -- <files>`; a candidate with the tip's patch id is the squash
  commit. Both diffs run with the same explicit options (`--no-renames --no-ext-diff --no-textconv --binary`), so
  the user's diff config (rename detection, external diff, textconv) can't make the two sides differ.
- No net change (`git diff --name-only <against>...<tip>` empty) counts as maybe merged too.
- `<against>` is the base's twin when the twin contains the base (`rev-list --count twin..base` is 0), else the base.

### Why
Probed on scratch repos and the fixtures while building M5 part 2. A squash that needed conflict fixes (or whose
context changed in the base) has another patch id: false negatives only, never a false "merged".

### How to apply
- Partial clones: cherry fails "unable to read <oid>", the diff "could not fetch … from promisor remote" →
  `contents_missing` per branch. The `partial` fixture can't trigger it (all its branches are merged), so
  `checks.test.ts` stubs the runner.
- The client uses a check only while the ref still points at its `tip`, and only if the payload's snapshot equals
  the graph's.
- Fixture `branches`: SHOP-8 squashed (`squash-commit`), SHOP-9 rebased, chore/logging 1 of 2 picked.

Related: [[branches-view-picks]], [[partial-clone-lazy-fetch]], [[git-diff-gotchas]]
