import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMatch, useNavigate } from '@tanstack/react-router';
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { cx } from '../../lib/cx.ts';
import { shortAge, shortSha } from '../../lib/format.ts';
import { tildify } from '../../lib/paths.ts';
import { FINDER_KEYS, isFinderShortcut, isPaletteShortcut, PALETTE_KEYS } from '../../lib/platform.ts';
import { graphQuery, reloadRepo, repoInfoQuery, reposQuery, treeQuery } from '../../lib/queries.ts';
import type { HistorySearch } from '../../lib/search.ts';
import type { FilesSearch } from '../files/search.ts';
import { startFetch, stopFetch, useFetchState } from '../repo/fetch.ts';
import { dismissStale } from '../repo/freshness.ts';
import { rankPalette, type Candidate, type RunOptions } from './rank.ts';
import { readRecentPicks, rememberPick } from './recent.ts';
import { closePalette, requestBranches, togglePalette, usePalette, type PaletteMode } from './store.ts';
import { pathTerm } from './terms.ts';

/**
 * PLAN §8 Cmd+K palette, on every page: go to a repository, branch or tag (its commit; Shift+Enter
 * focuses a branch), commit (by hash or subject) or file (its history in the Files view;
 * Shift+Enter: a `path:` search), or run an action. Hand-rolled, like the Branches picker (M4, the
 * user's pick). In a repository, Cmd+P opens it as the file finder (M6): the files and folders of
 * the revision on screen.
 */
export function CommandPalette() {
  const open = usePalette((state) => state.open);
  const mode = usePalette((state) => state.mode);
  const inRepo = useRef(false);
  inRepo.current = useMatch({ from: '/r/$repoId', shouldThrow: false }) !== undefined;
  useEffect(() => {
    // Capture: the shortcuts work in text fields too, before their own key handling.
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (isPaletteShortcut(event)) {
        event.preventDefault();
        togglePalette('all');
      } else if (isFinderShortcut(event) && inRepo.current) {
        // Outside a repository there are no files to find, and ⌘P still prints.
        event.preventDefault();
        togglePalette('files');
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);
  return open ? <PaletteDialog key={mode} mode={mode} /> : null;
}

const FULL_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** The file finder lists more files than the palette's mix of everything. */
const FINDER_LIMITS = { files: 50 } as const;

function PaletteDialog({ mode }: { mode: PaletteMode }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const repoMatch = useMatch({ from: '/r/$repoId', shouldThrow: false });
  const historyMatch = useMatch({ from: '/r/$repoId/history', shouldThrow: false });
  const filesMatch = useMatch({ from: '/r/$repoId/files', shouldThrow: false });
  const repoId = repoMatch?.params.repoId;
  const history: HistorySearch = historyMatch?.search ?? {};
  const order = history.order ?? 'date';
  const scope = repoId ?? 'home';
  const finder = mode === 'files' && repoId !== undefined;

  const repos = useQuery(reposQuery());
  const info = useQuery({ ...repoInfoQuery(repoId ?? ''), enabled: repoId !== undefined });
  const graph = useQuery({ ...graphQuery(repoId ?? '', order), enabled: repoId !== undefined });
  const headSha = graph.data?.head.sha ?? null;
  const infoHead = info.data?.head.sha ?? null;
  // The finder lists the revision on screen: the Files view's, History's selected commit, else HEAD's.
  const selectedSha = useMemo(() => {
    const sel = history.sel;
    if (!sel) return null;
    if (FULL_HASH.test(sel)) return sel;
    return graph.data?.commits.find((commit) => commit.sha.startsWith(sel))?.sha ?? null;
  }, [history.sel, graph.data]);
  const rev = finder ? (filesMatch?.search.at ?? selectedSha ?? infoHead) : headSha;
  const tree = useQuery({ ...treeQuery(repoId ?? '', rev ?? ''), enabled: repoId !== undefined && rev !== null });
  const fetching = useFetchState(repoId ?? '').status === 'running';

  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [active, setActive] = useState(0);
  const [recentPicks] = useState(() => readRecentPicks(scope));
  const input = useRef<HTMLInputElement>(null);
  const id = useId();

  // However the palette closes (Esc, ⌘K, a click outside, a pick), the focus goes back where it
  // was, unless something else took it (the Branches picker's filter).
  useEffect(() => {
    const previous = document.activeElement;
    input.current?.focus();
    return () => {
      const now = document.activeElement;
      if ((now === null || now === document.body) && previous instanceof HTMLElement && previous.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);

  /** This repository's history with `patch` applied, keeping the view when it is already showing. */
  const toHistory = (patch: HistorySearch) => {
    if (!repoId) return;
    const keep = historyMatch !== undefined;
    void navigate({
      to: '/r/$repoId/history',
      params: { repoId },
      search: (previous: Record<string, unknown>) => (keep ? { ...previous, ...patch } : patch),
    });
  };
  const select = (sha: string, extra: HistorySearch = {}) => toHistory({ sel: sha, file: undefined, parent: undefined, ...extra });
  /** A file's or folder's history in the Files view. */
  const toFiles = (search: FilesSearch) => {
    if (repoId) void navigate({ to: '/r/$repoId/files', params: { repoId }, search });
  };

  const actions = useMemo((): Candidate[] => {
    const action = (key: string, title: string, detail: string, run: () => void, hint?: string): Candidate => ({
      key: `action:${key}`,
      group: 'actions',
      title,
      // "branches" typed in full is the Branches… action, ahead of a repository called branches.
      text: title.endsWith('…') ? title.slice(0, -1) : undefined,
      detail,
      hint,
      idle: true,
      run,
    });
    if (!repoId) return [action('settings', 'Settings', 'Scan roots, Jira, branch staleness and paths stats leave out', () => void navigate({ to: '/settings' }))];
    const list: Candidate[] = [];
    if (info.data && info.data.remotes.length > 0) {
      list.push(
        fetching
          ? action('fetch', 'Stop fetching', 'What was fetched so far stays', () => stopFetch(repoId))
          : action('fetch', 'Fetch', 'New commits, branches and tags from every remote', () => void startFetch(repoId, client)),
      );
    }
    const topo = order === 'topo';
    list.push(
      action('reload', 'Reload', 'Load branches, tags and HEAD again', () => {
        dismissStale(repoId);
        void reloadRepo(client, repoId);
      }),
      action('order', topo ? 'Date order' : 'Topo order', topo ? 'Newest commits first' : 'Each branch’s commits together', () =>
        toHistory({ order: topo ? undefined : 'topo' }),
      ),
      action(
        'first-parent',
        `Turn ${history.fp ? 'off' : 'on'} First-parent`,
        'One branch’s first-parent line: main as a sequence of merges',
        () => toHistory({ fp: history.fp ? undefined : true }),
        'f',
      ),
      action(
        'topology',
        `Turn ${history.topology ? 'off' : 'on'} Topology only`,
        'Only branch tips, tags, merges, fork points and roots',
        () => toHistory({ topology: history.topology ? undefined : true }),
        't',
      ),
      action(
        'branches',
        'Branches…',
        'Pick which branches the graph shows',
        () => {
          requestBranches();
          if (!historyMatch) toHistory({});
        },
        'b',
      ),
      action('changes-view', 'Changes view', 'Uncommitted changes: conflicts, staged, unstaged and untracked files, with their diffs', () =>
        void navigate({ to: '/r/$repoId/changes', params: { repoId } }),
      ),
      action('branches-view', 'Branches view', 'Stale, merged and gone branches, and the commands that delete them', () =>
        void navigate({ to: '/r/$repoId/branches', params: { repoId } }),
      ),
      action('stats-view', 'Stats view', 'Who commits when: contributors over time, a calendar and a punch card', () =>
        void navigate({ to: '/r/$repoId/stats', params: { repoId } }),
      ),
      action('settings', 'Settings', 'Scan roots, Jira, branch staleness and paths stats leave out', () =>
        void navigate({ to: '/r/$repoId/settings', params: { repoId } }),
      ),
    );
    return list;
    // toHistory and select only read what the dependencies cover.
  }, [repoId, info.data, fetching, order, history.fp, history.topology, historyMatch, client, navigate]);

  const repoItems = useMemo((): Candidate[] => {
    if (!repos.data) return [];
    const { home, recent, found } = repos.data;
    return [...recent, ...found]
      .filter((entry) => !entry.missing)
      .map((entry) => {
        const where = tildify(entry.path, home);
        const current = entry.id === repoId;
        return {
          key: `repo:${entry.id}`,
          group: 'repos',
          title: entry.name,
          also: where,
          detail: where,
          hint: current ? 'open' : entry.openedAt !== null ? 'recent' : 'scan root',
          idle: entry.openedAt !== null && !current,
          run: () => void navigate({ to: '/r/$repoId/history', params: { repoId: entry.id } }),
        };
      });
  }, [repos.data, repoId, navigate]);

  const graphItems = useMemo((): Candidate[] => {
    const payload = graph.data;
    if (!payload) return [];
    const offset = payload.page.offset;
    const items: Candidate[] = [];
    for (const ref of payload.refs) {
      const commit = payload.commits[ref.commit - offset];
      if (!commit) continue;
      // The default branch and tags can't be focused (as with their badges).
      const focusable = ref.kind !== 'tag' && ref.name !== payload.defaultBranch;
      items.push({
        key: `ref:${ref.kind}:${ref.name}`,
        group: 'refs',
        title: ref.name,
        detail: commit.subject,
        hint: ref.kind === 'tag' ? 'tag' : ref.kind === 'remote' ? 'remote branch' : 'branch',
        run: ({ shift }: RunOptions) => select(commit.sha, shift && focusable ? { focus: ref.name } : {}),
      });
    }
    const now = Date.now() / 1000;
    payload.commits.forEach((commit, row) => {
      const author = payload.authors[commit.author]?.name ?? '';
      items.push({
        key: `commit:${commit.sha}`,
        group: 'commits',
        title: commit.subject || '(no subject)',
        detail: `${shortSha(commit.sha)} · ${author} · ${shortAge(commit.authorTime, now)}`,
        sha: commit.sha,
        row,
        run: () => select(commit.sha),
      });
    });
    return items;
  }, [graph.data, historyMatch, repoId]);

  const fileItems = useMemo((): Candidate[] => {
    const paths = tree.data?.paths ?? [];
    // Another revision than HEAD stays in the Files view's URL; HEAD's is followed as it moves.
    const at = rev !== null && rev !== infoHead ? rev : undefined;
    const item = (path: string, folder: boolean): Candidate => {
      const slash = path.lastIndexOf('/');
      const name = path.slice(slash + 1);
      return {
        key: `${folder ? 'folder' : 'file'}:${path}`,
        group: 'files',
        title: folder ? `${name}/` : name,
        text: folder ? `${path}/` : path,
        titleOffset: slash + 1,
        detail: slash >= 0 ? path.slice(0, slash) : undefined,
        hint: folder ? 'folder' : finder ? undefined : 'file',
        // An empty finder lists the top folder, like a file browser.
        idle: finder && slash === -1,
        run: ({ shift }: RunOptions) => (shift ? toHistory({ q: pathTerm(path) }) : toFiles({ path, at })),
      };
    };
    const files = paths.map((path) => item(path, false));
    return finder ? [...foldersOf(paths).map((folder) => item(folder, true)), ...files] : files;
  }, [tree.data, rev, infoHead, finder, historyMatch, repoId]);

  const candidates = useMemo(
    () => (finder ? fileItems : [...actions, ...repoItems, ...graphItems, ...fileItems]),
    [finder, actions, repoItems, graphItems, fileItems],
  );
  const sections = useMemo(
    () => rankPalette(deferredQuery, candidates, recentPicks, finder ? FINDER_LIMITS : undefined),
    [deferredQuery, candidates, recentPicks, finder],
  );
  const flat = useMemo(() => sections.flatMap((section) => section.items), [sections]);
  useEffect(() => setActive(0), [deferredQuery]);
  const current = Math.min(active, Math.max(0, flat.length - 1));
  const optionId = (index: number) => `${id}-option-${index}`;
  useEffect(() => {
    document.getElementById(optionId(current))?.scrollIntoView({ block: 'nearest' });
  });

  const run = (candidate: Candidate, options: RunOptions) => {
    rememberPick(scope, candidate.key);
    closePalette();
    candidate.run(options);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (flat.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current + step + flat.length) % flat.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      // The list may still show the results for the text before the last keystroke: Enter goes by
      // what is typed, so a quick "topo" + Enter runs Topo order, not what was listed before.
      const item = deferredQuery === query ? flat[current] : rankPalette(query, candidates, recentPicks, finder ? FINDER_LIMITS : undefined)[0]?.items[0];
      if (item) run(item.candidate, { shift: event.shiftKey });
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closePalette();
    } else if (event.key === 'Tab') {
      event.preventDefault(); // the focus stays in the palette
    }
  };

  const loading = finder
    ? rev !== null && tree.isPending
    : deferredQuery.trim() !== '' && repoId !== undefined && (graph.isPending || (headSha !== null && tree.isPending));
  const elsewhere = finder && rev !== null && rev !== infoHead ? ` at ${shortSha(rev)}` : '';
  let index = 0;
  return (
    <div
      className="fixed inset-0 z-50 bg-black/30 dark:bg-black/50"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) closePalette();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={finder ? 'File finder' : 'Command palette'}
        className="mx-auto mt-[12vh] flex max-h-[70vh] w-[min(42rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-lg border border-zinc-200 bg-[var(--page-bg)] text-sm shadow-2xl dark:border-zinc-700"
      >
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-label={finder ? 'Find a file or folder' : 'Go to, or run'}
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={flat.length > 0 ? optionId(current) : undefined}
          placeholder={
            finder
              ? `Go to a file or folder${elsewhere}`
              : repoId
                ? 'Go to a branch, tag, commit, file or repository, or run an action'
                : 'Go to a repository, or run an action'
          }
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          className="w-full border-b border-zinc-200 bg-transparent px-4 py-3 text-base outline-none dark:border-zinc-700"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <div id={`${id}-list`} role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-auto p-1">
          {sections.map((section) => (
            <div key={section.group} role="group" aria-labelledby={`${id}-${section.group}`} data-palette-group={section.group}>
              <div id={`${id}-${section.group}`} role="presentation" className="px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-muted uppercase">
                {section.title}
              </div>
              {section.items.map((item) => {
                const position = index++;
                const { candidate } = item;
                return (
                  <div
                    key={candidate.key}
                    id={optionId(position)}
                    role="option"
                    aria-selected={position === current}
                    className={cx('flex cursor-pointer items-baseline gap-3 rounded px-3 py-1.5', position === current && 'bg-zinc-100 dark:bg-zinc-800')}
                    onPointerMove={() => {
                      if (position !== current) setActive(position);
                    }}
                    onClick={(event) => run(candidate, { shift: event.shiftKey })}
                  >
                    <span className="max-w-[60%] shrink-0 truncate">
                      <Highlighted text={candidate.title} positions={item.highlight} />
                    </span>
                    {candidate.detail && <span className="min-w-0 truncate text-xs text-muted">{candidate.detail}</span>}
                    {candidate.hint && (
                      <span className="ml-auto shrink-0 pl-2 text-[11px] text-muted">
                        {candidate.hint.length === 1 ? <kbd className="rounded border border-zinc-300 px-1 font-sans dark:border-zinc-600">{candidate.hint}</kbd> : candidate.hint}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
          {flat.length === 0 && !loading && (
            <p className="px-3 py-3 text-muted">{query.trim() === '' ? 'Nothing to show yet.' : 'Nothing matches.'}</p>
          )}
          {loading && (
            <p className="px-3 py-2 text-xs text-muted">{finder ? 'Loading files…' : 'Loading branches, commits and files…'}</p>
          )}
        </div>
        <div className="flex flex-wrap gap-x-3 border-t border-zinc-200 px-4 py-1.5 text-[11px] text-muted dark:border-zinc-700">
          <span>↑↓ choose</span>
          {finder ? (
            <>
              <span>Enter history</span>
              <span>Shift+Enter path: search in History</span>
            </>
          ) : (
            <>
              <span>Enter go</span>
              {repoId && <span>Shift+Enter focus a branch, or search a file’s path</span>}
            </>
          )}
          <span>Esc close</span>
          <span className="ml-auto">{finder ? FINDER_KEYS : PALETTE_KEYS}</span>
        </div>
      </div>
    </div>
  );
}

function Highlighted({ text, positions }: { text: string; positions: readonly number[] }): ReactNode {
  if (positions.length === 0) return text;
  const marked = new Set(positions);
  const parts: ReactNode[] = [];
  let start = 0;
  for (let i = 1; i <= text.length; i++) {
    if (i < text.length && marked.has(i) === marked.has(start)) continue;
    const slice = text.slice(start, i);
    parts.push(
      marked.has(start) ? (
        <mark key={start} className="bg-transparent font-semibold text-sky-700 dark:text-sky-300">
          {slice}
        </mark>
      ) : (
        slice
      ),
    );
    start = i;
  }
  return parts;
}

/** Every folder that holds one of `paths`, nested ones included. */
function foldersOf(paths: readonly string[]): string[] {
  const folders = new Set<string>();
  for (const path of paths) {
    for (let slash = path.lastIndexOf('/'); slash > 0; slash = path.lastIndexOf('/', slash - 1)) {
      const folder = path.slice(0, slash);
      if (folders.has(folder)) break; // and so are the folders above it
      folders.add(folder);
    }
  }
  return [...folders];
}
