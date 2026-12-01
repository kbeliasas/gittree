import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMatch, useNavigate } from '@tanstack/react-router';
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { cx } from '../../lib/cx.ts';
import { shortAge, shortSha } from '../../lib/format.ts';
import { tildify } from '../../lib/paths.ts';
import { isPaletteShortcut, PALETTE_KEYS } from '../../lib/platform.ts';
import { graphQuery, reloadRepo, repoInfoQuery, reposQuery, treeQuery } from '../../lib/queries.ts';
import type { HistorySearch } from '../../lib/search.ts';
import { startFetch, stopFetch, useFetchState } from '../repo/fetch.ts';
import { dismissStale } from '../repo/freshness.ts';
import { rankPalette, type Candidate, type RunOptions } from './rank.ts';
import { readRecentPicks, rememberPick } from './recent.ts';
import { closePalette, requestBranches, togglePalette, usePalette } from './store.ts';
import { pathTerm } from './terms.ts';

/**
 * PLAN §8 Cmd+K palette, on every page: go to a repository, branch or tag (its commit; Shift+Enter
 * focuses a branch), commit (by hash or subject) or file (a `path:` search until M6), or run an
 * action. Hand-rolled, like the Branches picker (M4, the user's pick).
 */
export function CommandPalette() {
  const open = usePalette((state) => state.open);
  useEffect(() => {
    // Capture: the shortcut works in text fields too, before their own key handling.
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!isPaletteShortcut(event)) return;
      event.preventDefault();
      togglePalette();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);
  return open ? <PaletteDialog /> : null;
}

function PaletteDialog() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const repoMatch = useMatch({ from: '/r/$repoId', shouldThrow: false });
  const historyMatch = useMatch({ from: '/r/$repoId/history', shouldThrow: false });
  const repoId = repoMatch?.params.repoId;
  const history: HistorySearch = historyMatch?.search ?? {};
  const order = history.order ?? 'date';
  const scope = repoId ?? 'home';

  const repos = useQuery(reposQuery());
  const info = useQuery({ ...repoInfoQuery(repoId ?? ''), enabled: repoId !== undefined });
  const graph = useQuery({ ...graphQuery(repoId ?? '', order), enabled: repoId !== undefined });
  const headSha = graph.data?.head.sha ?? null;
  const tree = useQuery({ ...treeQuery(repoId ?? '', headSha ?? ''), enabled: repoId !== undefined && headSha !== null });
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
    if (!repoId) return [action('settings', 'Settings', 'Scan roots, Jira and branch staleness', () => void navigate({ to: '/settings' }))];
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
      action('branches-view', 'Branches view', 'Stale, merged and gone branches, and the commands that delete them', () =>
        void navigate({ to: '/r/$repoId/branches', params: { repoId } }),
      ),
      action('settings', 'Settings', 'Scan roots, Jira and branch staleness', () => void navigate({ to: '/r/$repoId/settings', params: { repoId } })),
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
    return (tree.data?.paths ?? []).map((path) => {
      const slash = path.lastIndexOf('/');
      return {
        key: `file:${path}`,
        group: 'files',
        title: path.slice(slash + 1),
        text: path,
        titleOffset: slash + 1,
        detail: slash >= 0 ? path.slice(0, slash) : undefined,
        hint: 'path: search',
        run: () => toHistory({ q: pathTerm(path) }),
      };
    });
  }, [tree.data, historyMatch, repoId]);

  const candidates = useMemo(() => [...actions, ...repoItems, ...graphItems, ...fileItems], [actions, repoItems, graphItems, fileItems]);
  const sections = useMemo(() => rankPalette(deferredQuery, candidates, recentPicks), [deferredQuery, candidates, recentPicks]);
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
      const item = deferredQuery === query ? flat[current] : rankPalette(query, candidates, recentPicks)[0]?.items[0];
      if (item) run(item.candidate, { shift: event.shiftKey });
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closePalette();
    } else if (event.key === 'Tab') {
      event.preventDefault(); // the focus stays in the palette
    }
  };

  const loading = deferredQuery.trim() !== '' && repoId !== undefined && (graph.isPending || (headSha !== null && tree.isPending));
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
        aria-label="Command palette"
        className="mx-auto mt-[12vh] flex max-h-[70vh] w-[min(42rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-lg border border-zinc-200 bg-[var(--page-bg)] text-sm shadow-2xl dark:border-zinc-700"
      >
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-label="Go to, or run"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={flat.length > 0 ? optionId(current) : undefined}
          placeholder={repoId ? 'Go to a branch, tag, commit, file or repository, or run an action' : 'Go to a repository, or run an action'}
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
              <div id={`${id}-${section.group}`} role="presentation" className="px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">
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
                    {candidate.detail && <span className="min-w-0 truncate text-xs text-zinc-500 dark:text-zinc-400">{candidate.detail}</span>}
                    {candidate.hint && (
                      <span className="ml-auto shrink-0 pl-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                        {candidate.hint.length === 1 ? <kbd className="rounded border border-zinc-300 px-1 font-sans dark:border-zinc-600">{candidate.hint}</kbd> : candidate.hint}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
          {flat.length === 0 && !loading && (
            <p className="px-3 py-3 text-zinc-500 dark:text-zinc-400">{query.trim() === '' ? 'Nothing to show yet.' : 'Nothing matches.'}</p>
          )}
          {loading && <p className="px-3 py-2 text-xs text-zinc-500 dark:text-zinc-400">Loading branches, commits and files…</p>}
        </div>
        <div className="flex flex-wrap gap-x-3 border-t border-zinc-200 px-4 py-1.5 text-[11px] text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
          <span>↑↓ choose</span>
          <span>Enter go</span>
          {repoId && <span>Shift+Enter focus a branch</span>}
          <span>Esc close</span>
          <span className="ml-auto">{PALETTE_KEYS}</span>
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
