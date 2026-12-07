import { useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { getRouteApi, Link } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';

import type { ChangeArea, ChangesPayload, WorkOperation } from '../../../shared/api.ts';
import { errorMessage, ViewMessage } from '../../components/Screens.tsx';
import { longAge, numberFormat, shortSha } from '../../lib/format.ts';
import { changeDiffQuery, changesKey, changesQuery, repoInfoQuery } from '../../lib/queries.ts';
import { useNow } from '../../lib/useNow.ts';
import { FileList } from '../details/FileList.tsx';
import { DiffView, ModeToggle } from '../diff/DiffPanel.tsx';
import { useDiffMode, type DiffMode } from '../diff/mode.ts';
import { cleanChangesSearch, type ChangesSearch } from './search.ts';
import {
  AREA_NAMES,
  AREAS,
  CONFLICT_LABELS,
  emptyMessage,
  historyPath,
  listed,
  operationTitle,
  pick,
  upstreamText,
  type Selected,
} from './selection.ts';

const route = getRouteApi('/r/$repoId/changes');

/** Focus and visibility events often come in pairs; one read answers both. */
const MIN_READ_INTERVAL_MS = 1_000;

/** PLAN §8 Changes: what is uncommitted in the working tree, grouped as git status groups it, with each file's diff. */
export function ChangesView() {
  const { repoId } = route.useParams();
  const { data: repo } = useSuspenseQuery(repoInfoQuery(repoId));
  if (repo.bare) {
    return <ViewMessage title="No working tree">This is a bare repository: it has no working tree, so nothing in it is uncommitted.</ViewMessage>;
  }
  return <ChangesLoader repoId={repoId} />;
}

function ChangesLoader({ repoId }: { repoId: string }) {
  const changes = useQuery(changesQuery(repoId));
  useReadOnFocus(repoId);
  if (!changes.data) {
    return changes.error ? (
      <ViewMessage title="Couldn’t read the changes">{errorMessage(changes.error)}</ViewMessage>
    ) : (
      <ViewMessage title="Reading the working tree…" />
    );
  }
  return <ChangesPage repoId={repoId} payload={changes.data} readAt={changes.dataUpdatedAt} failed={changes.error} />;
}

/**
 * Reads the working tree again whenever the window regains focus or the tab comes back into view,
 * so edits made in an editor or a terminal show up. No polling, no file watching.
 */
function useReadOnFocus(repoId: string): void {
  const client = useQueryClient();
  useEffect(() => {
    let last = Date.now(); // opening the view has just read it
    const read = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < MIN_READ_INTERVAL_MS) return;
      last = Date.now();
      void client.invalidateQueries({ queryKey: changesKey(repoId) });
    };
    window.addEventListener('focus', read);
    document.addEventListener('visibilitychange', read);
    return () => {
      window.removeEventListener('focus', read);
      document.removeEventListener('visibilitychange', read);
    };
  }, [client, repoId]);
}

interface ChangesPageProps {
  repoId: string;
  payload: ChangesPayload;
  /** When the payload was read, in milliseconds. */
  readAt: number;
  /** Why the last read failed; the payload is an older one then. */
  failed: Error | null;
}

function ChangesPage({ repoId, payload, readAt, failed }: ChangesPageProps) {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const [mode, setMode] = useDiffMode();
  const files = useMemo(() => listed(payload), [payload]);
  const selected = useMemo(() => pick(payload, search.area, search.file), [payload, search.area, search.file]);
  const ignoreWhitespace = search.ws === true;
  const listRef = useRef<HTMLElement>(null);

  const update = useCallback(
    (patch: ChangesSearch, replace = false) => void navigate({ search: (previous) => cleanChangesSearch({ ...previous, ...patch }), replace }),
    [navigate],
  );
  const open = useCallback((area: ChangeArea, path: string, replace = false) => update({ area, file: path }, replace), [update]);
  const openHistory = useCallback(
    (path: string) => void navigate({ to: '/r/$repoId/files', params: { repoId }, search: { path } }),
    [navigate, repoId],
  );

  // The URL names no file, or one that is no longer changed: it names the one shown instead.
  useEffect(() => {
    if (selected) {
      if (selected.area !== search.area || selected.file.path !== search.file) open(selected.area, selected.file.path, true);
    } else if (search.area !== undefined || search.file !== undefined) {
      update({ area: undefined, file: undefined }, true);
    }
  }, [selected, search.area, search.file, open, update]);

  const index = selected ? files.findIndex((entry) => entry.area === selected.area && entry.file.path === selected.file.path) : -1;
  useFileKeys(files, index, open);
  // Keeps the open file in sight as j and k move through the list.
  useEffect(() => {
    if (!selected) return;
    listRef.current?.querySelector(`[data-area="${selected.area}"] [data-path="${CSS.escape(selected.file.path)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const conflict = selected?.area === 'conflicts';
  const history = selected ? historyPath(payload, selected.area, selected.file) : null;

  return (
    <div className="flex min-h-0 flex-1" aria-label="Changes">
      <nav ref={listRef} aria-label="Changed files" className="w-[clamp(14rem,30%,24rem)] shrink-0 overflow-y-auto border-r border-zinc-200 dark:border-zinc-800">
        <Summary repoId={repoId} payload={payload} readAt={readAt} failed={failed} />
        <div className="p-2">
          {files.length === 0 && <p className="px-1 text-sm text-muted">Nothing to commit.</p>}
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
                  selected={selected?.area === area ? selected.file.path : undefined}
                  onOpen={(path) => open(area, path)}
                  onHistory={openHistory}
                  historyPath={(file) => historyPath(payload, area, file)}
                  note={(file) => (file.conflict ? CONFLICT_LABELS[file.conflict] : file.repository ? 'repository' : undefined)}
                />
                {area === 'untracked' && count > group.length && (
                  <p className="mt-1 px-1 text-xs text-muted">The first {numberFormat.format(group.length)} are listed.</p>
                )}
              </section>
            );
          })}
          {files.length > 1 && (
            <p className="mt-4 px-1 text-[11px] text-muted">
              <kbd>j</kbd> / <kbd>k</kbd> next / previous file
            </p>
          )}
        </div>
      </nav>

      <section aria-label="Diff" className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-zinc-200 px-3 py-1 text-xs dark:border-zinc-800">
          <span className="min-w-24 flex-1 truncate">
            {selected && (
              <>
                <span className="font-medium">{AREA_NAMES[selected.area].name}</span>
                <span className="text-muted"> · {AREA_NAMES[selected.area].compares}</span>
              </>
            )}
          </span>
          <ModeToggle mode={conflict ? 'unified' : mode} onChange={setMode} disabled={conflict} disabledTitle="A conflict shows as one combined diff" />
          <label className="flex items-center gap-1.5 whitespace-nowrap" title="Ignore changes in whitespace (git diff -w)">
            <input type="checkbox" checked={ignoreWhitespace} onChange={(event) => update({ ws: event.target.checked || undefined })} />
            Ignore whitespace
          </label>
        </header>
        {selected ? (
          <SelectedDiff
            key={`${selected.area}:${selected.file.path}`}
            repoId={repoId}
            selected={selected}
            ignoreWhitespace={ignoreWhitespace}
            mode={conflict ? 'unified' : mode}
            onHistory={history === null ? undefined : () => openHistory(history)}
          />
        ) : (
          <ViewMessage title="No uncommitted changes">
            {payload.head.sha
              ? 'The working tree and the index match HEAD. New files would be listed too; ignored ones never are.'
              : 'No commits yet, nothing staged and no new files.'}
          </ViewMessage>
        )}
      </section>
    </div>
  );
}

function SelectedDiff(props: {
  repoId: string;
  selected: Selected;
  ignoreWhitespace: boolean;
  mode: DiffMode;
  onHistory: (() => void) | undefined;
}) {
  const { repoId, selected, ignoreWhitespace, mode, onHistory } = props;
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
        onHistory={onHistory}
        emptyMessage={emptyMessage(selected)}
      />
    </div>
  );
}

/** HEAD, its upstream, a merge or rebase in progress, and when the working tree was read. */
function Summary({ repoId, payload, readAt, failed }: { repoId: string; payload: ChangesPayload; readAt: number; failed: Error | null }) {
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

/** j / k: the next or previous file across the groups, wherever the focus is (but not while typing). */
function useFileKeys(files: readonly Selected[], index: number, open: (area: ChangeArea, path: string, replace?: boolean) => void): void {
  const latest = useRef({ files, index, open });
  latest.current = { files, index, open };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return;
      if (event.key !== 'j' && event.key !== 'k') return;
      const { files, index, open } = latest.current;
      const next = files[index + (event.key === 'j' ? 1 : -1)];
      if (!next) return;
      event.preventDefault();
      open(next.area, next.file.path, true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}
