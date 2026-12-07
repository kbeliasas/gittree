import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { getRouteApi, Link } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';

import type { ChangeArea, ChangesPayload, CommitDetails, Stash, WorkOperation } from '../../../shared/api.ts';
import { errorMessage, ViewMessage } from '../../components/Screens.tsx';
import { cx } from '../../lib/cx.ts';
import { dateTime, longAge, numberFormat, shortAge, shortSha } from '../../lib/format.ts';
import { changeDiffQuery, changesQuery, commitQuery, repoInfoQuery, stashesQuery } from '../../lib/queries.ts';
import { useNow } from '../../lib/useNow.ts';
import { FileList } from '../details/FileList.tsx';
import { DiffView, FileDiffView, ModeToggle } from '../diff/DiffPanel.tsx';
import { useDiffMode, type DiffMode } from '../diff/mode.ts';
import { cleanChangesSearch, type ChangesSearch } from './search.ts';
import {
  AREA_NAMES,
  AREAS,
  CONFLICT_LABELS,
  emptyMessage,
  historyPath,
  isStashPart,
  listed,
  operationTitle,
  pick,
  pickStashFile,
  STASH_PARTS,
  stashHistoryPath,
  stashLabel,
  upstreamText,
  type Selected,
  type StashFiles,
  type StashPart,
  type StashSelected,
  type Where,
} from './selection.ts';

const route = getRouteApi('/r/$repoId/changes');

/** PLAN §8 Changes: what is uncommitted in the working tree, grouped as git status groups it, with each file's diff; the stashes below. */
export function ChangesView() {
  const { repoId } = route.useParams();
  const { data: repo } = useSuspenseQuery(repoInfoQuery(repoId));
  if (repo.bare) {
    return <ViewMessage title="No working tree">This is a bare repository: it has no working tree, so nothing in it is uncommitted.</ViewMessage>;
  }
  return <ChangesLoader repoId={repoId} />;
}

/** The working tree is read again on focus and on Refresh by the repository's page (useReadOnFocus), whichever view is open. */
function ChangesLoader({ repoId }: { repoId: string }) {
  const changes = useQuery(changesQuery(repoId));
  if (!changes.data) {
    return changes.error ? (
      <ViewMessage title="Couldn’t read the changes">{errorMessage(changes.error)}</ViewMessage>
    ) : (
      <ViewMessage title="Reading the working tree…" />
    );
  }
  return <ChangesPage repoId={repoId} payload={changes.data} readAt={changes.dataUpdatedAt} failed={changes.error} />;
}

interface ChangesPageProps {
  repoId: string;
  payload: ChangesPayload;
  /** When the payload was read, in milliseconds. */
  readAt: number;
  /** Why the last read failed; the payload is an older one then. */
  failed: Error | null;
}

/** What j and k step through: a working-tree file or a file of the open stash. */
interface Entry {
  area: Where;
  path: string;
}

/** The open stash's files; null while they load. */
interface OpenStash {
  stash: Stash;
  files: StashFiles | null;
  error: Error | null;
}

function ChangesPage({ repoId, payload, readAt, failed }: ChangesPageProps) {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const [mode, setMode] = useDiffMode();
  const stashList = useQuery(stashesQuery(repoId));
  const stashes = stashList.data?.stashes ?? null;
  const shownStash = (search.stash && stashes?.find((stash) => stash.sha === search.stash)) || null;
  const open = useStashFiles(repoId, shownStash);
  const ignoreWhitespace = search.ws === true;
  const listRef = useRef<HTMLElement>(null);

  // The URL's file, in the working tree or the open stash; 'pending' while the stash it names loads.
  const selected = useMemo((): Selected | StashSelected | null | 'pending' => {
    if (isStashPart(search.area)) {
      if (search.stash && stashes === null && !stashList.error) return 'pending';
      if (open) {
        if (!open.files) return open.error ? null : 'pending';
        const found = pickStashFile(open.files, search.area, search.file);
        if (found) return { ...found, stash: open.stash };
      }
      return pick(payload, undefined, undefined);
    }
    return pick(payload, search.area, search.file);
  }, [payload, search.area, search.file, search.stash, stashes, stashList.error, open]);
  const current = selected === 'pending' ? null : selected;

  const entries = useMemo((): Entry[] => {
    const working = listed(payload).map(({ area, file }) => ({ area: area as Where, path: file.path }));
    const stashed = open?.files ? STASH_PARTS.flatMap((area) => open.files![area].map((file) => ({ area: area as Where, path: file.path }))) : [];
    return [...working, ...stashed];
  }, [payload, open]);

  const update = useCallback(
    (patch: ChangesSearch, replace = false) => void navigate({ search: (previous) => cleanChangesSearch({ ...previous, ...patch }), replace }),
    [navigate],
  );
  const openFile = useCallback((area: Where, path: string, replace = false) => update({ area, file: path }, replace), [update]);
  const openHistory = useCallback(
    (path: string, at?: string) => void navigate({ to: '/r/$repoId/files', params: { repoId }, search: { path, at } }),
    [navigate, repoId],
  );
  /** Opens a stash's files under it (its first file's diff on the right), or closes the open one. */
  const toggleStash = useCallback(
    (stash: Stash) => {
      if (search.stash === stash.sha) update({ stash: undefined, ...(isStashPart(search.area) ? { area: undefined, file: undefined } : {}) });
      else update({ stash: stash.sha, area: 'stash', file: undefined });
    },
    [search.stash, search.area, update],
  );

  // The URL names no file, one that is no longer changed, or a stash that is gone: it names what is shown instead.
  useEffect(() => {
    if (selected === 'pending') return;
    const patch: ChangesSearch = {};
    if (search.stash && stashes && !shownStash) patch.stash = undefined;
    if (selected) {
      if (selected.area !== search.area || selected.file.path !== search.file) Object.assign(patch, { area: selected.area, file: selected.file.path });
    } else if (search.area !== undefined || search.file !== undefined) {
      Object.assign(patch, { area: undefined, file: undefined });
    }
    if (Object.keys(patch).length > 0) update(patch, true);
  }, [selected, search.area, search.file, search.stash, stashes, shownStash, update]);

  const index = current ? entries.findIndex((entry) => entry.area === current.area && entry.path === current.file.path) : -1;
  useFileKeys(entries, index, openFile);
  // Keeps the open file in sight as j and k move through the list.
  useEffect(() => {
    if (!current) return;
    listRef.current?.querySelector(`[data-area="${current.area}"] [data-path="${CSS.escape(current.file.path)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const fromStash = current !== null && isStashPart(current.area);
  const conflict = current?.area === 'conflicts';

  return (
    <div className="flex min-h-0 flex-1" aria-label="Changes">
      <nav ref={listRef} aria-label="Changed files" className="w-[clamp(14rem,30%,24rem)] shrink-0 overflow-y-auto border-r border-zinc-200 dark:border-zinc-800">
        <Summary repoId={repoId} payload={payload} readAt={readAt} failed={failed} />
        <div className="p-2">
          {AREAS.every((area) => payload[area].length === 0) && <p className="px-1 text-sm text-muted">Nothing to commit.</p>}
          <ChangeGroups
            payload={payload}
            selected={current && !isStashPart(current.area) ? { area: current.area, path: current.file.path } : null}
            onOpen={(area, path) => openFile(area, path)}
            onHistory={(path) => openHistory(path)}
          />
          {stashes && stashes.length > 0 && (
            <StashList
              stashes={stashes}
              open={open}
              selected={current && fromStash ? { area: current.area as StashPart, path: current.file.path } : null}
              onToggle={toggleStash}
              onOpen={(area, path) => openFile(area, path)}
              onHistory={(path, at) => openHistory(path, at)}
            />
          )}
          {stashList.error && <p className="mt-3 px-1 text-xs text-muted">Couldn’t read the stashes: {errorMessage(stashList.error)}</p>}
          {entries.length > 1 && (
            <p className="mt-4 px-1 text-[11px] text-muted">
              <kbd>j</kbd> / <kbd>k</kbd> next / previous file
            </p>
          )}
        </div>
      </nav>

      <section aria-label="Diff" className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-zinc-200 px-3 py-1 text-xs dark:border-zinc-800">
          <span className="min-w-24 flex-1 truncate">{current && <DiffTitle selected={current} />}</span>
          <ModeToggle mode={conflict ? 'unified' : mode} onChange={setMode} disabled={conflict} disabledTitle="A conflict shows as one combined diff" />
          <label className="flex items-center gap-1.5 whitespace-nowrap" title="Ignore changes in whitespace (git diff -w)">
            <input type="checkbox" checked={ignoreWhitespace} onChange={(event) => update({ ws: event.target.checked || undefined })} />
            Ignore whitespace
          </label>
        </header>
        {current && isStashPart(current.area) ? (
          <StashDiff
            key={`${current.area}:${(current as StashSelected).stash.sha}:${current.file.path}`}
            repoId={repoId}
            selected={current as StashSelected}
            ignoreWhitespace={ignoreWhitespace}
            mode={mode}
            onHistory={openHistory}
          />
        ) : current ? (
          <ChangeDiff
            key={`${current.area}:${current.file.path}`}
            repoId={repoId}
            selected={current as Selected}
            ignoreWhitespace={ignoreWhitespace}
            mode={conflict ? 'unified' : mode}
            onHistory={(path) => openHistory(path)}
            historyPath={historyPath(payload, current.area as ChangeArea, (current as Selected).file)}
          />
        ) : selected === 'pending' ? (
          <ViewMessage title="Reading the stash…" />
        ) : (
          <ViewMessage title="No uncommitted changes">
            {payload.head.sha
              ? 'The working tree and the index match HEAD. New files would be listed too; ignored ones never are.'
              : 'No commits yet, nothing staged and no new files.'}
            {stashes && stashes.length > 0 && ' Open a stash on the left to see what it saved.'}
          </ViewMessage>
        )}
      </section>
    </div>
  );
}

/** What the open diff compares, above it. */
function DiffTitle({ selected }: { selected: Selected | StashSelected }) {
  if (!isStashPart(selected.area)) {
    const names = AREA_NAMES[selected.area];
    return (
      <>
        <span className="font-medium">{names.name}</span>
        <span className="text-muted"> · {names.compares}</span>
      </>
    );
  }
  const { stash } = selected as StashSelected;
  return (
    <>
      <span className="font-medium">stash@{`{${stash.index}}`}</span>
      <span className="text-muted">
        {' · '}
        {selected.area === 'stash' ? `compared with ${shortSha(stash.base)}, the commit it was made on` : 'an untracked file it saved'}
      </span>
    </>
  );
}

/** A stash's files from the commit endpoints: the stash commit against its first parent, and its untracked files' commit. */
function useStashFiles(repoId: string, stash: Stash | null): OpenStash | null {
  const tracked = useQuery({ ...commitQuery(repoId, stash?.sha ?? '', 1), enabled: stash !== null });
  const untracked = useQuery({ ...commitQuery(repoId, stash?.untracked ?? '', 1), enabled: stash?.untracked != null });
  return useMemo(() => {
    if (!stash) return null;
    const files = (details: CommitDetails | undefined, sha: string | null) => (sha === null ? [] : details?.sha === sha ? (details.compare?.files ?? []) : null);
    const stashed = files(tracked.data, stash.sha);
    const saved = files(untracked.data, stash.untracked);
    const error = tracked.error ?? (stash.untracked ? untracked.error : null);
    return { stash, files: stashed && saved ? { stash: stashed, 'stash-untracked': saved } : null, error };
  }, [stash, tracked.data, tracked.error, untracked.data, untracked.error]);
}

/** The groups' file lists (PLAN §8 Changes), shared with History's "Uncommitted changes" details. */
export function ChangeGroups(props: {
  payload: ChangesPayload;
  /** The file whose diff is open. */
  selected: { area: ChangeArea; path: string } | null;
  onOpen(area: ChangeArea, path: string): void;
  /** Opens a file's history (up to HEAD) in the Files view. */
  onHistory(path: string): void;
}) {
  const { payload, selected, onOpen, onHistory } = props;
  return (
    <>
      {AREAS.map((area) => {
        const group = payload[area];
        if (group.length === 0) return null;
        const count = area === 'untracked' ? payload.untrackedTotal : group.length;
        return (
          <section key={area} aria-label={AREA_NAMES[area].name} data-area={area} className="mb-3">
            <h3 className="flex items-baseline gap-1.5 px-1 pb-0.5 text-xs font-semibold">
              {AREA_NAMES[area].name}
              <span className="font-normal tabular-nums text-muted">{numberFormat.format(count)}</span>
            </h3>
            <FileList
              files={group}
              selected={selected?.area === area ? selected.path : undefined}
              onOpen={(path) => onOpen(area, path)}
              onHistory={onHistory}
              historyPath={(file) => historyPath(payload, area, file)}
              note={(file) => (file.conflict ? CONFLICT_LABELS[file.conflict] : file.repository ? 'repository' : undefined)}
            />
            {area === 'untracked' && count > group.length && (
              <p className="mt-1 px-1 text-xs text-muted">The first {numberFormat.format(group.length)} are listed.</p>
            )}
          </section>
        );
      })}
    </>
  );
}

/** PLAN §8: the stashes under the changes, newest first; one at a time opens its files under it. */
function StashList(props: {
  stashes: readonly Stash[];
  open: OpenStash | null;
  selected: { area: StashPart; path: string } | null;
  onToggle(stash: Stash): void;
  onOpen(area: StashPart, path: string): void;
  /** Opens a file's history up to the stash's base commit. */
  onHistory(path: string, at: string): void;
}) {
  const { stashes, open, selected, onToggle, onOpen, onHistory } = props;
  return (
    <section aria-label="Stashes" data-area="stashes" className="mb-3">
      <h3 className="flex items-baseline gap-1.5 px-1 pb-0.5 text-xs font-semibold">
        Stashes
        <span className="font-normal tabular-nums text-muted">{numberFormat.format(stashes.length)}</span>
      </h3>
      <ul className="text-sm">
        {stashes.map((stash) => {
          const isOpen = open?.stash.sha === stash.sha;
          return (
            <li key={stash.sha} data-stash={stash.sha}>
              <button
                type="button"
                aria-expanded={isOpen}
                className="flex w-full min-w-0 items-center gap-1.5 rounded px-1 py-0.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800/70"
                title={`${stash.subject}\nMade ${dateTime(stash.time)} on ${shortSha(stash.base)}${stash.untracked ? ', with untracked files' : ''}`}
                onClick={() => onToggle(stash)}
              >
                <span aria-hidden="true" className="w-3 shrink-0 text-center text-[10px] text-muted">
                  {isOpen ? '▾' : '▸'}
                </span>
                <span className="shrink-0 font-mono text-xs text-muted">stash@{`{${stash.index}}`}</span>
                <span className="min-w-0 flex-1 truncate">{stashLabel(stash)}</span>
                <span className="shrink-0 text-xs text-muted tabular-nums">{shortAge(stash.time)}</span>
              </button>
              {isOpen && <StashFileLists open={open!} selected={selected} onOpen={onOpen} onHistory={onHistory} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function StashFileLists(props: {
  open: OpenStash;
  selected: { area: StashPart; path: string } | null;
  onOpen(area: StashPart, path: string): void;
  onHistory(path: string, at: string): void;
}) {
  const { open, selected, onOpen, onHistory } = props;
  const { stash, files, error } = open;
  if (!files) {
    return <p className="py-1 pl-5 text-xs text-muted">{error ? `Couldn’t read the stash: ${errorMessage(error)}` : 'Loading…'}</p>;
  }
  return (
    <div className="mb-1 pl-4">
      {STASH_PARTS.map((area) =>
        files[area].length === 0 ? null : (
          <div key={area} data-area={area} className={cx(area === 'stash-untracked' && 'mt-1')}>
            {area === 'stash-untracked' && <p className="px-1 text-[11px] font-semibold text-muted">Untracked</p>}
            <FileList
              files={files[area]}
              selected={selected?.area === area ? selected.path : undefined}
              onOpen={(path) => onOpen(area, path)}
              onHistory={(path) => onHistory(path, stash.base)}
              historyPath={(file) => stashHistoryPath(area, file)}
            />
          </div>
        ),
      )}
    </div>
  );
}

/** One working-tree file's diff in its group (shared with History's "Uncommitted changes"). */
export function ChangeDiff(props: {
  repoId: string;
  selected: Selected;
  ignoreWhitespace: boolean;
  mode: DiffMode;
  onHistory(path: string): void;
  /** What the History button opens (a staged rename's old path); null: no button. */
  historyPath: string | null;
}) {
  const { repoId, selected, ignoreWhitespace, mode, onHistory, historyPath: history } = props;
  const { area, file } = selected;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <DiffView
        file={file}
        query={changeDiffQuery(repoId, area, file.path, area === 'staged' ? file.oldPath : undefined, ignoreWhitespace)}
        cacheKey={['changes', repoId, area, file.path, ignoreWhitespace]}
        focusKey={`${area}:${file.path}`}
        ignoreWhitespace={ignoreWhitespace}
        mode={mode}
        onHistory={history === null ? undefined : () => onHistory(history)}
        emptyMessage={emptyMessage(selected)}
      />
    </div>
  );
}

/** One file of a stash: the stash commit against the commit it was made on, or the untracked files' commit. */
function StashDiff(props: {
  repoId: string;
  selected: StashSelected;
  ignoreWhitespace: boolean;
  mode: DiffMode;
  onHistory(path: string, at: string): void;
}) {
  const { repoId, selected, ignoreWhitespace, mode, onHistory } = props;
  const { area, file, stash } = selected;
  const history = stashHistoryPath(area, file);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <FileDiffView
        repoId={repoId}
        sha={area === 'stash' ? stash.sha : stash.untracked!}
        compare={1}
        file={file}
        ignoreWhitespace={ignoreWhitespace}
        mode={mode}
        onHistory={history === null ? undefined : () => onHistory(history, stash.base)}
      />
    </div>
  );
}

/** HEAD, its upstream, a merge or rebase in progress, and when the working tree was read (shared with History). */
export function Summary({ repoId, payload, readAt, failed }: { repoId: string; payload: ChangesPayload; readAt: number; failed: Error | null }) {
  const now = useNow(15_000);
  const { head, upstream, operation } = payload;
  return (
    <div className="space-y-1 border-b border-zinc-200 px-3 py-2 text-xs dark:border-zinc-800">
      <p className="flex flex-wrap items-baseline gap-x-1.5">
        <span className="font-medium">{head.branch ?? 'Detached HEAD'}</span>
        {head.sha ? <CommitLink repoId={repoId} sha={head.sha} /> : <span className="text-muted">no commits yet</span>}
      </p>
      {upstream && (
        <p className="text-muted" title="As of the last fetch">
          {upstreamText(upstream)}
        </p>
      )}
      {operation && <OperationNote repoId={repoId} operation={operation} />}
      <p className="text-muted" title="Read again when this window regains focus, and on Refresh">
        {failed ? `Couldn’t read the changes again: ${errorMessage(failed)}` : `Read ${longAge(readAt / 1000, now)}`}
      </p>
    </div>
  );
}

/** What git is in the middle of: the files listed belong to it. */
function OperationNote({ repoId, operation }: { repoId: string; operation: WorkOperation }) {
  const commit = operation.commits[0];
  const link = (sha: string) => <CommitLink repoId={repoId} sha={sha} />;
  let detail: ReactNode = null;
  switch (operation.kind) {
    case 'merge':
      detail = (
        <>
          {operation.subject ?? 'Merging'}
          {commit && <> · {link(commit)}</>}
        </>
      );
      break;
    case 'rebase':
      detail = (
        <>
          Rebasing {operation.branch ?? 'a detached HEAD'}
          {operation.onto && <> onto {link(operation.onto)}</>}
          {commit && <>, stopped at {link(commit)}</>}
        </>
      );
      break;
    case 'cherry-pick':
      detail = commit && <>Picking {link(commit)}</>;
      break;
    case 'revert':
      detail = commit && <>Reverting {link(commit)}</>;
      break;
    case 'am':
      detail = 'Applying patches from a mailbox';
      break;
    case 'bisect':
      detail = 'The working tree has a commit checked out for testing.';
      break;
  }
  return (
    <div className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
      <p className="font-medium">{operationTitle(operation)}</p>
      {detail && <p>{detail}</p>}
    </div>
  );
}

function CommitLink({ repoId, sha }: { repoId: string; sha: string }) {
  return (
    <Link
      to="/r/$repoId/history"
      params={{ repoId }}
      search={{ sel: sha }}
      className="font-mono text-sky-700 hover:underline dark:text-sky-300"
      title={`${sha}: show it in History`}
    >
      {shortSha(sha)}
    </Link>
  );
}

/** j / k: the next or previous file across the groups and the open stash, wherever the focus is (but not while typing). */
function useFileKeys(entries: readonly Entry[], index: number, open: (area: Where, path: string, replace?: boolean) => void): void {
  const latest = useRef({ entries, index, open });
  latest.current = { entries, index, open };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return;
      if (event.key !== 'j' && event.key !== 'k') return;
      const { entries, index, open } = latest.current;
      const next = entries[index + (event.key === 'j' ? 1 : -1)];
      if (!next) return;
      event.preventDefault();
      open(next.area, next.path, true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}
