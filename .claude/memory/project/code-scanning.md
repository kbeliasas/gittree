---
name: code-scanning
description: CodeQL (GitHub default setup) checks every PR; js/path-injection on paths the user types to open repositories is dismissed as won't fix, on paths that must stay inside a repository it is fixed with resolve + startsWith (user's picks); trailing-repetition regexes on request input get flagged (use trimSlashes)
keywords: [codeql, code-scanning, path-injection, resolve, startsWith, sanitizer, false-positive, redos, polynomial, regex, trimSlashes, dismiss, alerts, ci, security]
source: user's decisions on PR #7 (2026-11-30) and PR #19 (2026-12-07)
updated: 2026-12-07
---

### Rule / Fact
- CodeQL runs as GitHub's default setup (no workflow file in the repo) on every PR. Its "CodeQL" check fails when
  the PR adds alerts; the ruleset doesn't require it (only one approving review).
- `js/path-injection` on paths the signed-in user types (open a path, folder suggestions, scan roots in Settings)
  is by design. The user chose to dismiss those alerts as "won't fix" with a comment (PR #7, alerts #3–#8), not
  to limit where paths can go.
- **Paths that must stay inside a repository** (the Changes view reads the working-tree file a request names):
  the user chose to fix the alerts in code rather than dismiss them (PR #19, alerts #9–#13, closed as fixed).
  Before the fs call: `const full = resolve(root, path); if (!full.startsWith(root + sep)) throw …`, then use
  `full`. CodeQL doesn't follow a zod `refine`, a `git status` listing or a realpath check on another variable.
- A regex with a repeated part anchored at the end (`/\/+$/`, `/(.)\/+$/`) on request input is flagged as
  polynomial ReDoS (`js/polynomial-redos`): use `trimSlashes` from `src/shared/paths.ts`.

### Why
The API answers only the signed-in browser on 127.0.0.1, and those calls only read (realpath, stat, readdir) with
the user's own permissions; restricting paths would break repositories on other disks. The regex finding was
real (quadratic on long runs of slashes) and cheap to fix. Guarding in-repository paths costs a few lines, keeps
the check green and also holds where a backslash is a separator (Windows).

### How to apply
- A PR's alerts: `gh api "repos/kbeliasas/gittree/code-scanning/alerts?pr=N"`; the check's details:
  `gh api repos/kbeliasas/gittree/check-runs/<id>/annotations`.
- New routes that take typed paths will raise new path-injection alerts: say so in the PR. For a path that must
  stay inside the repository, offer the resolve + startsWith fix first. Ask before dismissing (`gh api -X PATCH …/code-scanning/alerts/N -f state=dismissed -f "dismissed_reason=won't fix"
  -f dismissed_comment=…`, comment at most 280 characters).

Related: [[repos-and-instance]], [[product-scope]]
