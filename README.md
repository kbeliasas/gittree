# gittree

A local, interactive explorer for git history. Run `gittree` in a repository and read its branches, merges and
diffs in your browser. It runs on your own machine, only reads your repository, and needs no account.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/history-dark.png">
  <img alt="gittree's History view: a commit graph with feature branches, topic branches merged together and criss-cross merges, next to the details of a selected merge: the branch it brought in, the branches and tags that contain it, its Jira issue and its changed files" src="docs/screenshots/history-light.png">
</picture>

> **Status:** v1.0.0, with everything planned for v1. The History, Branches, Files and Stats views (commit graph,
> search, graph views, commit details and diffs; stale, merged and gone branches; a file's or folder's history,
> blame and line history; contributors, activity, file hotspots and merge habits) work, and so do Fetch, Settings,
> switching between repositories, the Cmd+K palette, dark mode and pages that say what's wrong, within the
> [performance budget](#performance) on a repository of 10,000 commits. Since 1.0.0, the Changes view shows what
> isn't committed yet and what is stashed, and History shows the uncommitted changes above HEAD. The
> [roadmap](#roadmap) says what v1 leaves out and what comes next.

- [Features](#features)
- [Requirements](#requirements)
- [Installation](#installation)
- [Usage](#usage)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Configuration](#configuration)
- [Safety and security](#safety-and-security)
- [Performance](#performance)
- [Troubleshooting](#troubleshooting)
- [Development](#development)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)

## Features

### Commit graph

- Local branches, remote branches, tags and HEAD in one graph: lanes on the left, the commit list beside them.
  The default branch (`origin/HEAD`, else `main`, `master` or `develop`) is always the straight line in the first
  lane.
- **Date** order (newest first: what happened when) or **Topo** order (each branch's commits kept together, fewer
  crossings).
- Each branch line has its own color. Badges mark local branches, remote branches (dashed) and tags (⌂); the
  checked-out branch is filled in. A branch and its remote twin at the same commit share one badge, marked ⇅.
- Commits of branches that were merged and then deleted keep a named line, read from the merge message
  (`Merge branch 'x'`, GitHub's `Merge pull request #12 from …`, Bitbucket's `Merged in …`).
- **Hover** a commit and its branch line lights up while the rest dims. Hold **Alt/⌥** to light up all of its
  ancestors instead.
- **Focus a branch** by clicking its badge: its own commits stay lit, its fork point and merge are marked, and the
  toolbar sums it up (`3 own commits · forked from 1a2b3c4 · merged in 5d6e7f8`).
- **Branches** picks what the graph shows: the commits the picked branches reach. Presets: All, Local + origin
  (other remotes hidden), Local, and Current (the checked-out branch and the branch it tracks). A **Tags** switch
  hides tag badges, and with All also what only tags reach. A filterable checklist picks branches one by one, and
  **only** shows just one. Right-click a branch badge to focus it, show only it or hide it.
- **First-parent** shows one branch's first-parent line, the focused branch's or else the default branch's: main
  as a sequence of merges and direct commits, in one lane.
- **Topology only** keeps just what shapes the graph: branch tips, tags, merges, fork points and roots. Each kept
  commit shows `+N` for the commits folded away below it on its line.
- They combine with each other and with search, and the toolbar counts what's left: `312 of 9,412 commits shown`.
  Hidden commits are linked through, so lines stay connected.
- Built for histories of up to 10,000 commits: rows are virtualized and the lane layout runs in a Web Worker.
  Larger repositories show their newest 10,000 commits, with a note giving the total.
- Handles detached HEAD, shallow and partial clones, bare repositories, linked worktrees, submodules, multiple root
  commits and empty repositories.

### Search

- One search bar above the commit list (press <kbd>/</kbd>). Free text matches subjects, message bodies, hash
  prefixes and branch or tag names; tokens narrow the search down:

  | Token | Matches |
  |---|---|
  | `author:alice` | Author name or email (after `.mailmap`) |
  | `after:2025-03-01` · `before:1y` | Author date on or after / before a date (`YYYY-MM-DD`, `today`, `yesterday`) or an age (`3d`, `2w`, `6m`, `1y`) |
  | `ref:release/*` | Commits a branch or tag points at; `*` matches any run of characters and `?` one (the whole name has to match), and `origin/x` also matches as `x` |
  | `jira:SHOP-12` · `jira:SHOP` | Commits that mention the issue (or any issue of the project), and the commits of branches named after it |
  | `merges:only` · `merges:none` | Only merge commits, or no merge commits |
  | `path:src/api` · `path:**/*.md` | Commits that changed a file or anything in a folder. With `*`, `?` or `[` it's a git glob: `*` stays within one folder, `**` crosses folders (`*.md` is top-level only) |
  | `content:parseToken` | Commits that add or remove this exact text, case-sensitively (`git log -S`) |
  | `regex:/retr(y\|ies)/i` | Commits with an added or removed line matching a POSIX extended regular expression (`git log -G`); `i` ignores case |
  | `"fix login"` | A phrase; quotes also hold values with spaces: `author:"Alice Smith"` |
  | `-term` | Leaves out what the term matches: `-author:bob`, `-wip` |

- Every term has to match; a repeated `author:`, `ref:`, `jira:`, `path:`, `content:` or `regex:` matches either
  value (`author:alice author:bob`).
- **Matches: Dim** keeps the whole graph and dims the other commits; **Hide** shows only the matches, laid out on
  their own and linked through the commits in between.
- Suggestions complete token names, authors (most commits first), branches and tags, Jira keys (newest first),
  dates, and the files and folders at HEAD for `path:`. <kbd>Enter</kbd> jumps to the first match, and <kbd>n</kbd> / <kbd>N</kbd>
  step through the matches.
- Outside the bar, the query shows as chips: click one to edit it, ✕ to remove it. Terms that can't be used are
  marked in red and left out of the search.
- **Tickets** lists the Jira issues in the history, newest first, with their commit counts and the age of their
  latest commit; pick one to search for it.
- `path:`, `content:` and `regex:` look at each commit's own changes, so a merge only counts for `path:` when it
  changed the file itself (resolving a conflict, say), and `content:` / `regex:` don't search merges. git answers
  them on the server: matches light up as they're found, with progress and a **Stop** button that keeps what was
  found so far. Finished searches are remembered until the history changes. In a partial clone, `content:` and
  `regex:` need file contents that aren't stored locally, and say so; `path:` works.
- Everything else runs in the browser on the loaded history. Message bodies load in the background the first time
  you use the search.

### Commit details

- The full message, with web links and Jira keys turned into links.
- Author and committer, shown separately when they differ (as after a rebase or cherry-pick), with relative and
  absolute dates. Hover a date for the time in that person's own time zone.
- Parents and children as links, the refs pointing at the commit, and the branches and tags that contain it.
- For a merge: which branch it brought in, how many commits and over how long (`feature/login: 12 commits over 3
  days`). Those commits are marked in the graph; hover the summary to light them up.
- Changed files grouped by folder, with their status (added, modified, deleted, renamed or copied with the old
  name, type changed) and `+`/`−` line counts; a renamed file's diff says how similar the two versions are.
- A copy button for the hash (a diff or a blame has **Copy path**), and a link to the commit on its hosting
  service: GitHub, GitLab, Bitbucket (cloud and Server/Data Center), Azure DevOps, Codeberg, Gitea/Forgejo or
  SourceHut, recognized from the URL of the `origin` remote (else `upstream`, else the first remote). The link is
  built locally: no API calls, and credentials in a remote URL never end up in it.

### Diffs

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/diff-dark.png">
  <img alt="A split diff of src/cart.ts in gittree: syntax colours, the changed words marked inside the changed line, and the unchanged lines folded around the change" src="docs/screenshots/diff-light.png">
</picture>

- gittree's own diff viewer, split or unified. Your choice is remembered; until you make one, diffs are split on
  screens at least 1280 px wide.
- Syntax highlighting for every language [Shiki](https://shiki.style) supports, computed in a Web Worker, plus
  word-level highlights inside changed lines.
- Files up to 1 MiB come with the whole file as context: unchanged runs fold around each change and unfold 20
  lines at a time or all at once, without another request. Larger files get 3 lines of context.
- Ignore whitespace (`git diff -w`).
- Merge commits: compare with any parent (the first one by default: "what this merge brought in"), or show the
  **conflict resolutions** (`git diff --cc`), only the lines that differ from every parent.
- Binary files show their sizes; mode changes, symlinks and submodules are labeled; diffs with more than 2,000
  changed lines wait for a click on **Load diff**.

### Uncommitted changes

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/changes-dark.png">
  <img alt="gittree's Changes view: 15 changed files counted next to Changes in the left column, a branch one commit ahead of its upstream, its uncommitted files grouped as staged, unstaged and untracked, and the diff of a staged rename" src="docs/screenshots/changes-light.png">
</picture>

- **What haven't I committed yet?** The Changes view lists the working tree's uncommitted files the way
  `git status` groups them: **Conflicts** while a merge, rebase, cherry-pick or revert waits for you, **Staged**
  (what a commit would take), **Unstaged** (edits you haven't staged) and **Untracked** (new files; ignored ones
  never show). A file you staged and then edited again is in Staged and in Unstaged, each with its own diff.
- Each file's diff opens in the same viewer as a commit's: split or unified, the whole file as context, Ignore
  whitespace. A staged rename says where it came from and how similar the two versions are; binary files, mode
  changes, symlinks and empty files are labeled. A conflicted file shows its kind (both modified, deleted by them,
  …) and git's combined diff, conflict markers included.
- Above the files: the branch and its commit, how far it is ahead of or behind its upstream (as of the last
  fetch), and what git is in the middle of: a merge (with the commit it merges), a rebase (its step, such as 3 of
  5, and the commit it stopped at), a cherry-pick, a revert, `git am` or a bisect. Commits link to History, and a
  file's **History** lists its commits in the Files view (a staged rename's under its old name).
- Untracked files are read from disk, up to 4 MiB each (a bigger one is listed without its lines); the list
  shows the first 5,000, and another repository inside the working tree shows as one folder.
- **Stashes** are listed under the changes, newest first. Click one to open what it saved, under it: what
  `git stash show` lists (its changes against the commit it was made on) and the untracked files it kept
  (`git stash -u`), each with its diff. gittree only reads them: nothing is applied, popped or dropped.
- In **History**, an **Uncommitted changes** row sits right above HEAD's commit whenever something isn't
  committed, joined to it by a dashed line. Select it for the same groups beside the list, and a file's diff as
  for a commit. **Changes** in the left column shows how many files are changed, each counted once.
- Read again whenever you come back to the tab or window, and on **Refresh**, in every view, so edits made in your
  editor or a terminal show up; no polling, no file watching. Reading leaves the repository as it was, git's index
  included (see [Safety and security](#safety-and-security)).

### File history & blame

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/files-dark.png">
  <img alt="gittree's Files view: the file tree, the history of src/cart.ts across a rename, and its blame tinted from new to old, with three lines picked for their history" src="docs/screenshots/files-light.png">
</picture>

- **How did this file get here?** The Files view lists the commits that changed a file, newest first, and follows
  it across renames: each row has the change (added, modified, renamed, deleted), its `+`/`−` lines and where a
  rename came from. Select one for blame at that commit, or **Diff** for what it changed in the file.
- **Who wrote this line, and why?** Blame names the commit that last changed each line, with its author and age,
  tinted from orange (new) to grey (old) against the whole repository's history, so a shade means the same age in
  every file. Click a commit for its change, scrolled to those lines; **↶** blames the file as it was before that
  change, under the name it had then.
- Commits listed in the repository's `.git-blame-ignore-revs` (bulk reformatting and the like) are skipped, their
  lines marked ↷; untick **Skip** to blame them anyway. **Ignore whitespace** and **Moved lines** (lines moved
  within the file, or copied from another file the same commit changed, keep the commit that first wrote them)
  are one click away.
- **Line history:** click a line number (Shift+click for a range) and **History of these lines**: the commits that
  changed those lines, followed back through renames, each with its change to them.
- **Find in file** (⌘F) searches the whole file, also the lines not on screen yet. Picked lines get a link to the
  same lines on the hosting service.
- A folder lists the commits that changed something inside it, with how many files and lines; select one for the
  files it changed there.
- Merges are listed where they changed the file themselves (it differs from every parent): compare with each
  parent, or see only the conflict resolutions.
- **Show in History** searches History for every name the file had, so you see where its commits sit in the
  graph, and where other branches changed it too.
- **Browse the files:** a tree beside the history lists the folders and files of the commit you're looking at.
  Click a folder to open it and a file for its history; a folder's **History** button lists the commits that
  changed something inside it. **Filter files** narrows the tree to matching names (`api/lo`: matching paths).
- Or pick a file or folder with the finder (⌘P), or a file with the **History** button next to a changed file in
  History or with the ⌘K palette. A link opens the file at that commit on its hosting service.

### Branches

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/branches-dark.png">
  <img alt="gittree's Branches view: each branch with its last commit, ahead and behind main, merged or maybe merged, its upstream and whether it's active, aging, stale or gone, next to a merged branch's details and the command that deletes it" src="docs/screenshots/branches-light.png">
</picture>

- **Which branches can go?** The Branches view lists every branch once: a local branch together with the remote
  branch it tracks, and each remote branch no local branch tracks. For each one: its last commit and who made it,
  how many commits it is ahead of and behind the default branch, whether it is merged (and by which merge), its
  upstream (in sync, ↑ not pushed, ↓ not pulled, or gone) and when it forked.
- Each branch is **active**, **aging** (no commits for 30 days) or **stale** (for 90 days); the thresholds are
  yours to change in Settings. **Merged** means every commit of the branch is in the default branch, pulled or
  only fetched; **gone** means the branch it tracked was deleted on the remote (a fetch with `--prune` notices, and
  gittree's Fetch prunes).
- **Maybe merged:** a branch merged without a merge commit. gittree checks each branch the default branch doesn't
  reach: its commits may be there as rebased or cherry-picked copies (`git cherry`), it may have been
  squash-merged (one commit with the same change as the whole branch, by `git patch-id`), or its commits may change
  nothing. A squash merge that needed conflict fixes looks like another change and isn't found.
- Compare with another branch than the default one (**vs main ▾**), for example `develop`: the counts, merged and
  the delete commands follow it.
- Filter by **Local** or **Remote**, by **Stale**, **Merged**, **Maybe merged** or **Gone**, and by part of a name
  or author; sort by any column.
- Select a branch for the commands that delete it, locally and on its remote, to copy into a terminal: `git branch
  -d` for a merged branch, `git branch -D` behind a **Copy (force)** that says how many commits it drops. Pick
  several branches (their boxes, or Space) for one set of commands, where **Copy merged only** leaves out the ones
  that need force. gittree never runs them, and names that a shell would read as more than a name are quoted.
- Click a branch's name to focus it in History; a branch on GitHub, GitLab, Bitbucket and the like links to its
  page there, to check its pull request.
- Counted in the browser from the loaded history; only the "maybe merged" checks run git.

### Stats

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/stats-dark.png">
  <img alt="gittree's Stats view: headline numbers, contributors over time for everyone and for each person, and the start of the activity calendar" src="docs/screenshots/stats-light.png">
</picture>

- **Who works on what, and when?** The Stats view counts the commits of the default branch (or another branch, a
  tag, or every branch and tag) in the last 12 months (or the last 3 or 6, a calendar year, or all of the
  history). Merges don't count: the commits they bring in count themselves.
- Headline numbers: commits, people, lines added and removed, and days with commits.
- **Contributors over time:** everyone's commits per week (or month), then a row per person on one shared scale,
  busiest first, so you see who was active when. **Lines** shows lines added (up, green) and removed (down, red)
  instead. People are grouped by name after `.mailmap`, so someone who committed under another name or email
  counts once when the repository's `.mailmap` says so.
- **Activity:** a calendar with a square per day, darker for more commits, and a punch card of weekdays and hours
  on each author's own clock (from their commits' time zones): who commits at night, or at weekends.
- **File hotspots: where is the churn?** The busiest files, by commits or by lines changed, each with who changed
  it most and their share; or a folder tree where each folder adds up what changed inside it, so you can drill
  down from `src/` to the file. A renamed file counts under its name today (its changes from before the rename
  too), and files that aren't on the branch any more are left out (a note says how many).
- **Branch & merge habits:** how commits landed on the branch (its first-parent line) per week or month: merges,
  squash merges (estimated from their subjects: GitHub's `(#123)`, Bitbucket's `Merged in …`, Azure DevOps'
  `Merged PR …`) and direct commits; and how long merged branches lived, from their first commit to the merge: the
  median, the middle half, a histogram and the longest-lived ones.
- **Every column, day, name and file links to History** with the matching search (`author:`, `after:`, `before:`,
  `path:` with every name a file had, `merges:none`), showing only those commits, on the same branch. A week of
  merge habits shows what landed on the branch then (First-parent); a long-lived branch selects its merge, with
  what it brought in marked; **Files** next to a file opens its whole history and blame. Hover or focus anything
  for its numbers; the arrow keys move between columns and days; **Table** shows a chart's numbers as a table.
- **Excluded paths:** lines changed in lockfiles, build output (`dist/`, `build/`), vendored code, minified files
  and source maps don't count. The patterns are yours to change in Settings, much like `.gitignore`'s; **Count them
  too** includes them for a moment. A commit that changed nothing else still counts, without lines.
- The first visit counts what each commit changed (`git diff-tree --numstat`, renames detected), with progress,
  and keeps the counts in gittree's cache folder; later visits, other ranges and other branches only add up. A
  partial clone without the file contents counts commits and files but no lines, and a shallow clone's oldest
  commits count without their changes.

### Jira links

- Issue keys in commit messages and branch names (`feature/SHOP-123-login`) are picked up, and become links once
  you tell gittree where your Jira is (see [Configuration](#configuration)).
- With your project keys configured, only those match. Without them, a generic `ABC-123` pattern skips
  look-alikes such as `UTF-8`, `SHA-256` and `ISO-8601`.
- No Jira API calls, no tokens.

### Fetch and refresh

- **Fetch** in the header runs `git fetch --all --prune`, with git's progress beside the button; **Stop** ends it.
  Then the history reloads, and a list shows which remote branches and tags are new, moved or deleted: click one
  to select its commit.
- The header shows when the repository was last fetched (`FETCH_HEAD`'s time), by gittree or by you.
- gittree never asks for passwords or passphrases: a remote that needs them fails with git's own message and a
  hint (see [Troubleshooting](#troubleshooting)). A fetch that runs longer than 60 seconds is stopped.
- Work you do in a terminal or an IDE shows up too: when you come back to the tab after branches, tags or HEAD
  moved, a banner offers to reload the history, and **Refresh** checks and reloads at once. Your selection,
  search and view stay. The working tree is read again (for the Changes view, History's **Uncommitted changes**
  row and the count next to Changes) each time you come back, and on **Refresh**.

### Repositories and settings

- **One gittree for all your repositories.** Click the repository's name in the header for the repository menu:
  the ones you opened recently and the ones found in your scan roots. Type to filter, or type a path (starting
  with `/` or `~`) to open any repository; folders are suggested as you type, and Tab goes into one.
- A folder that isn't a repository but holds some can become a **scan root** with one click, so all of its
  repositories are listed. **Recent** keeps the last 20; ✕ takes one off the list (the repository stays where it
  is).
- **Settings** (in the left column, or from the home page) edits your scan roots, Jira settings, when branches
  count as aging or stale, and which paths Stats leave out, saved to `config.json` (see
  [Configuration](#configuration)).
- Running `gittree` again while it runs opens the repository in the running gittree, in a new tab, instead of
  starting a second server. Outside a repository, `gittree` opens the home page with your repositories.

### Getting around

- **⌘K** (Ctrl+K on Linux and Windows), or **Go to…** in the header, opens the palette. Type to go to a
  repository, a branch or tag, a commit (by hash or by words of its subject) or a file, or to run an action:
  Fetch, Reload, Date/Topo order, First-parent, Topology only, Branches… (the graph's branch picker), the
  Changes, Branches and Stats views, and Settings. A branch or tag selects
  the commit it points at; Shift+Enter focuses the branch instead. A file opens its history in the Files view;
  Shift+Enter searches the history with `path:` instead. With nothing typed, the palette lists what you picked
  recently in this repository.
- **⌘P** (Ctrl+P) finds a file or folder of the commit you're looking at (HEAD, the commit selected in History,
  or the revision in the Files view) and opens its history.
- Fully usable from the keyboard; see [Keyboard shortcuts](#keyboard-shortcuts).
- The URL holds the view: selected commit, graph order, focused branch, search, comparison and open diff. A reload keeps
  your place, and the browser's Back and Forward buttons retrace your exploration
  (see [URL parameters](#url-parameters)).
- Follows your system's light or dark theme, with text that keeps WCAG AA contrast in both.
- Says what's wrong, and what to do, when something stands in the way: an empty repository or a shallow clone, git
  that can't run, a repository that was moved or deleted, or gittree stopped while its tabs are open (see
  [Troubleshooting](#troubleshooting)).

## Requirements

- **macOS.** That's where gittree is built and tested. Linux should work but hasn't been tested yet.
- **Node.js 22.18** or newer.
- **pnpm 12** ([installation](https://pnpm.io/installation)). The exact version is pinned in `package.json`.
- **git 2.30** or newer. gittree checks the version when it starts. Partial clones stay offline only with git 2.44
  or newer (see [Safety and security](#safety-and-security)).

## Installation

gittree isn't published to npm yet. Install it from source:

```bash
git clone <repository-url> gittree
cd gittree
pnpm install
pnpm build
```

pnpm may list `@tanstack/react-router` and `tsdown` under "Packages awaiting approval". They ship optional agent
skills that gittree's build doesn't need, so you can leave them unapproved.

pnpm 12 has no `pnpm link --global`, so put the `gittree` command on your `PATH` by linking the built CLI into a
folder that's on it:

```bash
mkdir -p ~/.local/bin
ln -s "$PWD/dist/server/cli.js" ~/.local/bin/gittree
```

If `~/.local/bin` isn't on your `PATH` yet, add `export PATH="$HOME/.local/bin:$PATH"` to your shell profile
(such as `~/.zshrc`). Check it with `gittree --version`. To update later, run `git pull`, `pnpm install` and
`pnpm build`; the link keeps working.

You can also skip the link and run gittree from its own folder with `pnpm start`. Relative paths are then
relative to the gittree folder, and options go right after the path, without a `--`:

```bash
pnpm start ~/code/shop --port 4790
```

## Usage

```bash
gittree                       # the repository you're in
gittree ~/code/shop           # any folder inside a repository
gittree ~/code/shop -p 4790   # on a fixed port
gittree --no-open             # print the sign-in link instead of opening the browser
gittree --new ~/code/api      # a separate gittree, even if one is running
```

gittree finds the repository the path belongs to (a work tree or any folder in it, a linked worktree, a `.git`
folder or a bare repository), starts a server on `127.0.0.1` and opens the History view in your default browser:

```text
gittree 1.0.0 · shop (/Users/you/code/shop)
Listening on http://127.0.0.1:52817. Open this one-time sign-in link:

  http://127.0.0.1:52817/auth?token=…

Press Ctrl+C to stop.
```

Press **Ctrl+C** to stop it. While it runs, `gittree` in another terminal (or another folder) doesn't start a
second server: the repository opens in the running one, in a new tab, and the command exits.

```text
gittree is running already, on port 52817: opened api (/Users/you/code/api).
Open this one-time sign-in link (valid for 10 minutes):

  http://127.0.0.1:52817/auth?token=…

Use --new to start a separate gittree.
```

Started in a folder that isn't in a repository, gittree opens its home page instead: the repositories you opened
recently and the ones in your scan roots, and a field to open any repository by its path. If the folder holds
repositories, the page offers to add it as a scan root.

| Option | Description |
|---|---|
| `[path]` | The repository to open. Default: the current folder |
| `-p`, `--port <n>` | Port to listen on. Default: a random free port |
| `--new` | Start a separate gittree, even if one is running (it doesn't take repositories from later runs) |
| `--no-open` | Don't open the browser; just print the sign-in link |
| `--verbose` | Log every request |
| `-v`, `--version` | Print the version |
| `-h`, `--help` | Show the help |

### Signing in

Your browser gets into gittree through the sign-in link, which works once: gittree swaps it for a cookie, and
turns away other browsers, private windows and other web pages. Opening the link again in the same browser just
continues. Each run has its own sign-in, so after a restart use the new link (gittree opens it for you unless you
pass `--no-open`). Running `gittree` again while it runs gives you a fresh link to the running server, valid for
10 minutes.

With a fixed `--port`, bookmarks keep working across restarts once you've signed in with the new link, and so
does your split/unified choice, which browsers store per port.

### The History view

The left column lists the views: **History**, **Changes**, **Branches**, **Files**, **Stats** and **Settings**.
The header shows **gittree** (a link to the home page), the repository (click its name to switch), the checked-out
branch and flags such as *shallow clone*; on the right, **Go to…** (the palette, ⌘K), when the repository was last
fetched, **Fetch**, **Refresh**, and the versions of gittree and git.

1. **Read the topology.** Hover commits to follow their branch lines, and hold Alt/⌥ to see a commit's
   ancestors. Switch between **Date** and **Topo** order in the toolbar.
2. **Inspect a commit.** Click it, or move with ↑/↓ or j/k. The panel on the right shows its message, people,
   relations, Jira keys and changed files.
3. **Find something.** Press / and type, for example `author:alice login` or `jira:SHOP-12 -merges:only`. The
   matches stay lit while the rest dims; switch **Matches** to **Hide** to see only them. Enter jumps to the first
   match, n and N step through the others.
4. **Read a diff.** Click a file, or press Enter for the first one. The diff widens across most of the window,
   with the commit's files beside it: j/k switch files, `[` and `]` switch commits, Esc goes back to the details.
5. **Follow a branch.** Click a branch badge to focus it; the toolbar shows its own commits, fork point and
   merge. Click the badge again or press Esc to clear the focus.
6. **Simplify the graph.** Pick branches under **Branches** (or press b), and turn on **First-parent** (f) to read
   the default branch as a sequence of merges, or **Topology only** (t) to see just how branches fork and merge.
7. **Look inside a merge.** Merges get a **vs** switch above their files: compare with each parent, or pick
   **conflicts** to see only how conflicts were resolved.
8. **Get the latest.** Press **Fetch**: the history reloads and a list shows what changed. If you commit or
   switch branches in a terminal meanwhile, a banner offers to reload when you come back to the tab.
9. **Switch repositories.** Click the repository's name in the header, then a recent or scanned repository, or
   type the path of another one.
10. **Jump anywhere.** Press ⌘K and type a few letters of a branch, tag, commit, file or repository, or of an
    action such as First-parent.
11. **Follow a file.** Hover a changed file and click **History**, press ⌘P and type its name, or browse to it in
    the **Files** view's tree: the Files view lists its commits, and blame shows who last changed each line.
    Click a commit in the blame for its change.
12. **Check what isn't committed.** When something is, an **Uncommitted changes** row sits right above HEAD's
    commit. Select it for the changed files, grouped as in the Changes view; click one, or press Enter for the
    first, to read its diff (j/k and Esc work as for a commit). **Changes view** opens the whole view.

### The Changes view

**Changes** in the left column lists what you haven't committed, in up to four groups: **Conflicts**, **Staged**,
**Unstaged** and **Untracked**, each file with its `+`/`−` lines (a conflict with its kind). Click a file, or step
through all of them with j/k, for its diff on the right; above it, the header says what the diff compares (Staged:
the index against HEAD; Unstaged: the working tree against the index). The diff is split or unified as in History
(a conflict only unified), **Ignore whitespace** is next to it, and **History** lists the file's commits in the
Files view. A file in Staged and in Unstaged has a diff in each: what you staged, and what you changed since.
Above the groups are the branch, its commit (click it to select it in History), where it stands against its
upstream, what git is in the middle of, and when the working tree was read: gittree reads it again when you come
back to the tab and when you press **Refresh**. Under the groups are the **Stashes**, newest first: click one to
list what it saved under it (its changes against the commit it was made on, then any untracked files it kept),
and a file for its diff; j/k go on into them, and a click on the stash closes it. The number next to **Changes**
in the left column counts the changed files, each once (hover it for the groups); it shows in every view.

### The Branches view

**Branches** in the left column lists every branch with its status, newest first. Turn on **Stale**, **Merged**,
**Maybe merged** or **Gone** to see only those (branches with any of them), or type part of a name or an author to
narrow the list; **vs** picks the branch they are compared with. Select a branch, by clicking its row or with ↑/↓,
for its details and the commands that delete it: **Copy commands** (or **Copy (force)**, for a branch with commits
the compared branch doesn't have) puts them on the clipboard. To delete several, tick their boxes (or press Space on
each): the panel then shows one set of commands for all of them. Click a branch's name, or press Enter, to focus
it in History.

### The Files view

**Files** in the left column shows the file tree of HEAD (or of the commit the view was opened from): click a
folder to open it and a file for its history, hover a folder for its **History** button, or type in **Filter
files** to narrow the tree; ⌘P finds a file or folder by name instead. The panel button above the tree hides it
(gittree remembers), and the one left of the path brings it back. Next to the tree, the commits that changed the
file, newest first (j/k step through them); on the right, blame at the selected commit, or with **Diff** what it
changed (a folder shows its changed files). The path above is clickable: each folder in it opens that folder's
history. **Show in History** goes to History with the file's commits lit up, and a link opens the file on its
hosting service. Opened from an older commit, the list ends at that commit and the tree shows that commit's files;
**go to HEAD** lists the newest commits again.

In blame, each commit is named once beside its lines, with its subject below; hover it to light up all its lines.
Click it for its change to those lines, or **↶** to blame the version before it. Click line numbers to pick lines
(Shift+click for a range): **History of these lines** then lists the commits that changed them instead of the whole
file's (the chip above the list goes back), and the hosting link points at them. ⌘F finds text in the file.

### The Stats view

**Stats** in the left column counts the default branch's commits of the last 12 months. Above the charts, pick
another **Range** (the last 3 or 6 months, all time, or a year) or **Branch** (or every branch and tag);
**Excluding 14 patterns** lists the paths that don't count, says what they left out, and has **Count them too**;
**Weeks** and **Months** set the columns of the charts over time. Under **Contributors over time**, switch between
**Commits** and **Lines**; the rows below everyone's are the people, busiest first (**Show everyone** lists the
rest). **File hotspots** lists the busiest files; click **Commits**, **Lines changed** or the name column to
reorder, and **Folders** for the folder tree (▸ opens a folder). **Branch & merge habits** shows how commits landed
on the branch and how long merged branches lived. Click any column, day, name or file for those commits in
History.

### URL parameters

Every view has a link like `http://127.0.0.1:<port>/r/<repo-id>/history?sel=a0bf62b&file=src/app.ts`, where
`<repo-id>` is a short hash of the repository's path, so a repository's path never appears in its URLs. Such a
link works for the repositories gittree lists: recent ones and those in your scan roots.

| Parameter | Meaning |
|---|---|
| `sel` | Selected commit: a full or abbreviated hash (at least 4 characters). Default: HEAD |
| `uncommitted=1` | The **Uncommitted changes** row is selected (while something is uncommitted and HEAD's commit is shown) |
| `order=topo` | Topo order. Default: date order |
| `focus` | Focused branch, such as `feature/login` |
| `parent` | For a merge: compare with parent `2`, `3`, …, or `cc` for its conflict resolutions. Default: the first parent |
| `file` | Path of the file whose diff is open |
| `area` | With `uncommitted=1`: the file's group, `conflicts`, `staged`, `unstaged` or `untracked` |
| `ws=1` | Ignore whitespace in the diff |
| `q` | Search query, such as `author:alice jira:SHOP-12` |
| `matches=hide` | Show only the commits the search matches. Default: dim the others |
| `refs` | Branches preset: `origin` (local + origin), `local` or `head` (current branch). Default: all |
| `show` | Picked branches, separated by spaces (`+` in a URL), such as `main+feature/login`; wins over `refs` |
| `tags=hide` | Hide tags |
| `fp=1` | First-parent |
| `topology=1` | Topology only |

The Changes view (`/r/<repo-id>/changes`) has its own:

| Parameter | Meaning |
|---|---|
| `file` | Path of the file whose diff is open. Default, and when that file has no change left: the first file listed |
| `area` | Its group: `conflicts`, `staged`, `unstaged` or `untracked` (a file can be both staged and unstaged); in the open stash, `stash` (what it changed) or `stash-untracked` (the untracked files it kept) |
| `stash` | The open stash: its commit's full hash. Dropped when the stash is gone |
| `ws=1` | Ignore whitespace in the diff |

The Branches view (`/r/<repo-id>/branches`):

| Parameter | Meaning |
|---|---|
| `sel` | Selected branch, such as `feature/login`, or `origin/x` for a remote branch no local branch tracks |
| `show` | `local` or `remote`: branches with a local, or a remote, copy. Default: all |
| `status` | `stale`, `merged`, `maybe` and `gone`, separated by spaces (`+` in a URL): branches with any of them |
| `q` | Part of a branch name or of its last commit's author |
| `sort` | `name`, `author`, `ahead`, `merged`, `upstream`, `forked` or `status`. Default: the last commit, newest first |
| `rev=1` | Reverse the order |
| `base` | The branch the others are compared with, such as `develop`. Default: the default branch |
| `pick` | Branches picked for deleting together, separated by spaces |

The Files view (`/r/<repo-id>/files`):

| Parameter | Meaning |
|---|---|
| `path` | The file or folder, such as `src/app.ts`. Without it, the view shows the file tree to pick one from |
| `at` | Full hash of the commit the history goes up to. Default: HEAD (following it as it moves) |
| `sel` | Selected commit of the history: a full or abbreviated hash. Default: the newest |
| `parent` | For a merge: compare with parent `2`, `3`, …, or `cc` for its conflict resolutions |
| `file` | In a folder's history: the file whose diff is open. Default: the first one the commit changed |
| `view` | `diff` or `blame`. Default: blame for a file, the change for a line history and for a deletion |
| `ws=1` | Ignore whitespace, in the diff and in blame |
| `moves=1` | Blame follows moved and copied lines |
| `skip=0` | Blame doesn't skip the commits `.git-blame-ignore-revs` lists |
| `lines` | Picked lines of the selected commit's version: `12`, or `10-20` |
| `L` | Line history of lines `10-20` (of the version at `at`, or HEAD): the list shows the commits that changed them |

The Stats view (`/r/<repo-id>/stats`):

| Parameter | Meaning |
|---|---|
| `ref` | A branch or tag, such as `develop` or `v1.2.0`, or `*` for every branch and tag. Default: the default branch |
| `range` | `3m`, `6m`, `all`, or a year such as `2025`. Default: the last 12 months |
| `by` | `week` or `month`: a column per week or per month. Default: weeks for a year or less, months for longer |
| `measure=lines` | Lines added and removed instead of commits |
| `excl=0` | Count changes in the excluded paths too |
| `files=tree` | File hotspots as a folder tree. Default: a list of files |
| `sort` | File hotspots' order: `lines` (lines changed) or `name`. Default: most commits first |

## Keyboard shortcuts

**Commit list**

| Key | Action |
|---|---|
| <kbd>⌘</kbd> <kbd>K</kbd> (<kbd>Ctrl</kbd> <kbd>K</kbd> on Linux and Windows) | Open the palette, on every page |
| <kbd>⌘</kbd> <kbd>P</kbd> (<kbd>Ctrl</kbd> <kbd>P</kbd>) | Find a file or folder and open its history, on every page of a repository |
| <kbd>↓</kbd> <kbd>↑</kbd> or <kbd>j</kbd> <kbd>k</kbd> | Next / previous commit |
| <kbd>PageDown</kbd> <kbd>PageUp</kbd> | 20 commits down / up |
| <kbd>Home</kbd> <kbd>End</kbd> | Top / bottom of the list |
| <kbd>[</kbd> | First parent; on the **Uncommitted changes** row, HEAD's commit |
| <kbd>]</kbd> | Child, preferring the one on the same branch line; on HEAD's commit, the **Uncommitted changes** row |
| <kbd>Enter</kbd> | Open the first changed file's diff (the **Uncommitted changes** row's too) |
| <kbd>Esc</kbd> | Clear the branch focus |
| <kbd>/</kbd> | Go to the search bar |
| <kbd>n</kbd> <kbd>N</kbd> | Next / previous search match |
| <kbd>f</kbd> | First-parent on or off |
| <kbd>t</kbd> | Topology only on or off |
| <kbd>b</kbd> | Open the Branches picker |
| Hold <kbd>Alt</kbd>/<kbd>⌥</kbd> while hovering | Light up all ancestors of the hovered commit |

<kbd>Esc</kbd> also closes the Branches picker, a branch badge's menu (<kbd>↓</kbd> <kbd>↑</kbd> move in it), the
**Tickets** list and a fetch's result.

**In the search bar**

| Key | Action |
|---|---|
| <kbd>↓</kbd> <kbd>↑</kbd> | Choose a suggestion; <kbd>↓</kbd> also brings closed suggestions back |
| <kbd>Tab</kbd> | Complete with the chosen (or first) suggestion |
| <kbd>Enter</kbd> | Take the chosen suggestion; without one, jump to the first match |
| <kbd>Esc</kbd> | Close the suggestions; again to go back to the commit list |

In the palette:

| Key | Action |
|---|---|
| <kbd>↓</kbd> <kbd>↑</kbd> | Choose |
| <kbd>Enter</kbd> | Go there, or run the action; on a file or folder: open its history |
| <kbd>Shift</kbd> <kbd>Enter</kbd> | On a branch: focus it instead of only selecting its commit. On a file or folder: search History with `path:` |
| <kbd>Esc</kbd> | Close the palette |

In the Changes view:

| Key | Action |
|---|---|
| <kbd>j</kbd> <kbd>k</kbd> | Next / previous file, through all the groups and the open stash |

In the Files view:

| Key | Action |
|---|---|
| <kbd>j</kbd> <kbd>k</kbd> | Next (older) / previous (newer) commit of the history |
| <kbd>↓</kbd> <kbd>↑</kbd> <kbd>PageDown</kbd> <kbd>PageUp</kbd> <kbd>Home</kbd> <kbd>End</kbd> | The same, while the list has the focus |
| <kbd>⌘</kbd> <kbd>F</kbd> (<kbd>Ctrl</kbd> <kbd>F</kbd>) | Find in the blamed file |
| <kbd>Enter</kbd> <kbd>Shift</kbd> <kbd>Enter</kbd>, or <kbd>⌘</kbd> <kbd>G</kbd> and <kbd>F3</kbd> | Next / previous match |
| <kbd>Esc</kbd> | Close the find bar; in the blame, clear the picked lines; in **Filter files**, clear it |
| <kbd>↓</kbd> <kbd>↑</kbd> <kbd>PageDown</kbd> <kbd>PageUp</kbd> <kbd>Home</kbd> <kbd>End</kbd> | In the file tree (while it has the focus): move |
| <kbd>→</kbd> <kbd>←</kbd> | In the file tree: open / close a folder; → on an open folder goes into it, ← elsewhere goes to the folder above |
| <kbd>Enter</kbd> | In the file tree: the file's or folder's history; in **Filter files**: into the tree, at the first match (also <kbd>↓</kbd>) |
| <kbd>Space</kbd> | In the file tree: open or close a folder, or show a file's history (as a click does) |

In the Branches view:

| Key | Action |
|---|---|
| <kbd>↓</kbd> <kbd>↑</kbd> or <kbd>j</kbd> <kbd>k</kbd> | Next / previous branch |
| <kbd>Home</kbd> <kbd>End</kbd> | First / last branch |
| <kbd>Space</kbd> | Pick the selected branch for deleting together with others, or drop it |
| <kbd>Enter</kbd> | Focus the selected branch in History |
| <kbd>Esc</kbd> | Clear the selection |
| <kbd>/</kbd> | Go to the filter field; <kbd>Enter</kbd> or <kbd>↓</kbd> there goes back to the list, and <kbd>Esc</kbd> clears it (once it's empty, goes back too) |

In the Stats view (one column, day or hour of a chart has the focus; <kbd>Tab</kbd> moves between charts):

| Key | Action |
|---|---|
| <kbd>←</kbd> <kbd>→</kbd> | Previous / next column; in the calendar, the same weekday a week earlier / later; in the punch card, the hour before / after |
| <kbd>↑</kbd> <kbd>↓</kbd> | In the calendar: the day before / after; in the punch card: the weekday above / below |
| <kbd>Home</kbd> <kbd>End</kbd> | First / last column, day or hour |
| <kbd>Enter</kbd> | Show the column's or day's commits in History |
| <kbd>Esc</kbd> | Close the **Excluding N patterns** panel |

In the repository menu (click the repository's name in the header) and on the home page:

| Key | Action |
|---|---|
| <kbd>↓</kbd> <kbd>↑</kbd> | Choose a repository, or a suggested folder while you type a path |
| <kbd>Enter</kbd> | Open the chosen repository (without one: the first match, or the path as typed) |
| <kbd>Tab</kbd> | While typing a path: go into the chosen (or first) suggested folder |
| <kbd>Esc</kbd> | Close the menu; on the home page, clear the field |

The scan-root field in Settings suggests folders the same way: <kbd>↓</kbd> <kbd>↑</kbd> choose one, <kbd>Tab</kbd>
(or <kbd>Enter</kbd> on a chosen one) goes into it, and <kbd>Enter</kbd> adds the folder as typed.

**With a diff open**

| Key | Action |
|---|---|
| <kbd>j</kbd> <kbd>k</kbd> | Next / previous changed file |
| <kbd>[</kbd> <kbd>]</kbd> | Parent / child commit: stays on the same file if that commit changed it, otherwise opens its first file |
| <kbd>↑</kbd> <kbd>↓</kbd> <kbd>PageUp</kbd> <kbd>PageDown</kbd> <kbd>Home</kbd> <kbd>End</kbd> | Scroll the diff (while the commit list has the focus, they move between commits instead) |
| <kbd>Esc</kbd> | Close the diff and go back to the commit details |

Shortcuts don't fire while you type in a text field or hold <kbd>Cmd</kbd>, <kbd>Ctrl</kbd> or <kbd>Alt</kbd>, so
browser shortcuts keep working; <kbd>Enter</kbd> on a focused button or link presses it. Clicking a commit or
jumping with <kbd>[</kbd> <kbd>]</kbd> adds a browser history entry, while stepping with the arrow keys or
<kbd>j</kbd> <kbd>k</kbd> doesn't, so Back retraces your jumps rather than every step.

**Mouse**

| Do this | To |
|---|---|
| Hover a commit | Light up its branch line and dim the rest (not while a search dims commits or a branch is focused) |
| Click a commit | Select it and show its details |
| Click a branch badge | Focus that branch; click again to clear (the default branch and tags can't be focused) |
| Right-click a branch badge | Focus it, show only that branch, or hide it; on a tag: hide tags |
| Click a branch under **In** in the details | Focus that branch |
| Hover **Merged** in a merge's details | Light up the commits it brought in |
| Click a search chip | Edit the query there; its ✕ removes that term |
| Click **Tickets**, then an issue | Search for that Jira issue; click it again to drop it |
| Click a changed file | Open its diff |
| Hover a changed file and click **History**, or **History** above a diff | List the file's commits in the Files view |
| Click a folder in the Files view's path | List the commits that changed something in it |
| Click a folder in the Files view's tree | Open or close it |
| Hover a folder in the tree and click **History** | List the commits that changed something in it |
| Click a file in the Files view's tree | List its commits |
| Click **Show in History** in the Files view | Search History for the file's commits, under every name it had |
| Click a commit in blame | Show its change, scrolled to those lines |
| Click **↶** next to a commit in blame | Blame the file as it was before that change |
| Click a line number in blame (Shift+click: a range) | Pick lines: marked, linked on the hosting service, ready for **History of these lines** |
| Click **↓ 20**, **↑ 20** or **⋯ N unchanged lines** in a diff | Unfold the context around a change |
| Click **Fetch** in the header | Fetch every remote; **Stop** ends it |
| Click a branch or tag in the fetch result | Select the commit it points at now |
| Click **Refresh**, or **Reload** in the "History changed" banner | Load branches, tags and HEAD again after work elsewhere, and read the working tree again |
| Click **Uncommitted changes** above HEAD's commit in History | Show the uncommitted files beside the list; a file opens its diff |
| Click the repository's name in the header | Switch to a recent or scanned repository, or open one by its path |
| Click **Go to…** in the header | Open the palette |
| Click a stash in the Changes view | List what it saved under it; click it again to close it |
| Click a commit above the Changes view's files | Select it in History: HEAD, the commit being merged, picked or reverted, or a rebase's base and the commit it stopped at |
| Click a branch's name in the Branches view | Focus it in History |
| Click a column header in the Branches view | Sort by that column; click again to reverse |
| Tick a branch's box in the Branches view (the header's box: every branch shown) | Pick it, for one set of delete commands |
| Click ✕ next to a recent repository | Take it off the Recent list |
| Click a column or a day in the Stats view | Show its commits in History (a person's row: theirs; merge habits: what landed on the branch) |
| Click a person's name in the Stats view | Show their commits in History |
| Click a file or folder in File hotspots | Show its commits of the range in History (under every name a file had); **Files**: its whole history and blame |
| Click a long-lived branch in Branch & merge habits | Select its merge in History, with the commits it brought in marked |

## Configuration

Open **Settings** in the left column (or from the home page) to edit your scan roots, Jira settings, branch
staleness thresholds and the paths Stats leave out. They're
saved to `~/.config/gittree/config.json` (`$XDG_CONFIG_HOME/gittree/config.json` when `XDG_CONFIG_HOME` is set),
never inside your repositories. gittree writes the file only when you save Settings or add a scan root, and keeps
any other keys in it, so you can still edit it by hand: gittree reads it on every request, and Save won't
overwrite changes made to the file after the Settings page loaded it.

```json
{
  "scanRoots": ["~/code", "/work"],
  "jira": {
    "baseUrl": "https://your-company.atlassian.net",
    "projectKeys": ["SHOP", "OPS"]
  },
  "staleness": { "agingAfterDays": 14, "staleAfterDays": 60 },
  "stats": { "excludedPaths": ["*.lock", "dist/", "/docs/generated/"] }
}
```

| Key | Meaning |
|---|---|
| `scanRoots` | Folders whose repositories the repository menu and the home page list (up to 20): full paths, or starting with `~`. gittree looks 4 folders deep and skips hidden folders, dependencies (`node_modules`, `vendor`, `venv`) and build output (`build`, `dist`, `target`, …), and stops after 20,000 folders per root (the repository menu says so next to it). None by default |
| `jira.baseUrl` | Your Jira's http(s) address. Issue keys link to `<baseUrl>/browse/<KEY>` |
| `jira.projectKeys` | Project keys to look for, as a list or one string (`"SHOP, OPS"`). Without them, gittree uses a generic pattern |
| `staleness.agingAfterDays` | Days without commits before a branch is *aging* in the Branches view. Default: 30 |
| `staleness.staleAfterDays` | Days without commits before a branch is *stale*; more than `agingAfterDays`. Default: 90 |
| `stats.excludedPaths` | Paths whose changed lines Stats leave out, as patterns much like `.gitignore`'s: `*.lock` matches files anywhere, `dist/` folders anywhere, `/docs/api/` from the top folder, `**` any number of folders (no `!` or `#`). An empty list counts everything. Default: lockfiles (`*.lock`, `*-lock.json`, `*-lock.yaml`, `go.sum`, …), `dist/`, `build/`, `vendor/`, `*.min.*`, `*.map` |

Invalid values in a hand-edited file are skipped rather than fatal, and Settings lists them. Next to
`config.json`, gittree keeps `recents.json` (the last 20 repositories you opened) and, while it runs,
`server.json` (its port, and a secret that lets a second `gittree` hand it a repository; readable only by you).

Stats keep what each commit changed in `~/.cache/gittree` (`$XDG_CACHE_HOME/gittree` when set), one file per
repository, readable only by you. It holds only what gittree can count again: delete it any time.

## Safety and security

gittree is designed to be safe to point at any repository on your machine.

**It only reads.**

- git runs through a fixed allowlist of read-only commands (`log`, `diff-tree`, `rev-parse`, `for-each-ref`,
  `cat-file`, `blame`, `cherry`, `patch-id`, `status`, …). Arguments are passed as arrays, never through a shell,
  and refs and paths that come from the browser are fenced off behind `--end-of-options` and `--` (blame takes
  only a full commit hash, since `--end-of-options` would hide its `--`; line history's path goes inside `-L` and
  is checked like the others).
- It never takes git's optional locks (`GIT_OPTIONAL_LOCKS=0`), so it doesn't compete with your IDE for
  `index.lock`, and it never refreshes the index (`diff.autoRefreshIndex=false`): where `git status` or `git diff`
  in a terminal may rewrite `.git/index`, the Changes view leaves it as it is. Terminal prompts are off, external
  diff tools and textconv filters never run, and variables such as `GIT_DIR` in your shell can't redirect it.
- Blame reads the file as of the commit it blames, never your working-tree copy (`--contents`). The revisions
  your `blame.ignoreRevsFile` setting lists don't apply (git still opens that file; see
  [Troubleshooting](#troubleshooting)): gittree uses `.git-blame-ignore-revs` from that commit instead.
- The Changes view reads untracked files from disk only when `git status` lists them, and only inside the working
  tree; a symlink shows where it points and is never followed. Comparing the working tree runs the repository's
  clean filters (git-lfs's, for example), as any `git status` does.
- Stashes are read from the stash's reflog (`git log -g refs/stash`) and their files with the commands a commit's
  use: gittree never applies, pops or drops one.
- In a partial clone (for example `git clone --filter=blob:none`), git would download missing file contents
  whenever a command needs them. gittree turns that off (`GIT_NO_LAZY_FETCH=1`): where contents aren't stored
  locally, a commit's file list and a file's history have no line counts or renames, diffs, blame and line history
  say so and name the git command that would download them, `content:` and `regex:` searches say they can't
  run, and Stats count files but no lines. This needs git 2.44 or newer; older
  git ignores the setting and may still download them. In a bare partial clone, `.mailmap` may not be applied.
- A test calls every endpoint except Fetch on every fixture repository (sign-in and saving Settings never touch
  one), partial clones included with git 2.44 or newer, and checks that no file in them changed: refs, index,
  working tree and object store stay byte-for-byte the same. Some working-tree files get new timestamps first, so
  a git command that refreshed the index would be caught.
- gittree's own files live in its settings and cache folders (see [Configuration](#configuration)). Scanning the scan roots
  and suggesting folders while you type a path read folder names only.
- The one exception is the **Fetch** button: `git fetch --all --prune`, which updates remote-tracking branches,
  tags and `FETCH_HEAD`, and nothing else; your branches, index and working tree stay as they are. It never
  prompts: terminal prompts and askpass helpers are off, Git Credential Manager may not open windows, and SSH runs
  in batch mode unless you set up your own SSH command (`GIT_SSH_COMMAND`, `GIT_SSH` or `core.sshCommand`). It
  stops after 60 seconds, when you press Stop, or when you close the tab.

**Nothing else can reach it.**

- The server listens on `127.0.0.1` only, on a random port unless you pass `--port`.
- Every request needs the cookie from the one-time sign-in link (HttpOnly, SameSite=Strict, named after the port).
- The `Host` header must be `127.0.0.1:<port>` or `localhost:<port>`, which defeats DNS rebinding. `Origin` and
  `Sec-Fetch-Site` are checked too, so other websites, including other servers on `localhost`, can't call the
  API. No CORS headers are ever sent.
- A second `gittree` hands its repository to the running one with the secret from `server.json`, which only your
  user can read; browsers can't use that way in. The link it gets back works once, for 10 minutes.
- A strict Content Security Policy lets the page load code from, and talk to, the gittree server only. API
  responses are never cached.
- API requests are capped at 1,000 per 10 seconds, far more than the web app sends, so a runaway client can't
  keep git busy. Requests the checks above refuse don't count toward it.
- No telemetry, and no network requests except the ones Fetch makes to your remotes (and on git older than 2.44,
  see the partial-clone note above).

Found a way around any of this? Please report it privately, for example through GitHub's private vulnerability
reporting, rather than in a public issue.

## Performance

gittree is made for repositories of up to about 10,000 commits (of a bigger one, it shows the newest 10,000).
[PLAN.md](PLAN.md) sets a budget for each step, and `pnpm bench` checks it on git-lfs v3.8.1, a public repository
of 9,823 commits, 2,541 of them merges:

| Step | Budget | Measured | With a 4× slower CPU |
|---|---|---|---|
| Opening History, until the commit list answers a click | < 1.5 s | 0.31 s | 0.62 s |
| Scrolling the commit list | 60 fps | 60 fps | 60 fps |
| A commit's details, from the click | < 150 ms | 33 ms | 43 ms |
| A diff, from the click | < 300 ms | 15 ms | 32 ms |
| Stats of the whole history, the first time (counting what every commit changed) | < 10 s | 0.87 s | 1.18 s |
| Stats again, once counted | ≤ 400 ms | 98 ms | 344 ms |

Medians of 5 runs of gittree 1.0.0 on an Apple M3 Pro (36 GB) with macOS 27.2, Node 24.18, git 2.50.1 and
Chromium 159. The last column slows the browser's CPU down 4 times, like an older laptop. There, opening Stats
again comes closest to its budget, and nearly all of that time is the page's own work: laying out and drawing the
charts and the calendar, and reading a 0.8 MB answer. gittree's own request takes 15 ms.

### Running the bench

```bash
pnpm bench                 # git-lfs v3.8.1, cloned into .bench/ on the first run (about 21 MB)
pnpm bench ~/code/shop     # another repository
pnpm bench --throttle 4    # with the browser's CPU slowed down 4 times
```

Each run builds gittree into `.bench/build` (`dist/` stays as it is) and starts it with settings and a cache of
its own, so nothing is counted yet and your recent repositories stay out of it. It times each step in Chromium,
to the frame that shows the result: History opened in a fresh browser each run, the details of 10 commits and a
diff of each, 2 seconds of brisk scrolling, and Stats counted from nothing, then opened again. It prints each
median with the slowest run, the budget and how long gittree's own request took, and exits with 1 when something
is over the budget.

The numbers are saved in `.bench/results`, one file per repository and CPU speed, and the next run shows what
changed since. `--runs <n>` sets the runs per step (default 5), and `--no-build` measures the last build again.
Before the first run, install Playwright's browser with `pnpm exec playwright install chromium`.

## Troubleshooting

**The browser didn't open.** gittree prints `could not open a browser`. Open the sign-in link from the terminal
yourself.

**"This sign-in link was already used".** Each link signs in one browser. Go back to that browser, where the
link (or `http://127.0.0.1:<port>/`) still works, or run `gittree` again for a fresh link to use here.

**"This sign-in link expired".** Links from a second `gittree` work for 10 minutes. Run `gittree` again.

**"This tab isn’t signed in to gittree".** gittree was restarted (each run has its own sign-in), or this is a
different browser. Run `gittree` again: it prints a fresh link to the running gittree.

**"gittree isn’t answering" at the bottom of the page.** gittree was stopped (Ctrl+C) or restarted while the tab
was open. Run `gittree` again and open the link it prints. If gittree came back on its own, **Try again** picks up
where you were; a bar that says the tab isn't signed in any more needs the new link.

**"gittree isn’t running".** The same, before the page could load: gittree was stopped or restarted. Run `gittree`
again and open the link it prints.

**"This repository isn’t in gittree’s lists".** The link (a bookmark, say) points at a repository gittree doesn't
list any more: it was removed from Recent, or isn't in a scan root. Open it by its path on the home page (**Pick a
repository**), or with `gittree <path>`.

**"Page not found".** The address isn't one of gittree's pages: a mistyped or old link. **Pick a repository** goes
to the home page.

**"Request blocked".** gittree answers only at `127.0.0.1:<port>` or `localhost:<port>`, and only its own pages:
an address with another host name (another name for your machine, a proxy) or a link from another website is
turned away. Use the address gittree printed.

**`gittree (another build) is running on port …; starting a new one`** (or `(version …)` in its place). You
rebuilt or upgraded gittree while an older one was running: the new one doesn't hand repositories to the old one.
Stop the old one (Ctrl+C in its terminal) once you're done with its tabs.

**`port 4790 is already in use`.** Pick another `--port`, or leave it out for a random free one.

**gittree reads an option as a path** (`path not found: …/--version`, `expected at most one path`). You probably
ran `pnpm start -- …`: pnpm passes the `--` on to gittree, which treats everything after it as paths. Drop the
`--`.

**`the web app is not built yet`.** Run `pnpm build` in the gittree folder.

**`git … is too old; gittree needs 2.30.0 or newer`.** Update git.

**`git isn’t installed: there’s no git command on your PATH`.** Install git 2.30 or newer (on macOS:
`xcode-select --install`, or Homebrew's `git`), then start gittree again.

**`git isn’t installed: on macOS it comes with the Command Line Tools, which are missing`.** macOS's
`/usr/bin/git` only works once the Command Line Tools are installed, and a macOS update can remove them. Run
`xcode-select --install`, then start gittree again.

**`git can’t run until the Xcode license is accepted`.** Run `sudo xcodebuild -license`, accept it, then start
gittree again.

**"gittree can’t run git".** git stopped working while gittree ran (it was uninstalled, or a macOS update removed
the Command Line Tools). The page says why; fix that as above, then click **Try again**.

**`… isn't a git repository: showing your repositories`.** gittree was started in (or pointed at) a folder
outside any repository, so it shows the home page. Pick a repository there, type the path of one, or, if the
folder holds repositories, add it as a scan root.

**A repository is missing from the repository menu.** It isn't recent and isn't in a scan root, or it's deeper
than 4 folders below one, or inside a skipped folder (hidden, `node_modules`, `build`, …), or the scan of a big
root (your home folder, say) stopped after 20,000 folders, which the menu notes next to it. Type its path, or add
its parent folder in Settings. After cloning a new repository into a scan root, click **Rescan**.

**"This repository isn’t there any more".** Its folder was moved, renamed or deleted, or it's on a disk that
isn't connected. Open it from its new place (**Pick a repository**, or `gittree <new path>`), or connect the disk
and click **Try again**. **Remove from Recent** takes it off the list of recent repositories.

**macOS asks whether your terminal may access Documents, Desktop or Downloads.** gittree read a folder there: a
scan root, or a path you typed. Allow it to see the repositories there. gittree never searches your home folder or
a disk's root unless you add one as a scan root.

**Settings won't save: "… changed since the settings were loaded".** `config.json` was edited (by hand, or by
another gittree) after the page loaded it. Click **Reload settings**, then make your change again.

**Jira keys aren't links.** Set the Jira base URL in **Settings**. If you edit `config.json` by hand, Settings
lists anything in it that gittree couldn't use.

**A diff says the repository is a partial clone and the files "aren't stored locally".** gittree doesn't download
missing objects, and a commit's file list then has no line counts either. To get the contents, run the git command
from the message in the repository, then reload the page.

**Blame says your git config's `blame.ignoreRevsFile` names a file that isn't there.** git reads that file even
though gittree uses `.git-blame-ignore-revs` from the blamed commit, and fails where it's missing. Remove the
global setting (`git config --global --unset blame.ignoreRevsFile`), or set it only in repositories that have the
file.

**Stats take a while the first time.** gittree counts what every commit in the range changed once, with progress
in the view, and keeps the counts; later visits and other ranges only add them up. Leaving the page stops the
counting, and what was counted by then is kept.

**Stats count no lines ("a partial clone without the file contents").** gittree doesn't download missing objects:
it counts commits and files only. Fetching the contents (for example `git backfill` in git 2.49 or newer) and
restarting gittree brings the lines back.

**"Showing the newest 10,000 of N commits".** gittree loads at most 10,000 commits for now; older history isn't
shown yet.

**Fetch fails with `Permission denied (publickey)`, `terminal prompts disabled` or `Host key verification
failed`.** gittree never asks for passwords, passphrases or host-key confirmations. Run `git fetch` in a terminal
once to save your credentials (with a credential helper), add your key to `ssh-agent` or accept the host key,
then fetch in gittree again.

**"The fetch took longer than 60 seconds and was stopped".** A remote is unreachable or very slow; `git fetch` in
a terminal shows what it waits for.

**No hosting-service link next to the hash.** The remote is a local path, or a host gittree doesn't recognize
(see [Commit details](#commit-details) for the supported ones).

## Development

```bash
pnpm install
pnpm fixtures                          # sample repositories in test/fixtures/.repos
pnpm dev test/fixtures/.repos/merges   # API server + Vite with hot reload, on a fixture
```

`pnpm dev [path] [--no-open]` runs the API server under `node --watch` next to Vite with hot reload (Vite proxies
`/api` and `/auth` to it, and prefers port 5173). It opens the browser with a sign-in link that keeps working
when the server restarts. The dev server never takes repositories from a later `gittree`.

| Command | What it does |
|---|---|
| `pnpm dev [path]` | Development setup with hot reload |
| `pnpm build` | Web app (Vite) into `dist/web`; server and CLI (tsdown) into `dist/server/cli.js` |
| `pnpm start [path] [options]` | Run the built CLI |
| `pnpm typecheck` | Type-check the server and the web app |
| `pnpm test` | Unit and server tests (Vitest) |
| `pnpm test:watch` | Vitest in watch mode |
| `pnpm test:e2e` | Build, then run the end-to-end tests in Playwright's Chromium |
| `pnpm fixtures [dir]` | Build the fixture repositories (default: `test/fixtures/.repos`) |
| `pnpm bench [path] [options]` | Time gittree against the performance budget (see [Performance](#performance)) |
| `pnpm screenshots` | Retake the README's screenshots, light and dark, from the fixture repositories into `docs/screenshots` |

Before the first `pnpm test:e2e`, `pnpm bench` or `pnpm screenshots`, install Playwright's browser with
`pnpm exec playwright install chromium`. The last two build gittree into `.bench/build`, so `dist/` stays as it is.

`pnpm test:e2e` builds into `dist/`, which replaces the files under a gittree that's still running from it (your
own, if `gittree` links to this checkout). To leave `dist/` alone, build into another folder inside the checkout,
such as the gitignored `.bench/e2e`, and point the specs there (the built server loads its packages from the
checkout's `node_modules`, so a build in `/tmp` doesn't start; Vite needs an absolute `--outDir`):

```bash
pnpm exec vite build --outDir "$PWD/.bench/e2e/dist/web" --emptyOutDir
pnpm exec tsdown --out-dir "$PWD/.bench/e2e/dist/server"
GITTREE_E2E_CLI="$PWD/.bench/e2e/dist/server/cli.js" pnpm exec playwright test
```

`test/e2e/contrast.spec.ts` checks every view's colour contrast in the light and the dark theme (axe's WCAG AA
rule). For secondary text use `text-muted`, which keeps 4.5:1 on the tints the views put text on, rather than a
grey of your own. Coloured text on a selected row (`--selected-bg`) needs a darker shade than on white: amber-700
falls just short there, amber-800 passes.

### Fixture repositories

The fixtures are generated repositories with fixed authors and dates (and therefore fixed hashes), used by the
tests and handy for trying things out. `pnpm fixtures` builds them into `test/fixtures/.repos`:

| Repository | What it covers |
|---|---|
| `linear` | A straight line of commits |
| `merges` | Feature branches, an octopus merge, criss-cross merges, tags, Jira-style keys |
| `multi-root` | Several root commits, one of them merged in as unrelated history |
| `files` | Renames, moves, deletions, binary files, a mode change, a symlink, a large file, Unicode and other unusual file names |
| `people` | `.mailmap` identities, a cherry-pick (author ≠ committer), Jira keys and look-alikes |
| `branches` | Active, aging, stale, merged and upstream-gone branches, and squash-merged, rebased and partly cherry-picked ones, with `branches-origin.git` as its remote |
| `detached` | A detached HEAD |
| `empty` | No commits yet |
| `shallow` | A shallow clone of `merges` |
| `worktree`, `worktree-linked` | A repository and its linked worktree |
| `submodule` | A superproject with a submodule |
| `conflicts` | A merge with a resolved conflict, a clean 3-way merge and an edit only the merge made; a whitespace-only commit; a GitHub-style `origin` URL |
| `partial` | A blobless partial clone of `conflicts`: only the checked-out files' contents are stored locally |
| `partial-bare.git` | A bare blobless clone of `people`: no file contents at all, not even `.mailmap` |
| `blame` | A file changed by four people over 200 days: a rename, a merge, a function moved in from another file, one moved within it, and a reindent listed in `.git-blame-ignore-revs` |
| `stats` | Five months of commits by four people (one under a second name, joined by `.mailmap`), with lockfile and `dist/` changes, a binary file, a rename, merges, a squash commit and an unmerged branch |
| `sha256` | The `stats` history again in a SHA-256 repository (64-character hashes), plus a branch whose `.git-blame-ignore-revs` lists one |
| `changes` | Uncommitted changes in every group: staged (an edit, a new file, a deletion, a rename with an edit), unstaged (an edit, a deletion, a mode change, a binary file), a file staged and then edited again, untracked text, empty, binary and symlink files; `main` one commit ahead of `origin/main`; two stashes, one with untracked files (`-u`) and one made on the first commit from a branch deleted since |
| `merging` | A merge stopped at conflicts of four kinds (both modified, both added, deleted by us, deleted by them), next to a file that merged cleanly |

The fixtures folder also holds a gittree config of its own (Jira base URL `https://jira.example.com`, keys `SHOP`
and `OPS`). To use it instead of yours:

```bash
XDG_CONFIG_HOME=test/fixtures/.repos/.home/.config gittree test/fixtures/.repos/merges
```

Test runs build their own copy in a temporary folder; `KEEP_FIXTURES=1 pnpm test` keeps it for a look.

### Project layout

```text
src/
  shared/      zod schemas and API types used by both sides
  server/      CLI (and its hand-off to a running gittree), Fastify app, security guard, git runner and
               parsers, repository registry (recents, scan roots), settings, stats and their cache, the
               working tree's changes, routes
  web/         React app: graph layout worker, History view, search, commit details, diff viewer, fetch,
               repository menu and home page, Settings, Cmd+K palette and Cmd+P finder, Changes view, Branches
               view, Files view, Stats view and its charts
test/
  fixtures/    builder for the fixture repositories
  graph/       lane-layout snapshots of most fixtures in both orders; the Branches view's counts against git's
  helpers/     the test app and git helpers the server tests share
  e2e/         Playwright specs
scripts/       pnpm dev (Vite and the API server in watch mode), pnpm bench, pnpm screenshots
docs/          the README's screenshots
PLAN.md        product plan: decisions, architecture, milestones
```

The front end uses TypeScript, React, Vite, TanStack Router, Query and Virtual, Zustand, Tailwind CSS, Shiki and
Comlink; the server uses Node, Fastify and zod. The server talks to git through its command-line interface rather
than a JavaScript git library, for full fidelity (all refs, renames, `.mailmap`, worktrees) and speed.
[PLAN.md](PLAN.md) explains the design in detail.

## Roadmap

gittree follows the milestones in [PLAN.md](PLAN.md); v1.0.0 completes them:

| | Milestone | What it brings |
|---|---|---|
| ✅ | M0 Skeleton | CLI, local server with sign-in, read-only git runner, fixture repositories |
| ✅ | M1 Graph | Commit graph and lane layout, hover and branch focus, keyboard navigation, URL state |
| ✅ | M2 Details & diffs | Commit details, file lists, diff viewer, conflict resolutions, Jira and hosting links |
| ✅ | M3 Search & focus | A search bar (`author:`, `jira:`, `path:`, `content:`, `regex:`, dates, refs, negation, suggestions) that dims or hides non-matching commits, a Jira ticket list; branch picks, First-parent and Topology only views |
| ✅ | M4 Repos & fetch | Fetch with progress, Stop and a list of what changed; a "history changed" banner and Refresh; Settings view, recent repositories and scan roots, a repository menu and home page, one shared gittree; the Cmd+K palette |
| ✅ | M5 Branches | The Branches view: one row per branch with ahead/behind counts, merged and maybe merged (rebased, cherry-picked, squash-merged), upstream state and active/aging/stale (thresholds in Settings), filters and sorting, another base branch, copyable delete commands for one branch or several, links to the hosting service |
| ✅ | M6 File history & blame | The Files view: a file tree with a filter and a ⌘P finder, a file's history across renames with each commit's change to it, a folder's history, Show in History; blame tinted by age, a commit's change from its lines, blame before a change, `.git-blame-ignore-revs`, whitespace and moved lines; line history, find in file, links to the hosting service with line anchors |
| ✅ | M7 Stats | The Stats view: contributors over time (everyone and each person, commits or lines), an activity calendar and punch card, file hotspots with their owners (a list or a folder tree), branch and merge habits (merges, squash merges, direct commits; how long branches lived), links into History, excluded paths in Settings |
| ✅ | M8 Polish | Dark mode with WCAG AA contrast in both themes; pages that say what's wrong (an empty repository, a shallow clone, git that can't run, a moved repository, gittree stopped); a repeatable check against the performance budget (`pnpm bench`) |

After v1.0.0:

| | Feature | What it brings |
|---|---|---|
| ✅ | Changes view | Uncommitted work as `git status` groups it (conflicts, staged, unstaged, untracked) with each file's diff, what git is in the middle of, reading again on focus and Refresh |
| ✅ | Changes view extras | An "Uncommitted changes" row right above HEAD in History, the number of changed files next to Changes, the stashes and what each saved |

Not planned for v1: write actions other than fetch (checkout, branch, merge, …), comparing two arbitrary
commits, live refresh when files change, hosting-service APIs, and repositories far beyond 10,000 commits.

## Contributing

Issues and pull requests are welcome.

- **Bugs:** include the output of `gittree --version` and `git --version`, your OS, and the steps to reproduce,
  ideally with one of the [fixture repositories](#fixture-repositories).
- **Features:** if it isn't in [PLAN.md](PLAN.md)'s milestones, please open an issue to discuss it first. Changes
  that make gittree write to a repository are out of scope for v1.
- **Pull requests:** use pnpm (not npm or yarn), keep each pull request focused, and make sure `pnpm typecheck`,
  `pnpm test` and `pnpm test:e2e` pass. Any new git command has to go through the runner's allowlist in
  [`src/server/git/policy.ts`](src/server/git/policy.ts), and one that reads file contents should be tried on the
  `partial` fixtures: it must not make git download anything. For a change that could slow a view down, compare
  `pnpm bench` before and after.

## License

[MIT](LICENSE) © 2026 Karolis Beliasas
