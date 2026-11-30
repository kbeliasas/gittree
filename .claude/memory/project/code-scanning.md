---
name: code-scanning
description: CodeQL (GitHub default setup) checks every PR; typed-path js/path-injection alerts are dismissed as won't fix by the user's decision; trailing-repetition regexes on request input get flagged (use trimSlashes)
keywords: [codeql, code-scanning, path-injection, redos, polynomial, regex, trimSlashes, dismiss, alerts, ci, security]
source: user's decision on PR #7 (2026-11-30)
updated: 2026-11-30
---

### Rule / Fact
- CodeQL runs as GitHub's default setup (no workflow file in the repo) on every PR. Its "CodeQL" check fails when
  the PR adds alerts; the ruleset doesn't require it (only one approving review).
- `js/path-injection` on paths the signed-in user types (open a path, folder suggestions, scan roots in Settings)
  is by design. The user chose to dismiss those alerts as "won't fix" with a comment (PR #7, alerts #3–#8), not
  to limit where paths can go.
- A regex with a repeated part anchored at the end (`/\/+$/`, `/(.)\/+$/`) on request input is flagged as
  polynomial ReDoS (`js/polynomial-redos`): use `trimSlashes` from `src/shared/paths.ts`.

### Why
The API answers only the signed-in browser on 127.0.0.1, and those calls only read (realpath, stat, readdir) with
the user's own permissions; restricting paths would break repositories on other disks. The regex finding was
real (quadratic on long runs of slashes) and cheap to fix.

### How to apply
- A PR's alerts: `gh api "repos/kbeliasas/gittree/code-scanning/alerts?pr=N"`; the check's details:
  `gh api repos/kbeliasas/gittree/check-runs/<id>/annotations`.
- New routes that take typed paths will raise new path-injection alerts: say so in the PR and ask before
  dismissing (`gh api -X PATCH …/code-scanning/alerts/N -f state=dismissed -f "dismissed_reason=won't fix"
  -f dismissed_comment=…`, comment at most 280 characters).

Related: [[repos-and-instance]], [[product-scope]]
