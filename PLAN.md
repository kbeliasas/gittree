# GIT_TREE (`gittree`) — plan for a local, interactive git history explorer

Draft · 2026-11-26 · decisions below come from the planning Q&A

## 1. What it is

`gittree [path]` starts a small server on 127.0.0.1 and opens the browser. You explore any repository on your
machine: how branches forked and merged, what each commit changed, where something happened, which branches are
stale, who works where, and how a file evolved line by line. It never changes your branches, index or working
tree; the only write is an explicit **Fetch**.

Questions v1 answers:

- *How did this branch fork and merge?* → commit graph, hover highlighting, focus modes
- *What exactly changed here?* → commit details and diffs
- *Where and when did X happen?* → search and filters (text, author, date, path, content, Jira key)
- *Which branches can go?* → Branches view (stale, merged, upstream gone)
- *Who works on what, when, and where is the churn?* → Stats
- *Who wrote this line, and why?* → File history and blame

Added after v1, at the user's request:

- *What haven't I committed yet?* → Changes view (conflicts, staged, unstaged and untracked files, with their diffs,
  and the stashes), an "Uncommitted changes" row above HEAD in History, a count next to Changes in the nav

## 2. Decisions

| Topic | Decision | Why |
|---|---|---|
| Users & runtime | Personal local tool: CLI → server on 127.0.0.1 → browser | No hosting or login; a clean HTTP API keeps a hosted version possible later |
| Data source | Local repos through the `git` CLI | Full fidelity (all refs, merges, renames, `.mailmap`), fast, offline |
| Repo size | Under 10k commits | The whole graph loads in one request and is laid out in the browser; no indexing service |
| Main view | Vertical lanes + commit list; details and diff panel on the right | Best for reading history; row virtualization keeps it smooth |
| Git actions | Read-only + Fetch | Can't lose work; Fetch keeps `origin/*` current so stale-branch data is right |
| Stack | TypeScript: React (Vite) + Node (Fastify) | One language and shared types end to end; strongest ecosystem for graph, diff and chart UI |
| Opening repos | One running app with a repo switcher (recents + repos found under scan roots); `gittree <path>` opens one directly | Switch repos without restarting |
| Interactions | Hover highlights a branch line · click for details · filter & focus | Your picks |
| Stats | Contributors over time · activity heatmap + punch card · file hotspots · branch & merge habits | Your picks |
| Extras | Jira issue links · file history & blame | Your picks |

**Not in v1** (deselected; easy to add later): comparing branches (the Branches view only shows ahead/behind
counts), comparing two arbitrary commits, minimap, time-travel playback, live file-watching refresh, graph export,
hosting APIs / clone-by-URL / browser-only mode, any write action beyond fetch, multi-user hosting, optimizations
for repos over 10k commits.

## 3. Core flows

1. **Open.** `gittree ~/code/shop` → History opens with HEAD selected. If gittree is already running, the CLI hands
   the path to it and opens a tab instead of starting a second server. Outside a repository, the home page lists
   recent and scanned repositories; the repository's name in the header switches between them.
2. **Read the topology.** Hover a commit → its branch line lights up and the rest dims. Click a merge →
   "Merged feature/login: 12 commits over 3 days", with those commits highlighted. *Topology only* collapses history
   to branch tips, tags, forks and merges; *First-parent* shows main as a sequence of merges.
3. **Inspect a commit.** Message, author and committer, parents and children, branches and tags that contain it,
   Jira links, changed files with +/−; click a file for its diff (split or unified).
4. **Find something.** `author:alice path:src/api login` dims non-matching commits (topology stays visible) or hides
   them (the graph is re-linked through the nearest matching ancestors). `content:"parseToken"` runs a pickaxe
   search with progress and cancel.
5. **Tidy branches.** The Branches view lists stale, merged and upstream-gone branches with ahead/behind vs main; a
   click focuses the branch in the graph; cleanup commands are offered for copying — the app never runs them.
6. **Get insights.** Stats view; every bar, cell and tile links to the filtered history behind it.
7. **Dig into a file.** History across renames plus blame; click a blame chunk to jump to its commit; *Blame before
   this change* walks further back.
8. **Check uncommitted work** (after v1). The Changes view lists what `git status` would: conflicts while a merge or
   rebase waits, then staged, unstaged and untracked files; a click shows that file's diff. The stashes follow, each
   opening the files it saved. In History an "Uncommitted changes" row sits right above HEAD's commit, and the nav
   says how many files are changed. The working tree is read again when the window regains focus and on Refresh.

## 4. Screens

History (home):

```
┌──────────────────────────────────────────────────────────────────────────────────────┐
│ [my-repo v]  main   Cmd+K   Search: author:alice path:src/api login   [Fetch]        │
│ Order: (Date|Topo)   [ ] First-parent   [ ] Topology only   Matches: (Dim|Hide)      │
│ Branches: all local + origin/*  [edit]                9,412 commits · fetched 3d ago │
├──────────┬─────────────────────────────────────────────────┬─────────────────────────┤
│ History  │ ●     Merge 'feature/login'   main     alice 2h │ a1b2c3d · alice · 2h    │
│ Branches │ ├─╮                                             │ Merge 'feature/login'   │
│ Files    │ │ ●   SHOP-12 Add login form  feature… alice 3h │ Parents 7a6b5c4 9f8e7d6 │
│ Stats    │ │ ●   Login API client                 alice 5h │ Merged  2 commits · 5h  │
│ Settings │ ● │   Fix typo in README               bob   6h │ In      main            │
│          │ ├─╯                                             │ Jira    SHOP-12 (link)  │
│          │ ●     Release 1.2.0           v1.2.0   bob   2d │ Files (3)       [Split] │
│          │ ●     Initial commit                   bob   5d │ M src/api/login.ts  +40 │
│          │                                                 │ A src/ui/Login.tsx  +88 │
│          │                                                 │ D old/auth.js       -52 │
└──────────┴─────────────────────────────────────────────────┴─────────────────────────┘
```

- Hover a row: its branch line stays bright, everything else dims. Alt+hover: all ancestors.
- Click a ref badge: focus that branch (its own commits highlighted, fork point marked).
- Click a file: the right panel widens into a full diff view; Esc returns.
- Something uncommitted: an "Uncommitted changes" row right above HEAD's commit, wherever that is in the list, joined
  to it by a dashed line. Selected, it shows the Changes view's summary and groups on the right; a file's diff opens
  as a commit's does (§8 Uncommitted changes).

Changes (after v1, the user's request): the uncommitted files grouped as `git status` groups them on the left,
the selected one's diff on the right:

```
┌──────────────────────────────────┬───────────────────────────────────────────────────────────────────────────┐
│ main 872ef43 · read just now     │ Unstaged · the working tree against the index   (Split|Unified) [ ] ws    │
│ 1 commit ahead of origin/main    │ M src/both.ts                               +1 −1  [History] [Copy path]  │
├──────────────────────────────────┼─────────────────────────────────────┬─────────────────────────────────────┤
│ Staged 5                         │ 4   export const both4 = 4;         │ 4   export const both4 = 4;         │
│   D docs/drop.md              −3 │ 5 − export const both5 = 5;         │ 5 + export const both5 = 50;        │
│   R src/renamed.ts ← old…  +1 −1 │ 6   export const both6 = 6;         │ 6   export const both6 = 6;         │
│ Unstaged 5                       │                                     │                                     │
│  [M src/both.ts           +1 −1] │                                     │                                     │
│   M src/util.ts               +1 │                                     │                                     │
│ Untracked 6                      │                                     │                                     │
│   A TODO.md                   +3 │                                     │                                     │
│ Stashes 2                        │                                     │                                     │
│ ▸ stash@{0} WIP on main: Tun… 1h │                                     │                                     │
│ ▸ stash@{1} On feature/cache… 4h │                                     │                                     │
└──────────────────────────────────┴─────────────────────────────────────┴─────────────────────────────────────┘
```

- During a merge, rebase, cherry-pick, revert, `git am` or bisect, a note under HEAD says so, and a Conflicts group
  comes first, each file with its kind (both modified, deleted by them, …).
- A file staged and then edited again is in Staged and in Unstaged, each with its own diff.
- The stashes come last, newest first. One opens under itself, listing what `git stash show` lists and then the
  untracked files it saved; a file's diff shows on the right.

Branches (one row per branch: a local branch with the remote branch it tracks; `vs main` = commits ahead / behind;
the selected branch on the right):

```
┌────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ Show (Local|Remote|All)  [Stale 3] [Merged 1] [Maybe 2] [Gone 2]  [filter]   vs [main ▾]           │
├───────────────────────┬──────┬─────────┬────────┬──────────┬──────────────┬────────────────────────┤
│ Branch                │ Last │ vs main │ Merged │ Upstream │ Status       │ feature/SHOP-3-search  │
├───────────────────────┼──────┼─────────┼────────┼──────────┼──────────────┤ local · SHOP-3 ↗       │
│ main ⇅  HEAD          │ 2d   │ —       │ —      │ ↑1       │              │ Focus in History →     │
│ feature/payments ⇅    │ 3d   │ +3 / −2 │ no     │ ↑1       │ active       │ Merged  yes, 14eb9a3   │
│ origin/hotfix/typo    │ 1mo  │ +1 / −2 │ no     │ —        │ aging        │ Forked  cfcee60, 7mo   │
│ bugfix/null-check     │ 2mo  │ +1 / −3 │ no     │ gone     │ gone aging   │ Status  merged stale   │
│ release/1.x ⇅         │ 3mo  │ +1 / −3 │ no     │ ↓1       │ stale        │ Delete it              │
│ feature/SHOP-3-search │ 5mo  │ +0 / −5 │ 5mo    │ none     │ merged stale │ git branch -d feature… │
│ feature/SHOP-7-export │ 6mo  │ +2 / −8 │ no     │ none     │ stale        │ [Copy commands]        │
└───────────────────────┴──────┴─────────┴────────┴──────────┴──────────────┴────────────────────────┘
```

Files — the revision's file tree on the left (the user's pick after M6), then a file's commits (renames
followed), and on the right blame at the selected one (Blame, the default; the user's pick) or what it changed
(Diff):

```
┌────────────────────┬────────────────────────────────────────────────────────────────────────────────────────┐
│ [Filter files]   « │ src / api / login.ts  at main  [Find file ⌘P]       [Show in History] [GitHub ↗]       │
├────────────────────┼──────────────────────────────┬─────────────────────────────────────────────────────────┤
│ ▸ assets           │ M Add login form      +40 −2 │ 9f8e7d6 Add login form       (Diff|Blame) [ ] ignore ws │
│ ▾ src              │   9f8e7d6 alice · 3h         │ 9f8e7d6 alice  3h │ 12 │ export async function login(   │
│   ▾ api            │ M Login API client    +12    │                   │ 13 │   user: string, pass: string   │
│    [login.ts]      │   3c4d5e6 alice · 5h         │ e4f5a67 bob    9d │ 14 │ ) {                            │
│   ▸ ui             │ R Move auth            +1 −1 │ 3c4d5e6 alice  5h │ 15 │   const res = await post(url)  │
│ ▸ test             │   e4f5a67 bob · 9d           │                   │ 16 │   return parse(res)            │
│   README.md        │   renamed from auth.ts       │ e4f5a67 bob    9d │ 17 │ }                              │
└────────────────────┴──────────────────────────────┴─────────────────────────────────────────────────────────┘
```

A folder (picked in the tree, the finder or the path above) lists the commits that changed something inside it;
on the right, the selected commit's files in the folder and one's diff.

Stats (M7):

```
┌──────────────────────────────────────────────────────────────────────────────────────────────────┐
│ Range [Last 12 months ▾]  Branch [main ▾]  [Excluding 14 patterns ▾]  (Weeks|Months)  17 commits │
├──────────────────────────────────────────────────────────────────────────────────────────────────┤
│ Commits 17 · People 4 · Lines changed +129 −31 · Days with commits 16                            │
│ Contributors over time                                                  (Commits|Lines) [Table]  │
│   Everyone     17 commits  ▇▅▃ ▂ ▂ ▂   ▂        ▃                  ▂   (columns per week, axis)  │
│   Bob Jones     5 commits  ▃▂            ▂        ▂                    (one row per person, one   │
│   Carol Nguyen  5 commits  ▂  ▃  ▂ ▂                                    shared scale)            │
│ Activity  16 days with commits · busiest: Wed, Jan 15, 2025 (2 commits)                 [Table]  │
│   calendar: a square per day, Mon–Sun rows        punch card: weekday × hour, author's own clock │
│ File hotspots  11 files changed in 5 folders                                    (List|Folders)   │
│   File ↓commits     Commits  Lines changed  ▬▬▬▬     Changed most by                       Files │
│   src/app.ts              3       +15 −0    ▬▬▬▬▬▬   Bob Jones 67% · Carol Nguyen 33%      Files │
│   src/lib/util.ts         2       +21 −0    ▬▬▬▬     Carol Nguyen 100%                     Files │
│ Branch & merge habits  how commits landed on main                                       [Table]  │
│   Merges 2 · Squash merges 1 (estimated) · Direct commits 12 · Branches lived 7 days (median)    │
│   stacked columns per week: merges, squash merges, direct commits                                │
│   how long merged branches lived (histogram)       longest-lived: feature/cart 10 days, …        │
└──────────────────────────────────────────────────────────────────────────────────────────────────┘
```

## 5. Architecture

```
Browser · React SPA  (History · Changes · Branches · Files · Stats · Settings)
  │  URL holds all view state · TanStack Query cache · Web Worker: layout (whole graph, search matches)
  │
  │  HTTP/JSON (+ NDJSON streams for search and fetch) · 127.0.0.1 only · session-token cookie
  ▼
Node server · Fastify
  │  auth + Host/Origin check → routes → repo registry → git runner → parsers → caches
  │
  │  spawn `git` (allowlisted read commands + fetch) · no shell · GIT_OPTIONAL_LOCKS=0
  ▼
git CLI → .git on disk   ~/.config/gittree (config.json, recents.json, server.json)   ~/.cache/gittree (numstat cache)
```

- **git CLI, not a JS git library.** It is the fastest and most complete option (commit-graph files, packfiles,
  rename detection, blame, `.mailmap`, worktrees, SHA-256 repos) and it is already on every machine that has repos.
  JS libraries (isomorphic-git, nodegit) are slower, need native builds, or lack blame and rename detection.
- **Read-only guard.** The runner only accepts allowlisted subcommands (`log`, `show`, `diff`, `diff-tree`,
  `status` (`--porcelain=v2` only), `rev-parse`, `rev-list`, `for-each-ref`, `ls-tree`, `cat-file`, `blame`, `cherry`, `patch-id`, `symbolic-ref`,
  `config --get`, plus `fetch`). Arguments are arrays, never a shell string; user input (refs, paths, patterns)
  goes after `--end-of-options` or `--`. Environment: `GIT_OPTIONAL_LOCKS=0` (never takes `index.lock` while your
  IDE works), `GIT_TERMINAL_PROMPT=0`, `GIT_LITERAL_PATHSPECS=1` (file names with `*`, `[` or a leading `:` stay
  literal), `GIT_NO_LAZY_FETCH=1` (in a partial clone git never downloads missing objects; what needs them says
  they aren't stored locally; git 2.44+, older git ignores it), `LC_ALL=C`, `core.quotepath=off`,
  `diff.autoRefreshIndex=false` (`git diff` against the working tree would otherwise rewrite `.git/index` to record
  new timestamps, `GIT_OPTIONAL_LOCKS=0` or not). Diffs run with `--no-ext-diff --no-textconv`. Comparing the
  working tree (Changes view) runs the repository's clean filters, git-lfs's say, as any `git status` does.
- **Localhost safety.** Bind 127.0.0.1 on a random free port. The CLI opens a URL with a one-time token that the
  server swaps for an HttpOnly, SameSite=Strict cookie; every request needs it, the Host header must be
  `127.0.0.1:<port>` or `localhost:<port>` (blocks DNS rebinding), and there is no CORS. Without this, any web page
  you visit could read your source code through the API. Cookies aren't port-scoped, so the cookie name includes the
  port; and since another port on 127.0.0.1 counts as *same-site*, `Origin` and `Sec-Fetch-Site` are checked too:
  other local pages can't call the API even while you're signed in.
- **Caching.** Commits are immutable, so details, diffs, blame and per-commit numstat are cached by SHA (in-memory
  LRU; numstat also on disk). Graph, branch and stats results are keyed by a *refs snapshot* — a hash of
  `for-each-ref` output + HEAD — and recomputed only when refs move.
- **Refresh.** A Refresh button, plus a cheap check when the tab regains focus: if the refs snapshot changed, a
  "History changed — reload" banner appears. No file watching (live refresh was deselected). Refresh reloads at
  once when something moved (else it says "Up to date"); the banner's Reload keeps the URL, so selection, search
  and view stay, and ✕ hides it until the snapshot changes again. Only ref-dependent queries reload (repository
  summary, graph, message bodies); commits, diffs and trees are keyed by hash, searches by snapshot. Uncommitted
  changes change without any ref moving: one read feeds the Changes view, History's "Uncommitted changes" row and
  the count in the nav, and runs again when a view showing them opens, when the window regains focus (at most once
  a second) and on Refresh, in every view of the repository.
- **Compact graph payload.** Parents as row indices, authors de-duplicated, numeric timestamps: ~10k commits is
  about 1.5 MB of JSON, a few hundred KB gzipped.

## 6. Git commands and API

| Need | Command (simplified) |
|---|---|
| Graph | `git log --branches --remotes --tags HEAD --date-order --format=%H%x00%P%x00%aN%x00%aE%x00%at%x00%ct%x00%s%x1e` |
| Refs + upstream state | `git for-each-ref --format=%(refname)%00%(objectname)%00%(*objectname)%00%(upstream)%00%(upstream:track) refs/heads refs/remotes refs/tags` |
| HEAD, default branch | `git symbolic-ref -q HEAD` · `git rev-parse HEAD` · `git symbolic-ref refs/remotes/origin/HEAD` |
| Message bodies (search) | `git log --<order>-order --max-count=<limit> --format=%H%x00%b%x00 --stdin` (the snapshot's tips), loaded when the search is first used |
| Commit details | `git log -1 --date=raw --format=%H%x00%P%x00%aN…%cd%x00%B <sha>` |
| Changed files | `git diff-tree -r -z -M --raw --numstat <parent> <sha>` (`--root <sha>` for root commits) · sizes from `git cat-file --batch-check` · a partial clone without the contents: `--raw --no-renames` (no counts, no renames) |
| One file's diff | `git diff-tree -p -U<n> [-w] [-M] <parent> <sha> -- [<old path>] <path>` — whole file as context up to 1 MiB, else `-U3` |
| Conflict resolutions | `git diff-tree -r -z --cc --raw -p <merge>` — files without a `--cc` hunk (clean 3-way merges) are left out |
| Path / content search | The graph page's commits (`rev-list --<order>-order --max-count --stdin`) in batches through `git diff-tree --stdin -r --root --no-renames --name-only --format=%x01%H` plus `-c -- <path>` (`:(glob)<path>` for globs) · `-S<text>` · `-G<regex> [-i]` |
| Files at a commit | `git ls-tree -r -z --name-only <sha>` |
| File history | What the path is at the revision: `git ls-tree -z <sha>^{commit} -- <path>` · its commits: `git log -z -c --raw --numstat -M --follow --max-count=10001 --format=… <sha> -- <path>` (a folder: no `--follow`; a partial clone without the contents: `--raw --no-renames`, no counts, renames not followed) |
| Blame | `git blame --porcelain --root [-w] [-M -C] --ignore-revs-file= [--ignore-rev=<hash>…] <sha> -- <path>` with `-c blame.markIgnoredLines=true -c blame.markUnblamableLines=true` (porcelain then marks `ignored` / `unblamable` lines). The empty `--ignore-revs-file=` drops the user's `blame.ignoreRevsFile` (a working-tree file); the hashes come from `.git-blame-ignore-revs` at the blamed commit (`cat-file --batch` of `<sha>:.git-blame-ignore-revs`), kept where `cat-file --batch-check` finds `<hash>^{commit}`. No `--end-of-options`: blame finds `--` itself, so its one revision must be a full hash. Before it: `ls-tree -l` (kind, size: files over 4 MB aren't blamed) and `cat-file --batch` of the blob (a NUL in the first 8000 bytes: binary). The tint's old end: `git log --max-parents=0 --format=%at <sha>` |
| Line history | `git log -L<start>,<end>:<path> --format=… --max-count=501 <sha>` (the path goes inside `-L`, checked like other paths; git refuses pathspecs next to it). It follows renames itself; merges are listed without a patch |
| Maybe merged (Branches view) | Branches the base doesn't reach: `git for-each-ref --no-merged=<base> --no-merged=<its twin>` · rebased or cherry-picked: `git cherry <base> <branch>` (copies marked `-`) · squash-merged: `git diff <base>...<branch>` and the base's commits since the fork that touch those files (`git log -p <branch>..<base> -- <files>`) through one `git patch-id --stable` · no changes: `git diff --name-only <base>...<branch>` is empty |
| Stats input | The ref's commits, merges included: `git log --date-order --date=raw --format=%H%x00%P%x00%aN%x00%aE%x00%ad%x00%s%x00 --stdin` (the ref's commit, or every tip); the files at its tip (with every ref, the default branch's): `git ls-tree -r -z --name-only <tip>`. What each commit other than a merge changed, from the range's oldest up to the tip (the newer ones tell where renames took files), when not cached yet: `git diff-tree --stdin -r -z --root -M --numstat --format=%x01%H` in batches (50 first, then 500, two at once), cached per commit in memory and in `~/.cache/gittree/changes/<repo id>.json`; a partial clone without the contents: `--no-renames --name-only` (no lines), kept in memory only. Merges, the first-parent line and what each merge brought in come from those parents: no more git calls |
| Uncommitted changes | `git status --porcelain=v2 -z --branch --untracked-files=all --find-renames` · line counts: `git diff --cached -M -z --numstat` (the index against HEAD) and `git diff -z --numstat` (the working tree against the index) · sizes: `git cat-file --batch-check` (HEAD's and the index's blobs) and `lstat` · untracked files: `lstat`, and read from disk to count lines up to 4 MiB each and 32 MiB per request (a NUL in the first 8000 bytes: binary); at most 5,000 listed · what is in progress: files in the worktree's git dir (`MERGE_HEAD`, `MERGE_MSG`, `rebase-merge/`, `rebase-apply/`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `BISECT_START`) |
| One uncommitted file's diff | Staged: `git diff --cached -z --raw --no-abbrev [-M] -- [<old path>] <path>`, then `git diff --cached -p -U<n> [-w] [-M] -- …` · unstaged: the file's record from `git status --porcelain=v2 -z --untracked-files=no -- <path>` (`git diff --raw` would list a file that was only touched), then `git diff -p -U<n> [-w] -- <path>` · a conflict: `git diff -p [-w] -- <path>`, a combined diff of ours and theirs against the working tree (none when a side deleted the file) · untracked: listed by `git status … -- <path>`, then read from disk (a symlink: its target) |
| Stashes | `git for-each-ref --format=%(refname) refs/stash` (nothing: no stashes, and `git log` would fail), then `git log --walk-reflogs --format=%H%x00%P%x00%ct%x00%gs%x00 refs/stash`: the stash commit, its parents (the commit it was made on, the index's commit, and the untracked files' commit when it saved any), when it was made, and its reflog subject (`WIP on <branch>: <commit> <subject>` or `On <branch>: <message>`) · a stash's files come from the commit endpoints: the stash commit against its first parent (what `git stash show` lists), and the untracked files' commit, a root commit, against the empty tree |
| Fetch | `git fetch --all --prune --progress` (`-c core.askPass=`, see §8) · what changed = `for-each-ref` before vs after · last fetch time = newest mtime of `FETCH_HEAD` (the worktree's, and the main worktree's: `rev-parse --git-path FETCH_HEAD --git-common-dir`) |

Ahead/behind counts, "merged?", "contained in", children and merged-commit lists are computed in the browser's
worker from the commit graph — no extra git calls.

Endpoints (`:id` is a short hash of the repo's absolute path, resolved only for repositories gittree lists:
opened since it started, recent, or in a scan root; the client sends raw paths only to open a repository or to
complete one):

| Endpoint | Returns |
|---|---|
| `GET /api/repos` · `POST /api/repos {path}` | Recent repositories (newest first) and the scan roots' others (by name), each root's count or problem · open a typed path (`~` allowed): the repository it is in (now recent), or a folder with the number of repositories in it (not searched for the home folder or a disk's root) and whether it is a scan root; 400 `path_not_found` / `not_a_directory` |
| `POST /api/repos/:id/open` · `DELETE /api/recents/:id` · `POST /api/scan` | The repository's page opened: first in Recent · take it off Recent · scan the scan roots again (answers the new list) |
| `GET /api/fs/dirs?path` | Folder names that complete a typed path (hidden ones once their dot is typed), each marked if it is a repository; never files |
| `GET /api/repos/:id/graph?order=date\|topo&limit&cursor` | Snapshot id, HEAD, default branch, refs, commits — one page (default 10,000 commits); `page.next` continues it |
| `GET /api/repos/:id/snapshot` | `{ snapshot }`: the current refs snapshot (focus check, Refresh) |
| `GET /api/repos/:id/messages?order&limit` | Message bodies (after the subject) of the graph's first page, by hash, for search |
| `GET /api/repos/:id` | HEAD, shallow, commit count, web links for commits and branches (from `origin`'s URL, no API calls), remote names, last fetch time |
| `GET /api/repos/:id/commits/:sha?parent=1\|2…\|cc` | Full message, author and committer (with time zones), parents, changed files with status, +/−, renames, modes and sizes |
| `GET /api/repos/:id/diff?sha&parent&path&ws` | Parsed hunks for one file (`path` must be in the commit's file list) |
| `GET /api/repos/:id/search?kind=path\|content\|regex&value&flags&order&limit` | NDJSON: progress events with the commits matched so far, then `done` (or `error`); git stops when the client disconnects. 400 `bad_regex`, 409 `objects_missing` before streaming |
| `GET /api/repos/:id/tree?at` · `file-history?path&at` · `blame?path&at&ws&moves&skip` · `line-history?path&at&start&end` | File list (M3, for `path:` suggestions, the finder and the file tree) · what the path is at `at` (file, symlink, submodule, folder or missing) and its commits up to `at`, newest first: each with the file's status, name (old name at renames) and +/−, or for a folder how many files inside changed; merges only where the path differs from every parent; cached by commit and path; `contentsMissing` in a partial clone · the file's lines, porcelain groups (commit, lines, where they are in that commit's version, its file name there, `previous` commit and name, `ignored` / `unblamable`), the commits' author, time and subject, the repository's first commit time (the tint), what `.git-blame-ignore-revs` lists; `binary`; 413 `file_too_large` over 4 MB; cached by commit, path and options · the commits that changed lines `start`–`end` (at most 1,000) of the version at `at`, newest first (at most 500), each with its name, status, where the lines are in its version and its patch of them; cached. 404 `path_not_found`, 400 `not_a_file` (folders, submodules), 400 `bad_range`; partial clones 409 `objects_missing` |
| `GET /api/repos/:id/branches/checks?base&kind` | "Maybe merged" checks of every branch the base branch (default: the default branch) doesn't reach: per branch and tip, its own commits, how many have copies in the base, whether it changes anything, the squash commit; or `contents_missing` (a partial clone) or `failed`. Cached per snapshot and base |
| `GET /api/repos/:id/stats?ref&since&until&excl` | NDJSON (like search): `progress` while commits are counted for the first time (done of total), then `done` with the ref's commits in the range (merges left out), each with author (by name after `.mailmap`), author time and UTC offset, and lines and files changed outside the excluded paths; plus the ref's whole history span, the branches and tags to pick from, and what the excluded paths left out; File hotspots (every changed file and folder at the tip with commits, lines, owners and the file's older names; deleted files summed up; at most 20,000 files, the busiest); Branch & merge habits (the first-parent line's commits in the range with how each landed, and its merges with what they brought in). `ref`: a branch or tag, `*` for every ref, the default branch when absent; `since`/`until`: author-date bounds in unix seconds; `excl=0` counts the excluded paths too. 404 `ref_not_found` before streaming. Finished stats are cached per refs snapshot and request |
| `GET /api/repos/:id/changes` · `GET /api/repos/:id/changes/diff?area&path&old&ws` | HEAD, its upstream (ahead and behind, or gone), what is in progress (merge, rebase with its step, cherry-pick, revert, `git am`, bisect) and the files of each group: conflicts (with their kind), staged, unstaged, untracked (at most 5,000; `untrackedTotal` counts them all), each with status, modes, sizes and +/− · one file's diff in one group (`old`: a staged rename's old path). 404 `file_not_changed` when the file has no such change (any more), 413 `file_too_large` for an untracked file over 4 MiB, 400 `no_working_tree` for a bare repository; partial clones 409 `objects_missing` |
| `GET /api/repos/:id/stashes` | The stashes, newest first: `stash@{n}`, the stash commit, the commit it was made on, its untracked files' commit (or none), the branch and message from the reflog subject (no branch: detached HEAD, or a subject git didn't write), when it was made. Empty when there is no `refs/stash`. The files and diffs come from `/commits/:sha?compare=1` and its file endpoint |
| `POST /api/repos/:id/fetch` | NDJSON (like search): progress events (remote, phase, percent), then `done` (changed refs, last fetch time) or `error` (git's message, a hint, refs changed before the failure); git stops when the client disconnects. 409 `fetch_running` (one per repository) or `no_remotes` before streaming |
| `GET` / `PUT /api/settings` · `POST /api/settings/scan-roots {path}` | config.json: scan roots, Jira and staleness thresholds (excluded paths with M7) and the file's revision · Save: validated per field (400 `invalid_settings` with `fields`), 409 `settings_changed` when the file changed since that revision, 409 `config_invalid` when it isn't a JSON object; other keys are kept · add one scan root and scan it |
| `POST /cli/open {path}` | Only for a second `gittree` (bearer secret from server.json; browser requests refused): opens the path and answers a fresh one-time sign-in link to it |

Graph payload:

```ts
interface GraphPayload {                    // src/shared/api.ts is the source of truth
  snapshot: string;                         // hash of refs + HEAD (+ shallow boundary)
  order: 'date' | 'topo';
  head: { sha: string | null; branch: string | null };  // null sha = no commits; null branch = detached
  defaultBranch: string | null;             // origin/HEAD → main → master → develop → HEAD's branch → any
  authors: { name: string; email: string }[];  // per page
  commits: {
    sha: string;
    parents: (number | string)[];           // index into the graph's commits, or the hash of a parent on a later page
    boundary?: true;                        // shallow clone: parents aren't in the repository
    author: number;                         // index into authors[]
    authorTime: number;                     // unix seconds
    commitTime: number;
    subject: string;
  }[];
  refs: {                                   // refs pointing at commits on this page
    name: string;                           // "main", "origin/main", "v1.2.0"
    kind: 'local' | 'remote' | 'tag';
    commit: number;                         // index into the graph's commits
    upstream?: string;
    upstreamGone?: true;
  }[];
  page: { offset: number; total: number; next: string | null };
}
```

The walk starts from the snapshot's own commit ids (`git log --stdin`), so a page always matches its snapshot; a
cursor from an older snapshot gets `409 snapshot_changed`.

## 7. Graph layout and interaction

- **Order:** date order by default (what happened when); topo order as a toggle (keeps each branch's commits
  together, fewer crossings).
- **Lane assignment** (a pure function in a Web Worker, unit-tested):
  1. Walk commits newest → oldest, keeping `lanes[]` = the commit each lane is waiting for.
  2. A commit takes the leftmost lane waiting for it, or the first free lane if none is (a branch tip). Other
     lanes waiting for the same commit end there (fork edges).
  3. Its first parent continues in the same lane; each extra parent (merge) joins the lane already waiting for it
     or opens a new one.
  4. Lane 0 is reserved for the default branch's first-parent chain, so main is always a straight line on the left.

  Output: a column per commit and edge segments per row. 10k commits lay out in well under 100 ms.
- **Colors** follow branch identity (the ref whose first-parent chain owns the commit; default branch first, then
  local, remote, tags), stable via a hash of the name, tuned for light and dark themes, and never the only cue
  (badges and hover carry the same information).
- **Rendering:** virtualized rows (~28 px); the graph column draws only the visible slice as SVG, which keeps
  hit-testing and theming simple. Lanes are straight; forks and merges run sideways and turn into their lane with
  a rounded corner.
- **Keyboard:** ↑/↓ or j/k move (PageUp/PageDown, Home/End jump), `[` / `]` parent / child along the line, Enter
  opens the first file's diff, `/` search, Cmd+K palette, Cmd+P file finder, Esc clears focus. Clicks and
  parent/child jumps add a Back entry; stepping with the keys replaces it. With a diff open: j/k next / previous
  file, `[` / `]` still move between commits (same file when that commit changed it, else its first file), the
  arrow keys scroll the diff unless the commit list has the focus, Esc closes the diff. In the Files view (M6): j/k
  next / previous commit of the file's history (also ↑/↓, PageUp/PageDown, Home/End while its list has the
  focus); the file tree's keys while it has the focus (§8 File history & blame); Cmd+P (⌘P on a Mac, Ctrl+P
  elsewhere; only in a repository, so it still prints elsewhere) opens the finder on every repository page. With blame shown, Cmd+F opens its find bar instead of the browser's (which
  can't see virtualized lines): Enter / Shift+Enter, Cmd+G and F3 step through matches, Esc closes it; Esc in the
  blame clears picked lines.
- **Where it runs:** lane layout and branch lines in the worker; hover, Alt+hover and focus reachability on the main
  thread (well under a millisecond for 10k commits, and it has to keep up with the pointer).
- **The URL holds the state** (repo, view, selection, filters): links are bookmarkable and browser Back/Forward
  retrace your exploration.
- **Filter & focus:**
  - *Branch visibility* — a **Branches** picker: presets All · Local + origin · Local · Current (HEAD's branch
    and its upstream), a Tags switch and a filterable checklist (with "only"). Visible commits are those the
    picked branches reach, plus HEAD for presets; tags add reachability only with All (otherwise the switch just
    hides their badges). Unpicked refs lose their badges. URL: `refs=origin|local|head`, `show=<names>` (a custom
    pick, space-separated), `tags=hide`. Right-click a branch badge: Focus · Show only this branch · Hide this
    branch; a tag: Hide tags. Picks aren't remembered per repository (declined).
  - *First-parent* (`fp=1`, key `f`) — follow first parents from one branch: the default branch's lane-0 tip, or
    the focused one. Main as a sequence of merges, in a single lane.
  - *Topology only* (`topology=1`, key `t`) — keep branch tips (of shown refs, and HEAD), merges, roots, rows whose
    parents aren't loaded, and fork points (two or more children among the shown commits); rewrite parents to the
    nearest kept ancestor (like `--simplify-by-decoration`). Each kept commit shows `+N`: the shown commits its
    first-parent line folds before the next kept one.
  - They combine by intersection (visibility ∧ first-parent ∧ topology, then search Hide), computed on the main
    thread as 0/1 masks and laid out in the worker. Search counts, dims and steps (n / N) only among the shown
    commits; the toolbar says "312 of 9,412 commits shown"; `b` opens the picker.
  - *Matches: dim or hide* — dim keeps the full graph; hide re-links each match to its nearest matching ancestor
    so lanes stay connected.
  - *Focus a branch* (click its badge) — highlight commits reachable from it but not from the default branch; mark
    the fork point and the merge.

## 8. Feature details

### Commit details & diffs

- Full message; author and committer shown separately when they differ (rebases, cherry-picks); absolute and
  relative dates; parents and children as links; branches and tags that contain the commit.
- Merge commits: diff against the first parent by default ("what this merge brought in"), switchable per parent or
  to the merge's **conflict resolutions** (`--cc`: only hunks that differ from every parent); merged commits
  (`M^1..M^2`, every extra parent for octopus merges) with how long that branch lived. Selecting a merge marks its
  merged commits at the row's edge without dimming anything; hovering "Merged …" in the panel dims the rest.
- Files: status (added, modified, deleted, renamed with similarity), +/−, grouped by folder; binary files say so
  (with sizes); diffs with more than 2,000 changed lines wait for "Load diff".
- Diff viewer (gittree's own, not a library): split or unified (remembered; split from 1280 px), Shiki
  highlighting in a worker with the JavaScript regex engine (no WebAssembly, so the CSP stays strict), word-level
  changes within paired lines, ignore-whitespace toggle (in the URL), virtualized rows with wrapped lines. Files up
  to 1 MiB arrive with the whole file as context: unchanged runs fold around each change and unfold 20 lines at a
  time or all at once without another request, and highlighting sees the whole file. Larger files get `-U3`.
- The URL holds the open diff: `file`, `parent` (`2`…, `cc`) and `ws`; Back/Forward retrace diffs too.
- "GitHub ↗" (GitLab, Bitbucket incl. Server, Azure DevOps, Codeberg/Gitea, SourceHut) links the commit to its page,
  built from `origin`'s URL (or `upstream`, or the first remote); local remotes and unknown hosts get no link.

### Search & filter

- One bar with chips: a text field with suggestions while focused (`/`), the terms as removable chips otherwise.
  Free text matches subject, body, SHA prefix and ref names, ignoring case. Tokens: `author:` `after:` `before:`
  `ref:release/*` `jira:SHOP-12` `merges:only|none` `path:` `content:"…"` `regex:/…/`; values with spaces in
  quotes; a leading `-` negates any term (`-author:bob`, `-wip`). Unknown keys are text (`fix:null`).
- Terms combine with AND; one token repeated means either value (`author:alice author:bob`). `after:` is inclusive,
  `before:` exclusive, on the author date: `YYYY-MM-DD` (local midnight), `today`, `yesterday` or an age (`3d`,
  `2w`, `6m`, `1y`). `ref:` matches refs at the commit, `*`/`?` wildcards, `origin/x` also as `x`. `jira:KEY` (or a
  whole project, `jira:SHOP`) matches keys in the message and in the name of the commit's branch line, so a
  branch's commits count for its ticket.
- Suggestions: token names, authors (by commit count), branches and tags, Jira keys (newest first), dates. Tab
  completes, Enter jumps to the first match, Esc closes. A **Tickets** list shows the Jira keys newest first (by
  the author date of their latest commit), with commit counts and that commit's age, and toggles `jira:KEY`.
- Instant, in the browser (an index built once per graph and message set; a query over 10k commits takes a few
  ms): text, author, dates, refs, Jira, merges. Message bodies come from `GET /api/repos/:id/messages`, loaded the
  first time the search is used.
- On the server: `path:`, `content:`, `regex:`, each a commit's *own* changes. `path:` = commits that changed a
  matching file; a merge counts only when its combined diff touches it (`-c`: the file differs from every parent,
  like a conflict resolution), not when it merely brought a branch's change in. Values with `*`, `?` or `[` are
  git globs (`*` within a folder, `**` across folders), others literal; folders match everything inside.
  `content:` = `-S` (the text's count changes; exact, case-sensitive), `regex:` = `-G` (POSIX extended, `/…/i`
  ignores case); neither searches merges. The commits go to `git diff-tree --stdin` in batches (50 first, so
  errors arrive before streaming; then 2,000 for paths, 250 for contents), up to 3 at once; each finished batch
  streams its matches, which light up at once (a missing term matches nothing yet). Stop keeps the partial
  result; finished searches are cached per snapshot on both sides. A term being typed waits 300 ms before
  searching; Enter jumps to the first match once one arrives. Partial clones: `path:` works (trees only),
  `content:`/`regex:` answer 409 `objects_missing`.
- `path:` suggestions come from HEAD's file list (`/tree?at=<HEAD>`), shell-like: the typed folder's entries,
  folders first (a folder keeps the term open), else any path containing the text.
- Matches **dim** the rest, or the rest is **hidden**: the matches are laid out on their own in the worker, each
  linked to its nearest matching ancestors (first parent along its first-parent chain; side parents that are
  ancestors of another parent dropped). Search and branch focus beat hover highlighting.
- Match count, with n / N to step through matches (wrapping).

### Branches & staleness

- One row per branch (M5, the user's pick): a local branch together with the remote branch it tracks (its
  upstream, or `origin/<same name>` when it tracks nothing), even when the two point at different commits; remote
  branches no local branch tracks get rows of their own. The default branch's row comes first: the base the
  others are compared with.
- Columns: branch (HEAD, "default", Jira keys), last commit (the newer of the row's tips, by committer date) and
  its author, ahead/behind vs the default branch, merged (when: the merge that brought it in), upstream state (in
  sync · ↑ not pushed · ↓ not pulled · gone · none), fork point, status. Every column sorts (last commit, newest
  first, by default); a panel shows the selected branch in full, with its delete commands.
- Rules (thresholds in Settings, `staleness` in config.json): active < 30 days · aging 30–90 · stale > 90 days
  without commits · merged = every commit of the row in the default branch or its remote twin (pulled or only
  fetched) · gone = upstream deleted on the remote. Filters: Local / Remote / All; Stale, Merged, Gone (rows with
  any of them); part of a name or author. The URL holds them, the order and the selection.
- Counted in the graph worker from the loaded graph, no git calls: each row against the default branch, each local
  branch against its upstream; for a merged branch, the merge that brought it in and where it forked, as when the
  branch is focused in History.
- Read-only actions: focus in History (click the name, or Enter), copy the name, copy the delete commands:
  `git branch -d` for a merged branch, `git branch -D` for one with commits the default branch doesn't have,
  copied only through **Copy (force)**, which says how many commits they drop (the user's pick); plus
  `git push <remote> --delete <branch>` for the remote branch in the row. Names are shell-quoted (branch names
  come from other people's repositories too), `--` goes before a name that starts with a dash, and the
  checked-out branch gets no local command.
- "Maybe merged" (M5 part 2): for each branch the base doesn't reach, the server checks for a merge the graph can't
  show: its commits as rebased or cherry-picked copies in the base (`git cherry`), a squash merge (a base commit
  since the fork with the same change as the whole branch, by `git patch-id`; one that needed conflict fixes has
  another change and stays unmerged, which the panel says), or no changes of its own. A row is maybe merged when
  each of its branches is; its delete commands still need `-D`, and the warning says the commits look merged.
  Partial clones that lack the contents say so instead of downloading them (`GIT_NO_LAZY_FETCH`).
- Extras taken (M5 part 2): another base branch (`vs main ▾`, `base` in the URL; the default branch stays out of
  the delete commands), picking several branches (their boxes, the header's box for every branch shown, or
  Space) for one set of commands with "Copy merged only" next to "Copy all (force)" (`pick` in the URL), and a
  link to each remote branch's page on its hosting service (`{branch}` in `origin`'s web link).

### File history & blame

- M6 lands as two pull requests in sequence (the user's pick): (1) the Files view with a file's history; (2) blame.
- Pick a file or folder in the file tree, with the finder (Cmd+P: the files and folders of the revision on screen,
  folders first when nothing is typed; Shift+Enter runs a `path:` search instead), from a commit's file list or a
  diff (a **History** button per file), from the Cmd+K palette, or later from a hotspot (M7). The **Files** view
  without a file shows the tree (it opened the finder until the tree came).
- **File tree** (after M6, the user's request and picks): a panel at the left of the Files view, beside the history,
  lists the folders and files of the view's revision (`at`, else HEAD): the finder's file list, built into folders
  in the browser, so no git call of its own. Folders first, names in reading order (`file2` before `file10`). The
  open file or folder is marked, and opening one anywhere (the tree, the finder, a link, Back) opens its folders and
  scrolls it into view. A click opens or closes a folder (the user's pick over also showing its history) and shows
  a file's history; a folder's **History** button (on hover) lists the commits that changed something inside it.
  Keys (the ARIA tree pattern): ↑/↓, PageUp/PageDown, Home/End move; → opens a folder or goes into an open one,
  ← closes it or goes to the folder above; Enter shows the history (a folder's too); Space acts as a click.
  **Filter files** (extra taken) narrows the tree to names with the text (case ignored unless it has a capital,
  as in find in file); text with a `/` is looked for in the paths, where it must end in the name (`api/lo` finds
  `src/api/login.ts`; `api/` opens the api folders); the folders on the way open, and a matching folder lists all
  it holds; ↓ or Enter go into the tree at the first match, Esc clears it. Open folders are kept per repository
  while the page is open; **Close all folders** closes them; hiding the panel is remembered in the browser (the
  toolbar and the empty page offer it back). Declined extras: the last commit per row, the selected commit's
  changed files marked in the tree, deleted files.
- History follows renames (`git log --follow`) and marks rename points ("renamed from auth.ts"), newest first, up to
  a revision: HEAD (followed as it moves), or the commit it was opened from (`at`, "go to HEAD" returns). Each row:
  status, subject, +/−, hash, author, age. Merges are listed where the file differs from every parent, as with the
  `path:` search. A deleted file is listed with its deletion and where it came from.
- Folders (extra taken, the user's pick): the commits that changed something inside, each with how many files and
  lines; no blame, renames inside not followed. The path's folders are links to their own history.
- Layout (the user's pick): the history on the left; on the right, what the selected commit changed: the file's
  diff (the diff viewer of §8, with a merge's **vs parent / conflicts** switch, split/unified and ignore
  whitespace), or for a folder its changed files there and one's diff. j / k step through the commits; the hash
  links to the commit in History.
- **Show in History** (the user's pick for "the same commits highlighted in the main graph"): History with a
  `path:` term per name the file had (`path:src/api/login.ts path:src/auth.ts`, either matches), so other
  branches' changes to those paths light up too. Declined: an exact `file:` term, no hand-over.
- A link to the file (or folder) at the selected commit on its hosting service (extra taken: `fileUrl` /
  `folderUrl` in `origin`'s web link; a deleted file links to the version before).
- URL: `path`, `at`, `sel`, `parent`, `file` (a folder's open file), `ws` (diff and blame), `view` (`diff` /
  `blame`), `moves`, `skip=0`, `lines` (picked lines of the selected commit's version), `L` (line history).
- Partial clones without the contents: the commits that changed the path itself, without counts or renames,
  and a note saying why (git isn't let to download them).
- Blame (M6 part 2): a **Diff | Blame** toggle on the right (Blame the default; a line history and a deletion
  show the change first). The gutter names each commit once beside its lines (short SHA, author, age; its
  subject on the next line; hovering lights up all its lines; the selected commit's own lines in bold), tinted
  by age against the **repository's history** (its first commit to the blamed commit, logarithmic in days so the
  recent end is stretched out, so a shade means the same age in every file; the user's pick over the file's
  own range and fixed steps). **Clicking a chunk** selects its commit in the list and switches to Diff,
  scrolled to those lines; a commit not in the list (lines copied from another file) opens in History (the
  user's pick over a details card). *Blame before this change* (↶ per chunk) re-blames at the parent git names
  (`previous <sha> <path>`). Toggles: `.git-blame-ignore-revs` (on by default, read from the blamed commit,
  skipped lines marked), ignore whitespace (`-w`, shared with Diff) and moved/copied lines (`-M -C`), both off by
  default. Virtualized lines with Shiki highlighting (grammars lazy-loaded). Click line numbers to pick lines
  (Shift+click for a range): marked, linked, ready for line history. Extras taken: line history (picked lines →
  `git log -L`; the left list switches to the commits that changed them, a "lines 10–20 ×" chip goes back, the
  right side shows each one's change to them, unchanged lines folded, or blame with them marked: the user's pick
  over one scrolling page; merges, which git shows without a patch, show their change to the whole file), line
  anchors on the hosting link (`lineAnchor` / `rangeAnchor` in the web link: GitHub and GitLab `?plain=1#L10-L20`
  / `#L10-20`, Bitbucket `#lines-10:20`, Bitbucket Server `#10-20`, Azure DevOps `&line=10&lineEnd=21…`, Gitea
  `#L10-L20`, SourceHut its first line), find in file (Cmd+F in the virtualized blame; plain text, case-insensitive
  unless the query has a capital letter).
- Not blamed: folders and submodules (Diff only), binary files and files over 4 MB (a note and **Show the change
  instead**); a deletion offers **Blame the version before**. Partial clones without the versions say so (409).

### Stats

M7 lands as two pull requests (the user's pick): (1) the Stats view with its filters, Contributors over time and
Activity, and excluded paths in Settings; (2) File hotspots (with the extra the user took: each file's and folder's
owners) and Branch & merge habits. Declined extras: narrowing every chart to one folder or author, change
coupling, release markers.

Filters, in one row above the charts (date range first): range (the last 3, 6 or 12 months up to today — 12 by
default — a calendar year, or all of the history), branch (the default branch, another branch or tag, or every ref),
excluded paths (from Settings; **Count them too** for a moment, `excl=0`), and Weeks or Months for the charts over
time (Contributors, habits; months by default for spans over about 13 months). Weeks start on Monday; weeks,
months and days are the browser's local time, as History's `after:` / `before:` are.

- **Charts are gittree's own SVG** (the user's pick over Apache ECharts): marks in SVG with HTML links and focus on
  top, so every column, day and name is a real link (Cmd+click opens a tab) with the same tooltip on hover and on
  focus, the arrow keys move between them, and a **Table** button shows each chart's numbers as a table. Colors are
  CSS variables picked for light and dark and checked with the dataviz palette validator (lines added and removed
  as a pair, for color vision deficiencies; position above/below the baseline says it too).
- **Headline numbers** — commits, people, lines added and removed, days with commits.
- **Contributors over time** — everyone's commits per week or month (or lines: added up, removed down), then one row
  per person on one shared scale, busiest first by the measure; eight rows, then **Show everyone**. People are
  grouped by name after `.mailmap` (as `git shortlog` does), each with the email they use most. Chosen at M7 over
  PLAN's first idea, a stacked area of the top 8 plus "others": each person's activity on its own baseline reads
  better than bands stacked on others, needs one hue instead of eight, and every column is one person's week.
- **Activity** — a calendar (a square per day, Monday-to-Sunday rows; four shades of blue by quartile of the days
  with commits, so one busy day doesn't pale the rest; one calendar for a year or less, else one per calendar year,
  newest first) and a weekday × hour punch card on each author's own clock (from the commit's UTC offset), dot area
  by commits.
- **Links into History** — a column: `after:` its first day, `before:` the next one's, `merges:none`; a person's
  column and name add `author:"<name>"`; a day: that day. History shows only the matches (`matches=hide`) and, on a
  branch, that branch only (`show=<branch>`); tags and every ref keep all branches. A commit that changed only
  excluded paths still counts (without lines), so a column's count is what its link finds.
- **Merges don't count** (`--no-merges`): the commits they bring in count themselves.
- **Excluded paths** (Settings, `stats.excludedPaths` in config.json; `.gitignore`-like patterns without `!`/`#`,
  matched name by name without regular expressions; up to 100): lines and files changed in them don't count.
  Default: lockfiles, `dist/`, `build/`, `vendor/`, `*.min.*`, `*.map` (14 patterns).
- **File hotspots** (part 2; the user's picks) — commits and lines changed (+/−) per file and per folder: a
  sortable list of the busiest files (by commits, lines or name; 25 at a time), switchable to a folder tree whose
  folders roll up what changed inside them (a folder counts a commit once) and open in place. Each row has a thin
  bar (commits, or lines added and removed), who changed it most with their share (by the order's measure; the top
  five by commits and by lines are sent) and how many others did, and a **Files** link (its whole history and blame,
  at the tip). Renames are folded into the name at the branch's tip: the server reads the counted commits from the
  tip down to the range's oldest, so a rename after the range counts too. Only files that exist at the tip are
  listed (the user's pick; rejected: listing deleted ones, marked); a note says how many deleted files changed and
  by how much. Rejected: PLAN's first idea, a treemap plus a table (a list on one baseline reads exactly; a treemap's
  small tiles have no labels). A name opens History with `path:` for every name the file had (glob characters
  escaped), the range and `merges:none`, on the branch: the commits counted; a folder's, everything inside it
  (files moved in from elsewhere show only their commits since the move).
- **Branch & merge habits** (part 2) — the branch's first-parent line (the ref's; with every ref, the default
  branch's): per week or month, how commits landed: merges, squash merges *estimated* from their subjects (GitHub
  `(#123)` at the end, Bitbucket `Merged in … (pull request #N)`, Azure DevOps `Merged PR N:`; GitLab's say
  nothing), and direct commits, as stacked columns (merges and squash merges in the palette's first two hues,
  direct commits in a recessive gray). Branch lifetime = merge time − the oldest commit it brought in (what its
  other parents reach and the line before it doesn't; merges among them not counted): the median and the middle
  half, a histogram (under a day, 1–3 days, 3–7 days, 1–2 weeks, 2–4 weeks, 1–3 months, longer) and the five
  longest-lived, named from the merge's subject (`Merge branch 'x'`, `Merge pull request #N from a/x`,
  `Merged in x`). A column opens History with the branch alone, First-parent on and the column's dates; a branch
  selects its merge on the branch without First-parent, so the commits it brought in show, marked.
- **Counting** — on the server: the ref's commits in the range (at most 50,000, the newest), what each changed read
  once with `diff-tree --numstat -M` and cached per commit in memory and on disk (`~/.cache/gittree`, mode 600; a
  cache file of another format or repository is ignored), progress streamed while it counts, one count per
  repository at a time; the browser groups the commits (weeks, days, people, hours). Leaving the page stops git;
  what was counted stays. A partial clone without the contents: names only (`--name-only`, kept in memory), no
  lines, a note. A shallow clone's boundary commits count without changes (their parents are missing, so their
  diff would be the whole tree), with a note.

### Jira links

- Settings: Jira base URL and project keys (e.g. `SHOP, OPS`). Keys in subjects, bodies and branch names
  (`feature/SHOP-123-login`) link to `<base>/browse/SHOP-123`.
- `jira:SHOP-123` highlights every commit and branch for a ticket; a ticket facet lists keys, newest first, with commit counts.
- Known project keys avoid false positives like `UTF-8`, `SHA-256`, `ISO-8601`; with none configured, a generic
  pattern with a deny-list is used.
- No Jira API calls in v1 (no tokens needed); issue titles and status could come later.
- Edited in Settings (M4) or by hand in `~/.config/gittree/config.json` (`$XDG_CONFIG_HOME/gittree` when set),
  read on every request; invalid values in a hand-edited file are skipped and listed in Settings. Keys are
  detected without it, and link once a base URL is set.

### Uncommitted changes (Changes view)

The user's request after 1.0.0, in two pull requests. Picks: the changed files on the left and one file's diff on
the right (not every diff stacked on one page); groups as `git status` has them (not one list against HEAD with
staged markers, nor a toggle); reading again when the view opens, on focus and on Refresh (no polling, no file
watching). The second pull request's picks: History's row right above HEAD's commit (not always the top row), the
nav counting each changed file once (not the groups added up, nor tracked files only), stashes listed like
`git stash show` and opened under themselves in the list (not split into groups, nor shown like a commit).

- **Groups.** Conflicts (while a merge, rebase, cherry-pick or revert waits; each with its kind: both modified,
  both added, deleted by us or by them, …), Staged (the index against HEAD), Unstaged (the working tree against the
  index), Untracked (ignored files are never listed). A file staged and then edited again is in Staged and in
  Unstaged, each with its own diff.
- **Diffs** use the commit diff's viewer: split or unified, the whole file as context up to 1 MiB, Ignore whitespace,
  binary and large-diff notices. A conflict is git's combined diff of ours and theirs against the working tree
  (unified only); git has none when a side deleted the file, and the view says so. Untracked files show as added,
  read from disk (at most 4 MiB; a symlink as its target, never followed); another repository inside is one folder.
- **Header.** HEAD's branch and commit, where it stands against its upstream (as of the last fetch), when the
  working tree was read, and what git is in the middle of: a merge (its message and commit), a rebase (branch, onto,
  step n of m, the commit it stopped at), a cherry-pick or revert (the commit), `git am`, a bisect. Commits link to
  History.
- **Reading again.** The list and the open diff are read when the view opens, when the window regains focus (at
  most once a second) and on Refresh. The read is shared with History's row and the count in the nav, so focus and
  Refresh read the working tree in every view of the repository (not in a bare one). A diff whose contents didn't
  change keeps its highlighting and scroll; new contents start over.
- **Selection.** The URL holds the open file (`?area=unstaged&file=src/app.ts&ws=1`), and the open stash
  (`?stash=<hash>&area=stash&file=src/app.ts`; `area=stash-untracked` for the untracked files it saved). A file
  that moved to another group (staged since) stays open there; one with no change left gives way to the first file
  listed. j / k step through every file across the groups. A file's History opens its commits in the Files view, a
  staged rename's under its old name; files HEAD doesn't have get none.
- **Read-only.** `git status` runs with `GIT_OPTIONAL_LOCKS=0` and every command with `diff.autoRefreshIndex=false`
  (§5): nothing writes `.git/index`. Untracked files are read only when `git status` lists them, and only when
  their folder resolves inside the working tree; a requested path is resolved under the working tree, and checked to
  stay there, before anything reads the disk.
- **States.** A bare repository: "No working tree". Nothing uncommitted: says so. A partial clone: no counts where
  contents are missing; diffs answer 409 like commit diffs.
- **Stashes.** Listed under the groups, newest first: `stash@{n}`, "WIP on <branch>: <HEAD's subject>" or "On
  <branch>: <the message given>", and its age. A click opens one under itself (one at a time) with what `git stash show` lists, the tracked
  changes against the commit it was made on with staged and unstaged together, then the untracked files it saved
  (`-u`) under "Untracked". A file's diff shows on the right with the commit diff's viewer; j / k step on from the
  working tree's files into the open stash's. A file's History opens it up to the commit the stash was made on.
  Read with `git log -g refs/stash`: nothing is applied, popped or dropped, and stash commits stay out of the
  History graph. A stash that's gone (dropped since) closes.
- **History's row.** When something is uncommitted, an "Uncommitted changes" row (the number of files, the
  conflicts, what is in progress) sits right above HEAD's commit, joined to it by a dashed line from a hollow
  dashed node: in HEAD's lane unless another line crosses there. It scrolls with the list and goes away with HEAD's
  commit (branch picks, First-parent, a search set to Hide); it dims with it. Selected (`?uncommitted=1`), the
  right panel shows the Changes view's summary and groups; Enter or a click opens a file's diff as for a commit
  (`&area=staged&file=…`; j / k through every file, Esc back), and a "Changes view" link goes there. It is a place
  in the list like a commit: ↑ / ↓ reach it (Home too when it is the first row), `[` goes to HEAD's commit and `]`
  from there back.
- **Count in the nav.** Next to Changes: the changed files, each once (a file staged and edited again is one;
  untracked files count), with the groups in its tooltip; none when nothing is uncommitted or the repository is
  bare.
- **Declined:** copy as patch.

### Repos, settings, fetch

- `~/.config/gittree/config.json`: scan roots and Jira (M4), staleness thresholds (M5), excluded paths (M7);
  per-repo overrides (default branch, Jira keys) aren't planned yet. Settings never live inside your repos. The
  Settings view edits scan roots, Jira, the staleness thresholds and the excluded paths; gittree writes the file only on Save or "Add as a scan root"
  (atomically, keeping keys it doesn't know), and Save sends the revision it read so a hand edit made meanwhile
  isn't overwritten. Next to it: `recents.json` (last 20 opened, newest first; read on every use, so other
  gittrees and hand edits show up) and `server.json` (see single instance).
- Scan: async breadth-first walk of each scan root, 4 folders deep, skipping hidden folders, `node_modules`,
  `bower_components`, `vendor`, `venv`, `__pycache__`, build output (`build`, `dist`, `out`, `target`, `Pods`,
  `DerivedData`), macOS packages (`.app`, photo and music libraries) and `~/Library`; no symbolic links, nothing
  inside a repository it found, at most 20,000 folders per root. Finds `.git` directories, worktree and submodule
  `.git` files and bare `*.git` repositories (HEAD, objects, refs). Scanned when first needed, kept in memory,
  scanned again on Rescan or when the roots change. No scan roots by default: searching `~` would make macOS ask
  about Documents, Desktop and Downloads.
- Repo switcher (M4, the user's pick): the repository's name in the header opens a menu; the home page (`/`,
  also what `gittree` shows outside a repository) is the same list as a page. One field filters recent and
  scanned repositories by name or path, or, once it starts with `/` or `~`, completes a path: folder suggestions
  (a repository is marked), Tab or Enter on a folder goes into it, Enter opens the path as typed. Rows show name,
  path and when they were last opened; ✕ takes a repository off Recent. A folder that isn't a repository says how
  many it holds and offers "Add as a scan root". Suggestions don't look inside the home folder's own folders or
  mounted disks while you type `~/` or `/Volumes/` (macOS would ask for permission).
- Cmd+K palette (M4; ⌘K on a Mac, where Ctrl+K stays "delete to end of line" in text fields; Ctrl+K elsewhere;
  **Go to…** in the header), on every page: hand-rolled like the Branches picker. Lists repositories (recent and
  scanned), branches and tags (Enter selects the commit they point at, Shift+Enter focuses a branch: the user's
  pick), commits (a 4+ hex hash prefix, or every typed word in the subject, newest of about equal matches first;
  up to 20), HEAD's files (Enter: the file's history in the Files view, M6; Shift+Enter: a `path:` search, glob
  characters escaped) and actions: Fetch
  (Stop while it runs; only with remotes), Reload, Date/Topo order, First-parent (f), Topology only (t), Branches…
  (b, opens the picker), Branches view (M5) and Settings. With nothing typed: recent picks (per repository, in the
  browser's localStorage; the user's pick), the actions and recent repositories. Ranking: names, paths and actions
  match fuzzily (letters in order; runs and word starts score, a substring always beats scattered letters, letters
  strewn over a long text don't count); a repository's path only as one piece; an action named in full beats a
  repository of the same name; kinds are ordered by their best match. Declined extras: kind prefixes (`>`, `@`,
  `#`, `/`), more actions (copy hash, open on the hosting site, diff options, Rescan).
- CLI: `gittree [path] [--port N] [--new] [--no-open]`. A second invocation reuses the running instance: it reads
  `~/.config/gittree/server.json` (mode 600: pid, port, a secret for the CLI, a build hash, the version), hands
  its path to `POST /cli/open` and opens the one-time link it gets back (valid for 10 minutes; a signed-in
  browser just continues), then exits. A server of another build (after `pnpm build`) or one that doesn't answer
  is left alone: the new CLI starts its own server and takes over `server.json`, which a server removes on exit
  only while it is still its own. `--new` starts a separate server that neither hands off nor writes
  `server.json` (also what E2E specs and previews use). Started outside a repository (or pointed at a folder that
  isn't one), gittree opens the home page with `?folder=`, which says what the folder holds.
- Fetch: `git fetch --all --prune --progress`, progress streamed, 60 s timeout, then the graph reloads. It never
  prompts — terminal prompts are off and SSH runs in batch mode (unless you configured your own SSH command) — so
  auth problems show as a clear message instead of a hang. `--prune` is what makes "upstream gone" accurate.
  Details (M4): askpass helpers are dropped (`GIT_ASKPASS`/`SSH_ASKPASS` unset, empty `core.askPass`),
  `GCM_INTERACTIVE=never` keeps Git Credential Manager from opening windows, and `GIT_SSH_COMMAND='ssh -o
  BatchMode=yes'` applies unless `GIT_SSH_COMMAND`, `GIT_SSH` or `core.sshCommand` is set. The header shows
  progress ("origin: Receiving objects 45%") with a **Stop** button (it disconnects; the server kills git's process
  group), then the outcome: "nothing new", "3 changes" or "fetch failed", which opens a list of new, moved and
  deleted refs (a click selects the new commit) or git's error lines with a hint for authentication problems. The
  fetch keeps running while you switch views.

### Empty and error states

- Theme (M8): follows the system (no switch: the user's pick), gittree's own server pages too. Text keeps WCAG AA
  contrast (4.5:1) in both themes, checked by axe in E2E over every view: secondary text is one colour,
  `text-muted` (between zinc-500 and zinc-600 in the light theme, zinc-400 in the dark one), which holds on every
  tint text sits on (a selection, diff lines, chips, picked lines; blame's age wash sets a darker one). Syntax
  colours are GitHub's high-contrast themes; the light one's comment grey, too light on a word highlight, is
  replaced by GitHub's muted grey.
- Unusual repositories each have a fixture and a state: empty (each view says there are no commits yet, and where
  HEAD points), shallow (a "shallow clone" label, boundary commits marked, notes in Files and Stats), detached HEAD,
  SHA-256 (64-character hashes; the `sha256` fixture is `stats` rebuilt that way, and answers every route like it),
  worktrees, submodules, bare and partial clones.
- git can't run: at startup gittree says why and exits, for no git on the PATH, macOS's `/usr/bin/git` without the
  Command Line Tools (`xcode-select --install`) and an Xcode license not accepted yet (`sudo xcodebuild -license`).
  If git stops working while gittree runs, requests answer 503 `git_not_found` and the page says why, with Try again.
- A repository moved or deleted (or on a disk that isn't connected): requests for it answer 410 `repo_missing` with
  the path it was at, whether gittree opened it, it's recent or a scan found it. The page shows the path, Pick a
  repository, Try again and Remove from Recent (when it's recent); once the folder is back, it works again.
- gittree stopped or restarted: a request that gets no answer puts a bar on every page ("gittree isn't answering")
  with Try again, and panels that couldn't load say the same instead of "Failed to fetch". The page asks the server
  again when its window regains focus (at most once a second); a 401 means gittree was restarted, and the bar says
  the tab needs a fresh link. Ctrl+C stops gittree at once: it closes open connections, which browsers keep ahead of
  time (Node would wait a minute for one that sent nothing).
- An address gittree has no page for: "Page not found", with a link to the repositories.

## 9. Tech stack

| Layer | Choice | Why |
|---|---|---|
| Runtime | Node 22.18 or newer, TypeScript 7 (strict) | Current LTS line; dev runs the `.ts` sources directly (type stripping) |
| Package manager | pnpm | Your pick |
| Server | Fastify + zod | Fast, `inject()` for route tests, schemas shared with the client |
| Git | System `git` ≥ 2.30 via `child_process.spawn` | Version checked at startup with a clear error |
| Frontend | React + Vite | Fast dev loop; a static build the server can serve |
| Routing & state | TanStack Router (typed URL search params), TanStack Query, Zustand for hover/selection | The URL is the source of truth for views |
| Lists | TanStack Virtual | Smooth 10k-row lists |
| Off the main thread | Web Worker + Comlink | Layout, filtering, reachability |
| UI | Tailwind CSS; gittree's own popovers, menus and Cmd+K palette | The original pick was Radix primitives and cmdk; the Branches picker and badge menu (M3) and the palette (M4, the user's pick) are hand-rolled instead: no extra dependencies, one keyboard model, and ranking that stays fast with 10k commits and files |
| Diffs & code | Own renderer on TanStack Virtual + Shiki (JavaScript regex engine, in a worker) | Chosen at M2 over `@git-diff-view/react` (0.1.x, own CSS, Shiki 3 adapter, no clear virtualization) and `react-diff-view` (no virtualization): full-context diffs give exact highlighting and free context expansion |
| Charts | gittree's own SVG charts | The original pick was Apache ECharts; at M7 the user picked charts of gittree's own (no dependency, the app's light and dark theming, every column and day a real link that the keyboard reaches and E2E can click), like the hand-rolled palette and pickers |
| Tests | Vitest, Playwright | One runner for server and web; real-browser E2E |
| Packaging | Vite (web) + tsdown (server) → `dist/`; a link to `dist/server/cli.js` on your `PATH` gives a global `gittree` | tsdown replaces the original pick, tsup, which is no longer maintained; pnpm 12 has no `pnpm link --global` |

## 10. Project structure

```
GIT_TREE/
├── package.json            # bin: gittree → dist/server/cli.js
├── scripts/                # pnpm dev (Vite + the API server in watch mode), pnpm bench, pnpm screenshots
├── docs/screenshots/       # the README's screenshots, light and dark
├── src/
│   ├── shared/             # zod schemas + API types used by both sides
│   ├── server/
│   │   ├── cli.ts          # args, single-instance handoff, open browser
│   │   ├── app.ts          # Fastify, token cookie, Host/Origin checks, serves the SPA
│   │   ├── git/            # runner (allowlist, env, timeouts, abort) + parsers
│   │   ├── repos/          # registry: ids, recents, scan roots
│   │   ├── routes/         # graph, commits, diff, search, tree, blame, branches, stats, fetch
│   │   └── stats/          # numstat cache + aggregations
│   └── web/
│       ├── graph/          # lane layout, focus/filter transforms, worker, SVG renderer, colors
│       ├── features/       # history, details, diff, repo (header, fetch), repos (switcher, home), branches, files, stats, settings
│       └── lib/            # API client, query-syntax parser, shortcuts, Jira matcher
├── test/
│   ├── fixtures/           # script that builds deterministic test repos
│   └── e2e/                # Playwright specs
└── PLAN.md
```

One package, no workspace tooling: shared types are a folder, not a package. `pnpm dev [path]` runs Vite (with `/api`
and `/auth` proxied) and the server in watch mode; `pnpm build` and a link to `dist/server/cli.js` in a folder on your
`PATH` install the `gittree` command; `pnpm fixtures` builds the test repositories into `test/fixtures/.repos` for
manual exploration; `pnpm bench [path]` times the performance budget (§11) and `pnpm screenshots` retakes the
README's screenshots from the fixtures, both with a build of their own in `.bench/`, so `dist/` stays as it is.

## 11. Testing

- **Fixture repos** built by a script with fixed authors and dates: linear history; feature branches with merges;
  criss-cross and octopus merges; multiple roots; renames and moves; binary files; Unicode and spaces in paths;
  annotated and lightweight tags; detached HEAD; empty repo; shallow clone; worktree; submodule; old branches for
  staleness; an upstream-gone branch (via a local bare remote); `.mailmap` duplicates; Jira-like keys including a
  `UTF-8` false positive; a merge with a resolved conflict, an edit only the merge made and a clean 3-way merge,
  plus a whitespace-only commit and a GitHub-style `origin` URL (`conflicts`); blobless partial clones of `conflicts`
  and (bare) of `people`; five months of commits by four people with lockfile and `dist/` changes, a binary file, a
  rename, merges, a squash commit and an unmerged branch (`stats`), and the same history with SHA-256 object ids plus
  a branch whose `.git-blame-ignore-revs` lists a 64-character hash (`sha256`); uncommitted changes in every group,
  a file both staged and unstaged, a staged rename, a mode change, untracked text, empty, binary and symlink files,
  an upstream one commit behind and two stashes, one with untracked files and one made on the first commit from a
  branch deleted since (`changes`); a merge stopped at conflicts of four kinds next to a cleanly merged
  file (`merging`). The fixture root also holds a gittree
  config (Jira base URL and keys) that E2E runs and previews use instead of yours.
- **Unit:** parsers; lane-layout invariants (one commit per cell, edges only between adjacent rows, main stays in
  lane 0) plus a snapshot per fixture; parent rewriting for focus modes; query parser; Jira matcher; stats
  aggregations.
- **Server:** every route against fixtures via Fastify `inject`, plus a **read-only test** that calls every
  endpoint except fetch and Settings' Save (opening repositories, recents and scans included) and asserts every
  file of every fixture (refs, index, working tree, object store) is byte-identical afterwards, partial clones
  included. `sha256` answers every route like `stats` once ids are replaced by commit labels. The CLI's single
  instance, its messages when git can't run and Ctrl+C with a browser's idle connection open run with real
  processes, each with its own settings folder. Before the read-only test's snapshot, two tracked files get new
  timestamps (same contents), so a `git diff` that refreshed the index would fail it.
- **E2E:** open fixture → hover/click → diff; search dim/hide; branch row → focus; blame → commit; stats
  click-through; the Changes view's groups, conflicts, stashes and reading again on focus (in a copy of `changes`),
  History's "Uncommitted changes" row and the count in the nav; empty,
  shallow and SHA-256 repositories in every view; gittree stopped or restarted, a repository moved away, git that
  stops working (M8); colour contrast (axe's WCAG AA rule) over every view, in the light and the dark theme. Specs
  can run a build outside `dist/` (`GITTREE_E2E_CLI`), so a run doesn't replace the files under a gittree that's
  still running.
- **Performance budget** (a ~10k-commit public repo): graph interactive < 1.5 s after open · 60 fps scrolling ·
  commit details < 150 ms · diff < 300 ms · stats < 10 s cold, ≤ 400 ms warm. Checked by hand with `pnpm bench`, not
  in CI or E2E (timings on a busy machine make a flaky suite): a pinned clone of git-lfs v3.8.1 (9,823 commits, 2,541
  merges) in `.bench/`, a build outside `dist/`, Chromium through Playwright, the median of 5 runs, each timed to the
  frame that shows the result (the graph from the sign-in link to a list that answers a click, Stats from its
  request); `--throttle 4` slows the CPU 4×, and each run compares with the last one saved. Measured at M8 (Apple M3
  Pro): graph 0.31 s, 60 fps, details 33 ms, diff 15 ms, stats 0.87 s cold and 98 ms warm. With the CPU 4× slower,
  everything stays within budget. Warm Stats comes closest, at 344 ms, nearly all of it the page's own work (layout,
  the calendar's ~4,700 days, a 0.8 MB answer to parse; the request takes 15 ms); its budget is 400 ms rather than
  the 300 ms first planned (the user's pick at M8, over making the page faster).

## 12. Milestones

| # | Milestone | Delivers | Size |
|---|---|---|---|
| M0 | Skeleton — **done** | CLI → server → browser with token; git runner + allowlist; fixture builder; test setup | S |
| M1 | Graph — **done** | Paged graph endpoint (newest 10k + "N older not shown" notice), lane-layout worker, virtualized list, ref badges, hover, selection, keyboard, URL state, branch focus (badge click), commit summary panel from graph data | L |
| M2 | Details & diffs — **done** | Details panel (full message, author/committer, merged commits marked in the graph, contained-in, Jira links from the config file, link to the hosting service), file list per parent or conflict resolutions (`--cc`), diff viewer (split/unified, Shiki, word diff, folding, ignore whitespace, large-diff gate), diff keys | M |
| M3 | Search & focus — **done** | Filter bar + syntax, path/content search, dim/hide, branch visibility, first-parent, topology only. Landed as three pull requests in sequence: (1) search bar, in-browser filters, dim/hide, suggestions, negation, Jira ticket list; (2) `path:` / `content:` / `regex:` on the server, `path:` suggestions; (3) Branches picker and badge menu, first-parent, topology only with +N, keys f / t / b | L |
| M4 | Repos & fetch — **done** | Settings file, recents + scan roots, Cmd+K, single instance, fetch with progress, refresh banner. Landed as three pull requests in sequence: (1) fetch with progress, Stop and a list of what changed; the "history changed" banner and Refresh; (2) Settings view (Jira and scan roots), recents, scan roots, repo switcher (header menu + home page, path suggestions, remove from Recent, folder → scan root), single instance (`--new`), the home page when started outside a repository; (3) Cmd+K palette with actions (Fetch, Reload, order, First-parent, Topology only, Branches, Settings) and recent picks | M |
| M5 | Branches — **done** | Branches table, staleness rules, ahead/behind, merged/gone, cleanup commands, focus link. Landed as two pull requests in sequence: (1) the Branches view from the graph: one row per branch (a local branch with its upstream), ahead/behind, merged, upstream state, active/aging/stale with thresholds in Settings, filters and sorting, a details panel, copyable delete commands (`-D` only through "Copy (force)"), focus in History, a palette entry; (2) "maybe merged" via `git cherry`, plus the extras taken: a squash-merge check (`git patch-id`), a base branch picker, picking several branches for one set of commands, hosting links | M |
| M6 | File history & blame — **done** | File finder, history across renames, blame with age tint, blame-before-change. Lands as two pull requests in sequence: (1) the Files view: the Cmd+P finder (files and folders of the revision on screen), a file's history across renames with each commit's change to it (merges per parent or conflict resolutions), History buttons in commit file lists and diffs, the palette's files open it, Show in History (`path:` terms for every name), plus the extras folder history and a hosting link to the file — **done**; (2) blame with age tint, blame before this change, `-w`, `-M -C`, `.git-blame-ignore-revs`, plus the extras line history (`git log -L`), line anchors on the hosting link, find in file — **done**; then, the user's request after M6: a file tree beside the history, with a filter — **done** | M |
| M7 | Stats — **done** | Numstat cache, four stats views, click-through to history. Landed as two pull requests in sequence: (1) the Stats view: filters (range, branch, excluded paths), headline numbers, Contributors over time (everyone and each person, commits or lines, weeks or months), Activity (calendar and punch card), links into History, table views, a palette entry, excluded paths in Settings, the change cache with progress — **done**; (2) File hotspots (a list or a folder tree, renames folded into today's names, existing files only) with each file's and folder's owners (the extra taken), Branch & merge habits (landings per week, branch lifetimes, the longest-lived), Weeks/Months in the filter row — **done** | L |
| M8 | Polish — **done** | Dark-mode pass, empty/error states (empty repo, shallow, git missing), performance budget, README. Lands as two pull requests in sequence: (1) the dark-mode pass with a colour-contrast check (axe) in E2E for both themes, and the empty and error states (empty, shallow and SHA-256 repositories; git missing, macOS without the Command Line Tools included; a moved or deleted repository; gittree stopped or restarted), plus the extras taken: the stopped and moved-repository screens, a SHA-256 fixture checked in every view, the contrast check — **done**; (2) a repeatable `pnpm bench` against the performance budget (a pinned clone of git-lfs) and a check of the README, plus the extras taken: a slower CPU (`--throttle`), a comparison with the last run, `pnpm screenshots` for the README's light and dark screenshots, version 1.0.0 — **done** | S |

After v1:

| # | Milestone | Delivers | Size |
|---|---|---|---|
| — | Changes view — **done** | The user's request after 1.0.0. Two pull requests in sequence: (1) the Changes view: conflicts, staged, unstaged and untracked files with their diffs, what is in progress, reading again on focus and Refresh, j / k, a palette entry — **done**; (2) the extras taken: an "Uncommitted changes" row right above HEAD in History, the changed-file count in the nav, the stashes (listed like `git stash show`, opened under themselves) — **done** | M |

First usable version after **M2**: browse the topology, inspect commits and diffs. M3–M7 can be reordered (for
example, stats before search).

## 13. Risks

| Risk | Mitigation |
|---|---|
| Lanes get messy on tangled histories (criss-cross merges, many long-lived branches) | Main pinned to lane 0, topo-order toggle, topology-only view, fixture snapshot tests |
| The local server exposes your code to other web pages (DNS rebinding, CSRF) | 127.0.0.1 only, random port, token cookie, Host/Origin checks, no CORS |
| Fetch hangs on a credential prompt | Prompts disabled, SSH batch mode, 60 s timeout, clear error |
| Interfering with your IDE's git use | Read commands only, `GIT_OPTIONAL_LOCKS=0`, retry transient lock errors |
| git downloads what a partial clone lacks whenever a diff (or a bare repo's `.mailmap`) needs it: network access and new packs | `GIT_NO_LAZY_FETCH=1` (git 2.44+); commit details then list files without counts or renames, and diffs that need missing contents answer 409 `objects_missing`; the read-only test covers two partial clones. `content:`/`regex:` search answers 409 too (`path:` needs only trees). M7's `log --numstat` stats will meet the same |
| Squash and rebase merges are invisible to "merged?" and habit stats | Branches view: "maybe merged" from `git cherry` (rebased, cherry-picked) and `git patch-id` (squash-merged; not when the squash needed conflict fixes); stats (M7): squash merges estimated from messages and labeled as estimates |
| Jira false positives (`UTF-8`, `SHA-256`) | Configured project keys; deny-list fallback |
| One person with several emails skews stats | `.mailmap` (`%aN` / `%aE`); an alias editor later |
| A repo outgrows 10k commits | The graph endpoint accepts `limit`/`cursor` from day one; above the cap the UI loads the newest 10k and says how many older commits aren't shown ("load more" later); a real large-repo mode is a later project |
| Unusual repos (empty, shallow, detached HEAD, SHA-256, worktrees, submodules) | Each has a fixture and a defined UI state |

## 14. Defaults I picked (easy to change)

- Name and command: `gittree`
- Port: random free port (`--port` to pin one)
- Default branch: `origin/HEAD` → `main` → `master` → `develop`, overridable per repo
- Graph order: date order
- Scan roots: none (added in Settings, or from a folder opened in the repository menu); Recent keeps 20
- Staleness: active < 30 days, aging 30–90, stale > 90
- Excluded from stats: lockfiles, `dist/`, `build/`, `vendor/`, `*.min.*`, `*.map`
- Stats: the default branch's last 12 months, a column per week; months for spans over about 13 months
- Diffs: split on wide screens, unified on narrow ones
- Theme: follows the system light/dark setting

## 15. Later

Compare branches and arbitrary commits · minimap · time-travel playback · live refresh · export (SVG/PNG/HTML) ·
Jira titles and status via the API · pull-request info from GitHub/GitLab/Bitbucket · large-repo mode · light
write actions (checkout, branch, tag).
