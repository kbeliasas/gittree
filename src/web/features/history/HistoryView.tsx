import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import type { ChangeArea, ChangedFile, CompareWith, GraphOrder, GraphRef } from '../../../shared/api.ts';
import { Segmented, Toggle } from '../../components/Controls.tsx';
import { errorMessage, ViewMessage } from '../../components/Screens.tsx';
import { firstParent, parentCount } from '../../graph/dag.ts';
import { childrenByLine, findRow, type GraphModel } from '../../graph/model.ts';
import { ancestors, focusBranch, mergedCommits, type BranchFocus } from '../../graph/reach.ts';
import type { GraphView } from '../../graph/view.ts';
import { countKept, intersect } from '../../graph/views.ts';
import { cx } from '../../lib/cx.ts';
import { numberFormat, plural, shortSha } from '../../lib/format.ts';
import { changesQuery, commitQuery, repoInfoQuery, settingsQuery } from '../../lib/queries.ts';
import { isApplied, parseQuery, SERVER_KEYS, toggleJira, type QueryMatch, type Term } from '../../lib/query.ts';
import type { HistorySearch } from '../../lib/search.ts';
import { changedFileCount, listed, pick } from '../changes/selection.ts';
import { DetailsPanel } from '../details/DetailsPanel.tsx';
import { DiffPanel } from '../diff/DiffPanel.tsx';
import { takeBranchesRequest, usePalette } from '../palette/store.ts';
import { setShownSnapshot } from '../repo/freshness.ts';
import { SearchBar } from '../search/SearchBar.tsx';
import { TicketList } from '../search/TicketList.tsx';
import { nextMatch, useSearch, type SearchResult } from '../search/useSearch.ts';
import { BadgeMenu, type BadgeMenuAt } from './BadgeMenu.tsx';
import { adjust, picksSearch, type BranchPicks } from './branches.ts';
import { BranchPicker } from './BranchPicker.tsx';
import { CommitList } from './CommitList.tsx';
import { emphasisInView, maskInView, useGraph, useHover, useShownGraph, type Emphasis, type LoadedGraph } from './state.ts';
import { listIndexOf, viewRowAt } from './uncommitted.ts';
import { UncommittedDetails, UncommittedDiff } from './UncommittedPanels.tsx';
import { useHistoryViews } from './useHistoryViews.ts';

const route = getRouteApi('/r/$repoId/history');

/** History (home): commit graph and list; details of the selected commit, or a file's diff, on the right. */
export function HistoryView() {
  const { repoId } = route.useParams();
  const search = route.useSearch();
  const { data, error, switching } = useGraph(repoId, search.order ?? 'date');
  // What the page shows, for the "history changed" banner.
  const shownSnapshot = data?.model.payload.snapshot;
  useEffect(() => {
    if (shownSnapshot) setShownSnapshot(repoId, shownSnapshot);
  }, [repoId, shownSnapshot]);

  if (!data) {
    return error ? <ViewMessage title="Couldn’t load the history">{errorMessage(error)}</ViewMessage> : <ViewMessage title="Loading history…" />;
  }
  if (data.model.count === 0) {
    const branch = data.model.payload.head.branch;
    return (
      <ViewMessage title="No commits yet">
        {branch ? `HEAD is on ${branch}, which has no commits.` : 'This repository has no commits.'}
      </ViewMessage>
    );
  }
  return <History repoId={repoId} graph={data} search={search} switching={switching} />;
}

/** Whether a commit can be compared with `compare`: that parent exists, or it is a merge for `cc`. */
function supports(model: GraphModel, row: number, compare: CompareWith): boolean {
  const parents = parentCount(model, row);
  return compare === 'cc' ? parents >= 2 : compare <= Math.max(1, parents);
}

function History(props: { repoId: string; graph: LoadedGraph; search: HistorySearch; switching: boolean }) {
  const { repoId, graph, search, switching } = props;
  const navigate = route.useNavigate();
  const { model, analysis } = graph;
  const order = search.order ?? 'date';
  const query = search.q ?? '';

  const offset = model.payload.page.offset;
  const focusRef = search.focus ? model.payload.refs.find((r) => r.name === search.focus && r.kind !== 'tag') : undefined;
  // PLAN §7: branch picks, First-parent and Topology only choose the commits shown…
  const views = useHistoryViews(graph, search, focusRef ? focusRef.commit - offset : -1);
  // …and PLAN §8: among them, search matches dim the rest, or the rest is hidden too.
  const [wantBodies, setWantBodies] = useState(false);
  const found = useSearch(repoId, graph, query, wantBodies);
  const match = useMemo((): QueryMatch | null => {
    if (!found.match) return null;
    const rows = intersect(model.count, found.match.rows, views.scope)!;
    return rows === found.match.rows ? found.match : { rows, count: countKept(model.count, rows) };
  }, [found.match, views.scope, model.count]);
  const hide = search.matches === 'hide' && match !== null;
  const shown = useShownGraph(graph, hide ? match!.rows : views.scope);
  const { view } = shown;
  const jiraBase = useQuery(settingsQuery()).data?.jira.baseUrl ?? null;
  const searchInput = useRef<HTMLInputElement>(null);

  const fromUrl = search.sel ? findRow(model, search.sel) : -1;
  const selected = fromUrl >= 0 ? fromUrl : Math.max(0, model.headRow);
  const selectedSha = model.commits[selected]!.sha;
  const compare: CompareWith = search.parent !== undefined && supports(model, selected, search.parent) ? search.parent : 1;
  const details = useQuery(commitQuery(repoId, selectedSha, compare));
  const files: readonly ChangedFile[] | null = (details.data?.sha === selectedSha && details.data.compare?.files) || null;

  const update = useCallback(
    (patch: HistorySearch, replace = false) => {
      // Selecting a commit leaves the "Uncommitted changes" row.
      const leave: HistorySearch = patch.sel !== undefined ? { uncommitted: undefined, area: undefined } : {};
      void navigate({ search: (previous) => cleanSearch({ ...previous, ...leave, ...patch }), replace });
    },
    [navigate],
  );
  /**
   * Clicks and jumps add a Back entry; stepping with the keyboard replaces it. An open diff stays
   * open, and the comparison carries over when the next commit has that parent too.
   */
  const selection = useCallback(
    (row: number): HistorySearch => ({
      sel: model.commits[row]?.sha,
      parent: search.parent !== undefined && supports(model, row, search.parent) ? search.parent : undefined,
    }),
    [model, search.parent],
  );
  /** Enter on a query the server still answers: the first match, once there is one. */
  const pendingJump = useRef<string | null>(null);
  const select = useCallback(
    (row: number, replace = false) => {
      pendingJump.current = null;
      if (model.commits[row]) update(selection(row), replace);
    },
    [model, update, selection],
  );
  const openFile = useCallback((path: string, replace = false) => update({ file: path }, replace), [update]);
  const closeDiff = useCallback(() => update({ file: undefined, area: undefined }), [update]);
  // Enter right after selecting a commit shouldn't be lost while its file list loads.
  const queryClient = useQueryClient();
  const current = useRef(selectedSha);
  current.current = selectedSha;
  const openFirstFile = useCallback(async () => {
    const sha = selectedSha;
    const data = await queryClient.fetchQuery(commitQuery(repoId, sha, compare)).catch(() => null);
    const first = data?.compare?.files[0];
    if (first && current.current === sha) openFile(first.path);
  }, [queryClient, repoId, selectedSha, compare, openFile]);
  const setCompare = useCallback((value: CompareWith) => update({ parent: value === 1 ? undefined : value }), [update]);
  // The Files view lists the file's commits up to the selected one (or up to HEAD, following it).
  const headSha = model.payload.head.sha;
  const openFileHistory = useCallback(
    (path: string) => void navigate({ to: '/r/$repoId/files', params: { repoId }, search: { path, at: selectedSha === headSha ? undefined : selectedSha } }),
    [navigate, repoId, selectedSha, headSha],
  );
  const openHeadFileHistory = useCallback((path: string) => void navigate({ to: '/r/$repoId/files', params: { repoId }, search: { path } }), [navigate, repoId]);

  // PLAN §8: the "Uncommitted changes" row, right above HEAD's commit while that is in the list.
  const bare = useQuery(repoInfoQuery(repoId)).data?.bare ?? true;
  const changes = useQuery({ ...changesQuery(repoId), enabled: !bare });
  const work = changes.data ?? null;
  const workFiles = work ? changedFileCount(work) : 0;
  const workHead = work?.head.sha ? findRow(model, work.head.sha) : -1;
  const workAt = workFiles > 0 && workHead >= 0 ? (view.viewOf[workHead] ?? -1) : -1;
  const workSelected = search.uncommitted === true && workAt >= 0;
  /** The row is in the URL, and the working tree is still being read for the first time. */
  const workPending = search.uncommitted === true && workAt < 0 && !bare && changes.isPending;
  const workFile = workSelected && search.file !== undefined ? pick(work!, search.area, search.file) : null;
  const selectWork = useCallback(
    (replace = false) => {
      // An open diff stays open: the same file if it has uncommitted changes, else the first one.
      const keep = work && search.file !== undefined ? pick(work, undefined, search.file) : null;
      update({ uncommitted: true, sel: undefined, parent: undefined, area: keep?.area, file: keep?.file.path }, replace);
    },
    [work, search.file, update],
  );
  const openWorkFile = useCallback((area: ChangeArea, path: string, replace = false) => update({ area, file: path }, replace), [update]);
  // The row is gone (nothing uncommitted, or filters hide HEAD's commit): HEAD's commit is selected instead.
  useEffect(() => {
    if (search.uncommitted && workAt < 0 && !workPending) update({ uncommitted: undefined, area: undefined, file: undefined }, true);
  }, [search.uncommitted, workAt, workPending, update]);
  // The URL's file has no uncommitted change left, or moved to another group: name the one shown.
  useEffect(() => {
    if (workFile && (workFile.area !== search.area || workFile.file.path !== search.file)) update({ area: workFile.area, file: workFile.file.path }, true);
  }, [workFile, search.area, search.file, update]);
  const stepFile = useCallback(
    (direction: 1 | -1) => {
      if (workSelected) {
        const all = listed(work!);
        const index = workFile ? all.findIndex((entry) => entry.area === workFile.area && entry.file.path === workFile.file.path) : -1;
        const next = all[index + direction];
        if (next) openWorkFile(next.area, next.file.path, true);
        return;
      }
      const index = files?.findIndex((f) => f.path === search.file) ?? -1;
      const next = files?.[index + direction];
      if (next) openFile(next.path, true);
    },
    [workSelected, work, workFile, openWorkFile, files, search.file, openFile],
  );
  const openFirst = useCallback(async () => {
    if (!workSelected) return openFirstFile();
    const first = listed(work!)[0];
    if (first) openWorkFile(first.area, first.file.path);
  }, [workSelected, work, openFirstFile, openWorkFile]);

  const merged = useMemo(
    () => (parentCount(model, selected) > 1 ? mergedCommits(model, selected, (row) => model.commits[row]!.authorTime) : null),
    [model, selected],
  );

  const focus = useMemo(
    () =>
      focusRef
        ? focusBranch(model, analysis.lines.mainline, analysis.lines.mainlineTip, focusRef.commit - model.payload.page.offset)
        : null,
    [focusRef, model, analysis],
  );
  const toggleFocus = useCallback(
    (ref: GraphRef) => {
      if (search.focus === ref.name) update({ focus: undefined });
      else update({ focus: ref.name, sel: model.commits[ref.commit - model.payload.page.offset]?.sha });
    },
    [search.focus, model, update],
  );

  const hoverRow = useHover((state) => state.row);
  const alt = useHover((state) => state.alt);
  const panelEmphasis = useHover((state) => state.panel);
  useEffect(() => useHover.getState().setRow(null), [view]);
  // Search and focus stay put while the pointer moves; hovering only lights up lines when neither is on.
  const dimmed = !hide && match ? match.rows : null;
  const steady = useMemo((): Emphasis | null => {
    if (panelEmphasis) return emphasisInView(panelEmphasis, view);
    if (focus) {
      const own = focusEmphasis(focus);
      return emphasisInView(dimmed ? { ...own, rows: own.rows.map((lit, row) => lit & dimmed[row]!) } : own, view);
    }
    return dimmed ? emphasisInView({ kind: 'rows', rows: dimmed, marks: new Map() }, view) : null;
  }, [panelEmphasis, focus, dimmed, view]);
  const hovered = useMemo((): Emphasis | null => {
    if (steady || hoverRow === null || hoverRow >= view.dag.count) return null;
    if (alt) return { kind: 'rows', rows: ancestors(view.dag, hoverRow), marks: new Map() };
    return { kind: 'line', line: shown.lines.owner[hoverRow]! };
  }, [steady, hoverRow, alt, view, shown.lines]);
  const emphasis = steady ?? hovered;

  const stepMatch = useCallback(
    (direction: 1 | -1) => {
      const row = match ? nextMatch(match.rows, selected, direction) : -1;
      if (row >= 0) select(row, true);
    },
    [match, selected, select],
  );
  const setQuery = useCallback(
    (q: string, history: 'push' | 'replace') => {
      pendingJump.current = null;
      update({ q: q || undefined }, history === 'replace');
    },
    [update],
  );
  /** Enter in the search bar: the first match (unless the selection is one), then the commit list. */
  const goToResults = useCallback(
    (q: string, history: 'push' | 'replace' | null) => {
      let patch: HistorySearch = history === null ? {} : { q: q || undefined };
      let replace = history === 'replace';
      if (parseQuery(q).some((term) => isApplied(term) && SERVER_KEYS.has(term.key))) {
        pendingJump.current = q; // the server's matches arrive later
      } else {
        const other = found.matchFor(q);
        const rows = other ? intersect(model.count, other.rows, views.scope)! : null;
        if (rows && countKept(model.count, rows) > 0 && !rows[selected]) {
          patch = { ...patch, ...selection(nextMatch(rows, -1, 1)) };
          replace = false;
        }
      }
      if (Object.keys(patch).length > 0) update(patch, replace);
      focusCommitList();
    },
    [found, model.count, views.scope, selected, selection, update],
  );
  useEffect(() => {
    if (pendingJump.current === null || pendingJump.current !== query) return;
    if (match && match.count > 0) {
      if (match.rows[selected]) pendingJump.current = null;
      else select(nextMatch(match.rows, -1, 1));
    } else if (!found.server.progress) {
      pendingJump.current = null; // done, and nothing matched
    }
  }, [query, match, found.server.progress, selected, select]);

  const [pickerOpen, setPickerOpen] = useState(false);
  // The palette's "Branches…" (also from another page: taken once the history shows).
  const branchesRequested = usePalette((state) => state.branchesRequested);
  useEffect(() => {
    if (branchesRequested && takeBranchesRequest()) setPickerOpen(true);
  }, [branchesRequested]);
  const setPicks = useCallback((picks: BranchPicks) => update(picksSearch(picks)), [update]);
  const [badgeMenu, setBadgeMenu] = useState<BadgeMenuAt | null>(null);
  const closeBadgeMenu = useCallback(() => setBadgeMenu(null), []);
  const openBadgeMenu = useCallback((badge: BadgeMenuAt['badge'], x: number, y: number) => setBadgeMenu({ badge, x, y }), []);

  const diffOpen = search.file !== undefined;
  useHistoryKeys({
    view,
    selected,
    select,
    uncommitted: workAt >= 0 ? { at: workAt, selected: workSelected, select: selectWork } : null,
    clearFocus: search.focus ? () => update({ focus: undefined }) : null,
    file: search.file ?? null,
    stepFile,
    openFirstFile: openFirst,
    closeDiff,
    stepMatch: match ? stepMatch : null,
    focusSearch: () => searchInput.current?.focus(),
    toggleFirstParent: () => update({ fp: search.fp ? undefined : true }),
    toggleTopology: () => update({ topology: search.topology ? undefined : true }),
    openBranches: () => setPickerOpen(true),
  });
  const viewSelected = view.viewOf[selected] ?? -1;

  return (
    <div className="flex min-h-0 flex-1">
      <section
        className={cx('@container flex min-w-0 flex-col', diffOpen ? 'w-[clamp(18rem,30%,30rem)] shrink-0' : 'flex-1')}
        aria-label="History"
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-zinc-200 px-3 py-1.5 dark:border-zinc-800">
          <SearchBar
            value={query}
            terms={found.terms}
            onChange={setQuery}
            suggestions={found.suggestions}
            onActivate={() => setWantBodies(true)}
            onSubmit={goToResults}
            onLeave={focusCommitList}
            inputRef={searchInput}
          />
          <MatchCount
            terms={found.terms}
            match={match}
            loading={found.loadingBodies}
            bodiesFailed={found.bodiesError}
            server={found.server}
            onStep={stepMatch}
          />
          <TicketList
            tickets={found.tickets}
            terms={found.terms}
            jiraBase={jiraBase}
            loading={found.loadingBodies}
            onToggle={(key) => update({ q: toggleJira(query, key) || undefined })}
            onOpen={() => setWantBodies(true)}
          />
        </div>
        <Toolbar
          model={model}
          order={order}
          onOrder={(next) => update({ order: next === 'date' ? undefined : next })}
          matches={query === '' ? null : search.matches === 'hide' ? 'hide' : 'dim'}
          onMatches={(next) => update({ matches: next === 'hide' ? 'hide' : undefined })}
          firstParent={search.fp === true}
          onFirstParent={(on) => update({ fp: on ? true : undefined })}
          topology={search.topology === true}
          onTopology={(on) => update({ topology: on ? true : undefined })}
          picker={
            <BranchPicker
              picks={views.picks}
              branches={views.branches}
              head={views.head}
              open={pickerOpen}
              onOpenChange={setPickerOpen}
              onChange={setPicks}
            />
          }
          shownCount={view.dag.count}
          focusName={search.focus ?? null}
          focus={focus}
          onClearFocus={() => update({ focus: undefined })}
          onSelect={select}
          switching={switching || shown.switching}
        />
        {view.dag.count === 0 && !shown.switching ? (
          hide && match?.count === 0 ? (
            <ViewMessage title="No commits match">Change the search, or show all commits with Matches: Dim.</ViewMessage>
          ) : (
            <ViewMessage title="Nothing to show">These branches and views leave no commits. Pick other branches, or turn First-parent or Topology only off.</ViewMessage>
          )
        ) : (
          <CommitList
            graph={graph}
            shown={shown}
            selected={viewSelected}
            emphasis={emphasis}
            marked={merged && merged.count > 0 ? maskInView(merged.rows, view) : null}
            matched={match?.rows ?? null}
            folded={views.folded}
            refShown={views.refShown}
            focused={focusRef?.name ?? null}
            onSelect={select}
            onFocusRef={toggleFocus}
            onBadgeMenu={openBadgeMenu}
            uncommitted={
              work && workAt >= 0
                ? {
                    at: workAt,
                    selected: workSelected,
                    files: workFiles,
                    conflicts: work.conflicts.length,
                    operation: work.operation,
                    onSelect: () => selectWork(),
                  }
                : null
            }
          />
        )}
        {badgeMenu && (
          <BadgeMenu
            at={badgeMenu}
            focused={badgeMenu.badge.ref?.name === search.focus}
            focusable={badgeMenu.badge.ref !== undefined && !badgeMenu.badge.isDefault}
            canHide={adjust(views.picks, views.branches, views.head, { remove: badgeMenu.badge.names }).names.size > 0}
            onFocus={() => badgeMenu.badge.ref && toggleFocus(badgeMenu.badge.ref)}
            onShowOnly={() => setPicks({ preset: 'custom', names: new Set(badgeMenu.badge.names), tags: views.picks.tags })}
            onHide={() => setPicks(adjust(views.picks, views.branches, views.head, { remove: badgeMenu.badge.names }))}
            onHideTags={() => setPicks({ ...views.picks, tags: false })}
            onClose={closeBadgeMenu}
          />
        )}
      </section>
      {workSelected || workPending ? (
        work && workFile ? (
          <UncommittedDiff
            repoId={repoId}
            payload={work}
            readAt={changes.dataUpdatedAt}
            failed={changes.error}
            selected={workFile}
            ignoreWhitespace={search.ws === true}
            onIgnoreWhitespace={(ignore) => update({ ws: ignore ? true : undefined }, true)}
            onClose={closeDiff}
            onOpenFile={(area, path) => openWorkFile(area, path)}
            onFileHistory={openHeadFileHistory}
          />
        ) : (
          <UncommittedDetails
            repoId={repoId}
            payload={work}
            readAt={changes.dataUpdatedAt}
            failed={changes.error}
            onOpenFile={(area, path) => openWorkFile(area, path)}
            onFileHistory={openHeadFileHistory}
          />
        )
      ) : diffOpen ? (
        <DiffPanel
          repoId={repoId}
          graph={graph}
          row={selected}
          compare={compare}
          details={details}
          path={search.file!}
          ignoreWhitespace={search.ws === true}
          onClose={closeDiff}
          onOpenFile={openFile}
          onCompare={setCompare}
          onIgnoreWhitespace={(ignore) => update({ ws: ignore ? true : undefined }, true)}
          onFileHistory={openFileHistory}
        />
      ) : (
        <DetailsPanel
          repoId={repoId}
          graph={graph}
          row={selected}
          compare={compare}
          details={details}
          merged={merged}
          onSelect={select}
          onFocusRef={toggleFocus}
          onCompare={setCompare}
          onOpenFile={openFile}
          onFileHistory={openFileHistory}
        />
      )}
    </div>
  );
}

function focusEmphasis(focus: BranchFocus): Extract<Emphasis, { kind: 'rows' }> {
  const rows = focus.own.slice();
  const marks = new Map<number, 'fork' | 'merge'>();
  if (focus.fork >= 0) {
    rows[focus.fork] = 1;
    marks.set(focus.fork, 'fork');
  }
  if (focus.merge >= 0) {
    rows[focus.merge] = 1;
    marks.set(focus.merge, 'merge');
  }
  return { kind: 'rows', rows, marks };
}

function cleanSearch(search: HistorySearch): HistorySearch {
  const clean: HistorySearch = {};
  if (search.sel) clean.sel = search.sel;
  if (search.order === 'topo') clean.order = 'topo';
  if (search.focus) clean.focus = search.focus;
  if (search.parent !== undefined) clean.parent = search.parent;
  if (search.uncommitted) clean.uncommitted = true;
  if (search.file) clean.file = search.file;
  if (search.area && search.uncommitted) clean.area = search.area;
  if (search.ws) clean.ws = true;
  if (search.q) clean.q = search.q;
  if (search.matches === 'hide') clean.matches = 'hide';
  if (search.refs) clean.refs = search.refs;
  if (search.show) clean.show = search.show;
  if (search.tags === 'hide') clean.tags = 'hide';
  if (search.fp) clean.fp = true;
  if (search.topology) clean.topology = true;
  return clean;
}

function focusCommitList() {
  requestAnimationFrame(() => (document.querySelector('[data-commit-list]') as HTMLElement | null)?.focus({ preventScroll: true }));
}

const PAGE_ROWS = 20;

/**
 * PLAN §7 keys: ↑/↓ or j/k move, [ / ] parent / child, Enter opens the first file's diff, Esc
 * closes the diff or clears the focus. Alt shows ancestors on hover. With a diff open, j/k step
 * through the files, and the arrow keys scroll the diff unless the commit list has the focus.
 * PLAN §8: / goes to the search bar, n / N to the next / previous match. Moves stay within the
 * commits shown; from a hidden selection they start where it would be. f and t toggle First-parent
 * and Topology only, b opens the Branches picker. The "Uncommitted changes" row is a place in the
 * list like the commits; [ goes from it to HEAD's commit, ] from HEAD's commit to it.
 */
function useHistoryKeys(options: {
  view: GraphView;
  /** The selected graph row. */
  selected: number;
  select(row: number, replace?: boolean): void;
  /** The "Uncommitted changes" row: HEAD's view row, which it sits above; null when it isn't shown. */
  uncommitted: { at: number; selected: boolean; select(replace?: boolean): void } | null;
  clearFocus: (() => void) | null;
  /** The file whose diff is open. */
  file: string | null;
  /** With a diff open: the next or previous file. */
  stepFile(direction: 1 | -1): void;
  /** Opens the selection's first file, waiting for the commit's file list if needed. */
  openFirstFile(): Promise<void>;
  closeDiff(): void;
  /** Steps through search matches; null without a search. */
  stepMatch: ((direction: 1 | -1) => void) | null;
  focusSearch(): void;
  toggleFirstParent(): void;
  toggleTopology(): void;
  openBranches(): void;
}) {
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Alt') {
        useHover.getState().setAlt(true);
        return;
      }
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return;
      const { view, selected, select, uncommitted, clearFocus, file, stepFile, openFirstFile, closeDiff, stepMatch, focusSearch } = latest.current;
      const { toggleFirstParent, toggleTopology, openBranches } = latest.current;
      const count = view.dag.count;
      const at = uncommitted?.selected ? -1 : (view.viewOf[selected] ?? -1);
      const work = uncommitted?.at ?? -1;
      const size = count + (uncommitted ? 1 : 0);
      const inList = event.target instanceof Element && event.target.closest('[data-commit-list]') !== null;
      const diffKeys = file !== null && !inList;
      /** Selects what is at a place in the list: a commit, or the "Uncommitted changes" row. */
      const selectAt = (index: number) => {
        const row = viewRowAt(index, work);
        if (row < 0) uncommitted!.select(true);
        else select(view.rows[row]!, true);
      };
      /** What is `delta` places away from the selection in the list. */
      const move = (delta: number) => {
        if (size === 0) return;
        let base: number;
        if (uncommitted?.selected) base = work;
        else if (at >= 0) base = listIndexOf(at, work);
        else {
          // A hidden selection: from where it would be, the row above HEAD's coming before HEAD's.
          const after = firstShownAfter(view, selected);
          base = (work >= 0 && after > work ? after + 1 : after) - (delta > 0 ? 1 : 0);
        }
        selectAt(Math.max(0, Math.min(size - 1, base + delta)));
      };

      if (file !== null && (event.key === 'j' || event.key === 'k')) {
        stepFile(event.key === 'j' ? 1 : -1);
        event.preventDefault();
        return;
      }
      switch (event.key) {
        case 'ArrowDown':
        case 'j':
          if (diffKeys) return; // scroll the diff
          move(1);
          break;
        case 'ArrowUp':
        case 'k':
          if (diffKeys) return;
          move(-1);
          break;
        case 'PageDown':
          if (diffKeys) return;
          move(PAGE_ROWS);
          break;
        case 'PageUp':
          if (diffKeys) return;
          move(-PAGE_ROWS);
          break;
        case 'Home':
          if (diffKeys || size === 0) return;
          selectAt(0);
          break;
        case 'End':
          if (diffKeys || size === 0) return;
          selectAt(size - 1);
          break;
        case '[': {
          if (uncommitted?.selected) {
            select(view.rows[work]!); // HEAD's commit, right below
            break;
          }
          const parent = at >= 0 ? firstParent(view.dag, at) : -1;
          if (parent < 0 || parent >= count) return;
          select(view.rows[parent]!);
          break;
        }
        case ']': {
          if (uncommitted && !uncommitted.selected && at === work) {
            uncommitted.select(); // the uncommitted changes go on top of HEAD's commit
            break;
          }
          const child = at >= 0 ? childrenByLine(view.dag, view.layout.lane, at)[0] : undefined;
          if (child === undefined) return;
          select(view.rows[child]!);
          break;
        }
        case 'n':
        case 'N':
          if (!stepMatch) return;
          stepMatch(event.key === 'n' ? 1 : -1);
          break;
        case '/':
          focusSearch();
          break;
        case 'f':
          toggleFirstParent();
          break;
        case 't':
          toggleTopology();
          break;
        case 'b':
          openBranches();
          break;
        case 'Enter': {
          // A focused button or link handles Enter itself.
          if (file !== null || isInteractive(event.target)) return;
          void openFirstFile();
          break;
        }
        case 'Escape':
          if (file !== null) {
            closeDiff();
            (document.querySelector('[data-commit-list]') as HTMLElement | null)?.focus({ preventScroll: true });
          } else if (clearFocus) {
            clearFocus();
          } else {
            return;
          }
          break;
        default:
          return;
      }
      event.preventDefault();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Alt') useHover.getState().setAlt(false);
    };
    const onBlur = () => useHover.getState().setAlt(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);
}

/** The first view row showing a commit below graph row `row` (view rows keep the graph's order); the count when none does. */
function firstShownAfter(view: GraphView, row: number): number {
  let low = 0;
  let high = view.rows.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (view.rows[mid]! > row) high = mid;
    else low = mid + 1;
  }
  return low;
}

function isInteractive(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('button, a, input, select, textarea, summary, [role="button"]') !== null;
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

interface ToolbarProps {
  model: GraphModel;
  order: GraphOrder;
  onOrder(order: GraphOrder): void;
  /** How search misses are shown; null without a search. */
  matches: 'dim' | 'hide' | null;
  onMatches(matches: 'dim' | 'hide'): void;
  firstParent: boolean;
  onFirstParent(on: boolean): void;
  topology: boolean;
  onTopology(on: boolean): void;
  /** The Branches picker. */
  picker: ReactNode;
  /** Commits the list shows. */
  shownCount: number;
  focusName: string | null;
  focus: BranchFocus | null;
  onClearFocus(): void;
  onSelect(row: number): void;
  switching: boolean;
}

function Toolbar(props: ToolbarProps) {
  const { model, order, onOrder, matches, onMatches, firstParent, onFirstParent, topology, onTopology, picker, shownCount } = props;
  const { focusName, focus, onClearFocus, onSelect, switching } = props;
  const { total } = model.payload.page;
  return (
    <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-zinc-200 px-3 py-1 text-xs dark:border-zinc-800">
      <span className="text-muted">Order</span>
      <Segmented
        label="Graph order"
        value={order}
        options={[
          { value: 'date', label: 'Date', title: 'Newest first: what happened when' },
          { value: 'topo', label: 'Topo', title: "Each branch's commits kept together, fewer crossings" },
        ]}
        onChange={onOrder}
      />
      <Toggle on={firstParent} onChange={onFirstParent} title="Only one branch’s first-parent line: the focused branch’s, else the default branch’s (f)">
        First-parent
      </Toggle>
      <Toggle on={topology} onChange={onTopology} title="Only branch tips, tags, merges, fork points and roots; +N counts what was folded (t)">
        Topology only
      </Toggle>
      {picker}
      {matches && (
        <>
          <span className="text-muted">Matches</span>
          <Segmented
            label="Search misses"
            value={matches}
            options={[
              { value: 'dim', label: 'Dim', title: 'Show every commit; the ones that don’t match are dimmed' },
              { value: 'hide', label: 'Hide', title: 'Show only the matches, linked through the commits in between' },
            ]}
            onChange={onMatches}
          />
        </>
      )}

      {focusName && (
        <div role="status" className="flex min-w-0 items-center gap-1.5 rounded-full bg-zinc-100 py-0.5 pr-1 pl-2.5 dark:bg-zinc-800">
          <span className="truncate">
            Focus: <strong className="font-semibold">{focusName}</strong>
            {focus ? (
              <>
                {' · '}
                {focus.ownCount === 0 ? 'no commits of its own' : plural(focus.ownCount, 'own commit')}
                {focus.fork >= 0 && (
                  <>
                    {' · forked from '}
                    <CommitButton model={model} row={focus.fork} onSelect={onSelect} />
                  </>
                )}
                {focus.merge >= 0 ? (
                  <>
                    {' · merged in '}
                    <CommitButton model={model} row={focus.merge} onSelect={onSelect} />
                  </>
                ) : (
                  focus.ownCount > 0 && ' · not merged'
                )}
              </>
            ) : (
              ' · not in the loaded history'
            )}
          </span>
          <button
            type="button"
            aria-label="Clear focus"
            title="Clear focus (Esc)"
            className="rounded-full px-1.5 hover:bg-zinc-200 dark:hover:bg-zinc-700"
            onClick={onClearFocus}
          >
            ✕
          </button>
        </div>
      )}

      <span className="ml-auto shrink-0 text-muted" data-commit-count>
        {switching ? (
          'Loading…'
        ) : model.truncated ? (
          <span className="text-amber-700 dark:text-amber-400" title="Older commits aren't loaded; this version shows the newest commits only.">
            Showing the newest {numberFormat.format(model.count)} of {plural(total, 'commit')}
            {shownCount < model.count && ` · ${numberFormat.format(shownCount)} shown`}
          </span>
        ) : shownCount < model.count ? (
          `${numberFormat.format(shownCount)} of ${plural(model.count, 'commit')} shown`
        ) : (
          plural(model.count, 'commit')
        )}
      </span>
    </div>
  );
}

/** "12 matches", with buttons for n / N; or why the query can't be used. */
const KIND_LABEL = { path: 'paths', content: 'contents', regex: 'changed lines' } as const;

function MatchCount(props: {
  terms: readonly Term[];
  match: QueryMatch | null;
  loading: boolean;
  /** Why message bodies couldn't load; subjects are still searched. */
  bodiesFailed: string | null;
  server: SearchResult['server'];
  onStep(direction: 1 | -1): void;
}) {
  const { terms, match, loading, bodiesFailed, server, onStep } = props;
  const { progress } = server;
  const problem = terms.find((t) => t.error);
  const flagged = problem && (
    <span className="max-w-48 shrink truncate text-xs text-red-700 dark:text-red-400" title={problem.error} data-search-problem>
      {problem.error}
    </span>
  );
  if (!match) return flagged ?? null;
  const button = 'rounded px-1 hover:bg-zinc-100 disabled:opacity-40 dark:hover:bg-zinc-800';
  return (
    <div className="flex shrink-0 items-center gap-0.5 text-xs text-zinc-600 dark:text-zinc-400" data-match-count>
      <span aria-live="polite" className="mr-1 tabular-nums" title={loading ? 'Still reading commit messages: only subjects searched so far' : undefined}>
        {match.count === 0 ? (progress ? 'No matches yet' : 'No matches') : plural(match.count, 'match', 'matches')}
        {loading && '…'}
      </span>
      {bodiesFailed && (
        <span className="mr-1 text-amber-700 dark:text-amber-400" title={`Couldn’t read the commit messages: ${bodiesFailed}`}>
          (subjects only)
        </span>
      )}
      {progress ? (
        <span className="mr-1 flex items-center gap-1" data-search-progress>
          <span>Searching {progress.kinds.map((kind) => KIND_LABEL[kind]).join(' and ')}</span>
          <progress className="h-1 w-12 accent-sky-600" max={progress.total} value={progress.searched} aria-label="Search progress" />
          <button type="button" className={button} title="Stop searching; what was found so far stays" onClick={server.stop}>
            Stop
          </button>
        </span>
      ) : (
        server.stopped && (
          <span className="mr-1 flex items-center gap-1 text-amber-700 dark:text-amber-400">
            stopped, partial
            <button type="button" className={button} onClick={server.restart}>
              Search again
            </button>
          </span>
        )
      )}
      {flagged}
      <button type="button" className={button} aria-label="Previous match" title="Previous match (N)" disabled={match.count === 0} onClick={() => onStep(-1)}>
        ↑
      </button>
      <button type="button" className={button} aria-label="Next match" title="Next match (n)" disabled={match.count === 0} onClick={() => onStep(1)}>
        ↓
      </button>
    </div>
  );
}

function CommitButton({ model, row, onSelect }: { model: GraphModel; row: number; onSelect(row: number): void }) {
  return (
    <button
      type="button"
      className="font-mono text-sky-700 hover:underline dark:text-sky-300"
      title={model.commits[row]?.subject}
      onClick={() => onSelect(row)}
    >
      {shortSha(model.commits[row]!.sha)}
    </button>
  );
}
