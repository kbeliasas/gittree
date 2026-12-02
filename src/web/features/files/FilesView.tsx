import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { getRouteApi, Link } from '@tanstack/react-router';
import { Fragment, useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';

import type { ChangedFile, CompareWith, FileHistoryCommit, FileHistoryPayload, RepoInfo } from '../../../shared/api.ts';
import { errorMessage, ViewMessage } from '../../components/Screens.tsx';
import { dateTime, longAge, numberFormat, shortSha } from '../../lib/format.ts';
import { FINDER_KEYS } from '../../lib/platform.ts';
import { commitQuery, fileHistoryQuery, repoInfoQuery } from '../../lib/queries.ts';
import { CompareSwitch, parentChoices } from '../details/CompareTabs.tsx';
import { FileList, visiblePath } from '../details/FileList.tsx';
import { FileDiffView, ModeToggle, Notice } from '../diff/DiffPanel.tsx';
import { useDiffMode, type DiffMode } from '../diff/mode.ts';
import { openPalette } from '../palette/store.ts';
import { HistoryList } from './HistoryList.tsx';
import { historyQueryFor, isInside, webUrlFor } from './links.ts';
import { cleanFilesSearch, type FilesSearch } from './search.ts';

const route = getRouteApi('/r/$repoId/files');

const BUTTON = 'shrink-0 rounded border border-zinc-300 px-2 py-0.5 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800';
const LINK = 'rounded px-1 text-sky-700 hover:bg-sky-50 hover:underline dark:text-sky-300 dark:hover:bg-sky-950';

/**
 * PLAN §8 Files view: a file's commits across renames (or a folder's), and what the selected one
 * changed. The history goes up to `at` (HEAD unless another commit was picked).
 */
export function FilesView() {
  const { repoId } = route.useParams();
  const search = route.useSearch();
  const { data: repo } = useSuspenseQuery(repoInfoQuery(repoId));
  const at = search.at ?? repo.head.sha;
  if (at === null) return <ViewMessage title="No commits yet">This repository has no commits, so it has no files yet.</ViewMessage>;
  if (!search.path) return <PickPath />;
  return <PathHistory repoId={repoId} repo={repo} at={at} path={search.path} search={search} />;
}

function PickPath() {
  // Arriving without a file: the finder opens right away.
  useEffect(() => openPalette('files'), []);
  return (
    <ViewMessage title="Pick a file or folder">
      A file’s commits are listed across renames; a folder’s are the commits that changed something inside it.{' '}
      <button type="button" className={LINK} onClick={() => openPalette('files')}>
        Find a file or folder ({FINDER_KEYS})
      </button>
    </ViewMessage>
  );
}

/** Whether a merge can be compared with `compare`: that parent exists, or `cc` for a merge. */
function supports(commit: FileHistoryCommit, compare: CompareWith): boolean {
  return compare === 'cc' ? commit.parents.length >= 2 : compare <= Math.max(1, commit.parents.length);
}

/** Whether the history is a folder's: one that is gone shows up as "missing", with files counted. */
function isFolder(history: FileHistoryPayload): boolean {
  return history.kind === 'folder' || history.commits.some((commit) => commit.files !== undefined);
}

function PathHistory(props: { repoId: string; repo: RepoInfo; at: string; path: string; search: FilesSearch }) {
  const { repoId, repo, at, path, search } = props;
  const navigate = route.useNavigate();
  const history = useQuery(fileHistoryQuery(repoId, at, path));
  const [mode, setMode] = useDiffMode();

  const update = useCallback(
    (patch: FilesSearch, replace = false) => {
      void navigate({ search: (previous) => cleanFilesSearch({ ...previous, ...patch }), replace });
    },
    [navigate],
  );

  const data = history.data;
  const commits = useMemo(() => data?.commits ?? [], [data]);
  const found = search.sel ? commits.findIndex((commit) => commit.sha.startsWith(search.sel!)) : 0;
  const index = Math.max(0, found);
  const commit = commits[index];
  const folder = data ? isFolder(data) : false;
  const compare: CompareWith = commit && search.parent !== undefined && supports(commit, search.parent) ? search.parent : 1;

  /** Clicks add a Back entry; stepping with the keys replaces it. The comparison carries over where it can. */
  const select = useCallback(
    (i: number, replace = false) => {
      const next = commits[i];
      if (!next) return;
      update({ sel: next.sha, parent: search.parent !== undefined && supports(next, search.parent) ? search.parent : undefined }, replace);
    },
    [commits, search.parent, update],
  );
  useHistoryKeys(commits.length, index, select);

  const openPath = (next: string, sel?: string) => update({ path: next, sel, file: undefined, parent: undefined });

  let body: ReactNode;
  if (!data) {
    body = history.error ? (
      <ViewMessage title="Couldn’t load the history">{errorMessage(history.error)}</ViewMessage>
    ) : (
      <ViewMessage title="Loading history…" />
    );
  } else if (commits.length === 0) {
    body = (
      <ViewMessage title="No commits">
        No commit up to {shortSha(at)} changed {visiblePath(path)}.
      </ViewMessage>
    );
  } else {
    body = (
      <div className="flex min-h-0 flex-1">
        <section aria-label="History" className="flex w-[clamp(16rem,32%,26rem)] shrink-0 flex-col border-r border-zinc-200 dark:border-zinc-800">
          <HistoryNotes history={data} folder={folder} />
          <HistoryList commits={commits} selected={index} folder={folder} onSelect={select} />
          <p className="shrink-0 border-t border-zinc-200 px-3 py-1.5 text-[11px] text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
            <kbd>j</kbd> / <kbd>k</kbd> next / previous commit
          </p>
        </section>
        {commit && (
          <Change
            key={commit.sha}
            repoId={repoId}
            commit={commit}
            folder={folder ? path : null}
            compare={compare}
            ignoreWhitespace={search.ws === true}
            mode={mode}
            selectedFile={search.file}
            onCompare={(value) => update({ parent: value === 1 ? undefined : value })}
            onMode={setMode}
            onIgnoreWhitespace={(ignore) => update({ ws: ignore ? true : undefined }, true)}
            onOpenFile={(file) => update({ file })}
            onFileHistory={(file) => openPath(file, commit.sha)}
          />
        )}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Toolbar
        repoId={repoId}
        repo={repo}
        at={search.at}
        path={path}
        folder={folder}
        history={data}
        commit={commit}
        onPath={(next) => openPath(next)}
        onHead={() => update({ at: undefined, sel: undefined })}
      />
      {body}
    </div>
  );
}

function Toolbar(props: {
  repoId: string;
  repo: RepoInfo;
  /** The revision from the URL; HEAD when absent. */
  at: string | undefined;
  path: string;
  folder: boolean;
  history: FileHistoryPayload | undefined;
  commit: FileHistoryCommit | undefined;
  onPath(path: string): void;
  onHead(): void;
}) {
  const { repoId, repo, at, path, folder, history, commit, onPath, onHead } = props;
  const parts = path.split('/');
  // A deleted file is linked as it was just before.
  const linkSha = commit && (commit.status === 'deleted' ? commit.parents[0] : commit.sha);
  const web = repo.web;
  return (
    <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-zinc-200 px-3 py-1 text-xs dark:border-zinc-800">
      <nav aria-label="Path" className="flex min-w-0 flex-wrap items-center gap-0.5 font-mono text-[13px]">
        {parts.map((part, i) => {
          const prefix = parts.slice(0, i + 1).join('/');
          return (
            <Fragment key={prefix}>
              {i > 0 && <span className="text-zinc-400 dark:text-zinc-500">/</span>}
              {i === parts.length - 1 ? (
                <span className="font-semibold break-all" aria-current="page">
                  {visiblePath(part)}
                  {folder && '/'}
                </span>
              ) : (
                <button type="button" className={LINK} title={`Commits that changed something in ${prefix}/`} onClick={() => onPath(prefix)}>
                  {visiblePath(part)}
                </button>
              )}
            </Fragment>
          );
        })}
      </nav>
      <AtLabel repo={repo} at={at} onHead={onHead} />
      <button type="button" className={BUTTON} title="Find another file or folder" onClick={() => openPalette('files')}>
        Find file <kbd className="font-sans text-zinc-500 dark:text-zinc-400">{FINDER_KEYS}</kbd>
      </button>
      <div className="ml-auto flex items-center gap-2">
        {history && history.commits.length > 0 && (
          <Link
            to="/r/$repoId/history"
            params={{ repoId }}
            search={{ q: historyQueryFor(history), sel: commit?.sha }}
            className={BUTTON}
            title={
              folder
                ? 'Search History for the commits that changed this folder'
                : 'Search History for every name this file had (path: terms): other branches’ changes light up too'
            }
          >
            Show in History
          </Link>
        )}
        {web && linkSha && (
          <a
            className={BUTTON}
            href={webUrlFor(web, linkSha, commit!.path, folder)}
            target="_blank"
            rel="noreferrer noopener"
            title={`Open this ${folder ? 'folder' : 'file'} at ${shortSha(linkSha)} on ${web.host}`}
          >
            {web.host} ↗
          </a>
        )}
      </div>
    </div>
  );
}

function AtLabel({ repo, at, onHead }: { repo: RepoInfo; at: string | undefined; onHead(): void }) {
  if (at === undefined || at === repo.head.sha) {
    return (
      <span className="shrink-0 text-zinc-500 dark:text-zinc-400" title="The commits up to HEAD">
        at <span className="font-medium text-zinc-700 dark:text-zinc-300">{repo.head.branch ?? 'HEAD'}</span>
      </span>
    );
  }
  return (
    <span className="flex shrink-0 items-center gap-1 text-zinc-500 dark:text-zinc-400" title="The commits up to this one">
      at
      <code className="font-mono text-zinc-700 dark:text-zinc-300" title={at}>
        {shortSha(at)}
      </code>
      <button type="button" className={LINK} title="List the commits up to HEAD instead" onClick={onHead}>
        go to HEAD
      </button>
    </span>
  );
}

function HistoryNotes({ history, folder }: { history: FileHistoryPayload; folder: boolean }) {
  const notes: string[] = [];
  if (history.kind === 'missing') {
    notes.push(folder ? 'Not in this revision any more: everything in it was deleted or moved.' : 'Not in this revision any more: deleted, or renamed away.');
  }
  if (history.contentsMissing) {
    notes.push('No line counts, and renames aren’t followed: this partial clone doesn’t store the file contents locally, and gittree doesn’t download them.');
  }
  if (history.truncated) notes.push(`Only the newest ${numberFormat.format(history.commits.length)} commits are listed.`);
  if (notes.length === 0) return null;
  return (
    <div className="shrink-0 space-y-1 border-b border-zinc-200 px-3 py-2 text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400" data-history-notes>
      {notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
    </div>
  );
}

interface ChangeProps {
  repoId: string;
  commit: FileHistoryCommit;
  /** A folder's history: the folder, whose changed files are listed. */
  folder: string | null;
  compare: CompareWith;
  ignoreWhitespace: boolean;
  mode: DiffMode;
  /** A folder's history: the file whose diff is open (the first when absent or not changed). */
  selectedFile: string | undefined;
  onCompare(compare: CompareWith): void;
  onMode(mode: DiffMode): void;
  onIgnoreWhitespace(ignore: boolean): void;
  onOpenFile(path: string): void;
  onFileHistory(path: string): void;
}

/** What the selected commit changed: the file's diff, or a folder's changed files and one's diff. */
function Change(props: ChangeProps) {
  const { repoId, commit, folder, compare, ignoreWhitespace, mode, selectedFile } = props;
  const details = useQuery(commitQuery(repoId, commit.sha, compare));
  const data = details.data?.sha === commit.sha ? details.data : undefined;
  const all = data?.compare?.files;
  const files = useMemo((): ChangedFile[] | null => {
    if (!all) return null;
    if (folder === null) return all.filter((file) => file.path === commit.path);
    return all.filter((file) => isInside(file.path, folder) || (file.oldPath !== undefined && isInside(file.oldPath, folder)));
  }, [all, folder, commit.path]);
  const file = (folder !== null && files?.find((f) => f.path === selectedFile)) || files?.[0];
  const shownMode = compare === 'cc' ? 'unified' : mode;

  let message: string | null = null;
  if (!data) message = details.error ? `Couldn’t load the changes: ${errorMessage(details.error)}` : 'Loading…';
  else if (!data.compare) message = 'This commit’s parents aren’t in this shallow clone, so its changes can’t be shown.';
  else if (!file) {
    message =
      compare === 'cc'
        ? 'No conflict resolutions here: each change came from one of the parents.'
        : `Compared with this parent, the commit doesn’t change ${folder === null ? 'the file' : 'anything in the folder'}.`;
  }

  const diff = file ? (
    <FileDiffView
      key={`${commit.sha}:${compare}:${file.path}`}
      repoId={repoId}
      sha={commit.sha}
      compare={compare}
      file={file}
      ignoreWhitespace={ignoreWhitespace}
      mode={shownMode}
      onHistory={folder !== null ? props.onFileHistory : undefined}
    />
  ) : (
    <Notice>{message}</Notice>
  );

  return (
    <section aria-label="Change" className="flex min-w-0 flex-1 flex-col">
      <header className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-zinc-200 px-2 py-1 text-xs dark:border-zinc-800">
        <Link
          to="/r/$repoId/history"
          params={{ repoId }}
          search={{ sel: commit.sha, file: file?.path, parent: compare === 1 ? undefined : compare }}
          className={`${LINK} shrink-0 font-mono`}
          title="Show this commit in History"
        >
          {shortSha(commit.sha)}
        </Link>
        <span className="min-w-24 flex-1 truncate font-medium" title={commit.subject}>
          {commit.subject}
        </span>
        <span className="shrink-0 text-zinc-500 dark:text-zinc-400" title={dateTime(commit.authorTime)}>
          {commit.author.name} · {longAge(commit.authorTime)}
        </span>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
          <CompareSwitch choices={parentChoices(commit.parents)} value={compare} onChange={props.onCompare} />
          <ModeToggle mode={shownMode} onChange={props.onMode} disabled={compare === 'cc'} />
          <label className="flex items-center gap-1.5 whitespace-nowrap" title="Ignore changes in whitespace (git diff -w)">
            <input type="checkbox" checked={ignoreWhitespace} onChange={(event) => props.onIgnoreWhitespace(event.target.checked)} />
            Ignore whitespace
          </label>
        </div>
      </header>
      {folder === null ? (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">{diff}</div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <nav aria-label="Changed files" className="w-[clamp(10rem,30%,18rem)] shrink-0 overflow-y-auto border-r border-zinc-200 p-2 dark:border-zinc-800">
            {files && files.length > 0 ? (
              <FileList files={files} selected={file?.path} onOpen={props.onOpenFile} onHistory={props.onFileHistory} />
            ) : (
              <Notice>{files ? 'No files.' : message}</Notice>
            )}
          </nav>
          <div className="flex min-w-0 flex-1 flex-col">{diff}</div>
        </div>
      )}
    </section>
  );
}

/** j / k: the next (older) or previous (newer) commit of the history, wherever the focus is (but not while typing). */
function useHistoryKeys(count: number, index: number, select: (index: number, replace?: boolean) => void) {
  const latest = useRef({ count, index, select });
  latest.current = { count, index, select };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return;
      if (event.key !== 'j' && event.key !== 'k') return;
      const { count, index, select } = latest.current;
      const next = index + (event.key === 'j' ? 1 : -1);
      if (next < 0 || next >= count) return;
      event.preventDefault();
      select(next, true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}
