import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { getRouteApi, Link } from '@tanstack/react-router';
import { Fragment, useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';

import type {
  BlameChunk,
  ChangedFile,
  CompareWith,
  FileDiff,
  FileHistoryCommit,
  FileHistoryPayload,
  LineHistoryCommit,
  LineHistoryPayload,
  RepoInfo,
} from '../../../shared/api.ts';
import { errorMessage, ViewMessage } from '../../components/Screens.tsx';
import { cx } from '../../lib/cx.ts';
import { dateTime, longAge, numberFormat, shortSha } from '../../lib/format.ts';
import { FINDER_KEYS } from '../../lib/platform.ts';
import { commitQuery, fileHistoryQuery, lineHistoryQuery, repoInfoQuery } from '../../lib/queries.ts';
import { CompareSwitch, parentChoices } from '../details/CompareTabs.tsx';
import { FileList, visiblePath } from '../details/FileList.tsx';
import { DiffLines } from '../diff/DiffLines.tsx';
import { FileDiffView, ModeToggle, Notice } from '../diff/DiffPanel.tsx';
import { useDiffMode, type DiffMode } from '../diff/mode.ts';
import { openPalette } from '../palette/store.ts';
import { BlameView, type BlameOptions } from './BlameView.tsx';
import { FileTree, ShowTreeButton, useFileTreeShown } from './FileTree.tsx';
import { HistoryList } from './HistoryList.tsx';
import { formatLines, linesLabel, parseLines, type LineSpan } from './lines.ts';
import { historyQueryFor, isInside, webUrlFor } from './links.ts';
import { cleanFilesSearch, type FilesSearch } from './search.ts';

const route = getRouteApi('/r/$repoId/files');

const BUTTON = 'shrink-0 rounded border border-zinc-300 px-2 py-0.5 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800';
const LINK = 'rounded px-1 text-sky-700 hover:bg-sky-50 hover:underline dark:text-sky-300 dark:hover:bg-sky-950';

type View = 'diff' | 'blame';

/**
 * PLAN §8 Files view: the revision's file tree, a file's commits across renames (or a folder's),
 * and what the selected one changed or blame at it. The history goes up to `at` (HEAD unless
 * another commit was picked); a line history lists the commits that changed some of the file's
 * lines instead.
 */
export function FilesView() {
  const { repoId } = route.useParams();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const { data: repo } = useSuspenseQuery(repoInfoQuery(repoId));
  const [treeShown, showTree] = useFileTreeShown();
  const at = search.at ?? repo.head.sha;
  if (at === null) return <ViewMessage title="No commits yet">This repository has no commits, so it has no files yet.</ViewMessage>;

  /** A file's or folder's history from the tree, up to the revision it lists; the open one stays as it is. */
  const openPath = (path: string) => {
    if (path === search.path) return;
    void navigate({
      search: (previous) =>
        cleanFilesSearch({ ...previous, path, sel: undefined, file: undefined, parent: undefined, lines: undefined, L: undefined, view: undefined }),
    });
  };
  const onShowTree = treeShown ? undefined : () => showTree(true);
  return (
    <div className="flex min-h-0 flex-1">
      {treeShown && <FileTree repoId={repoId} at={at} path={search.path} onOpen={openPath} onHide={() => showTree(false)} />}
      <div className="flex min-w-0 flex-1 flex-col">
        {search.path ? (
          <PathHistory repoId={repoId} repo={repo} at={at} path={search.path} search={search} onShowTree={onShowTree} />
        ) : (
          <PickPath onShowTree={onShowTree} />
        )}
      </div>
    </div>
  );
}

/** Arriving without a file: the tree is there to browse (it no longer opens the finder). */
function PickPath({ onShowTree }: { onShowTree: (() => void) | undefined }) {
  return (
    <ViewMessage title="Pick a file or folder">
      {!onShowTree && 'Browse the folders on the left. '}
      A file’s commits are listed across renames; a folder’s are the commits that changed something inside it.{' '}
      {onShowTree && (
        <>
          <button type="button" className={LINK} onClick={onShowTree}>
            Show the file tree
          </button>{' '}
        </>
      )}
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

/** A line history's commit as a row of the list. */
function asListed(commit: LineHistoryCommit): FileHistoryCommit {
  return {
    sha: commit.sha,
    parents: commit.parents,
    author: commit.author,
    authorTime: commit.authorTime,
    subject: commit.subject,
    path: commit.path,
    ...(commit.status ? { status: commit.status } : {}),
    ...(commit.oldPath !== undefined ? { oldPath: commit.oldPath } : {}),
    additions: commit.additions,
    deletions: commit.deletions,
  };
}

function PathHistory(props: {
  repoId: string;
  repo: RepoInfo;
  at: string;
  path: string;
  search: FilesSearch;
  /** The file tree is hidden: the toolbar offers it back. */
  onShowTree: (() => void) | undefined;
}) {
  const { repoId, repo, at, path, search } = props;
  const navigate = route.useNavigate();
  const history = useQuery(fileHistoryQuery(repoId, at, path));
  const traced = parseLines(search.L);
  const lineHistory = useQuery({ ...lineHistoryQuery(repoId, at, path, traced?.start ?? 1, traced?.end ?? 1), enabled: traced !== null });
  const [mode, setMode] = useDiffMode();

  const update = useCallback(
    (patch: FilesSearch, replace = false) => {
      void navigate({ search: (previous) => cleanFilesSearch({ ...previous, ...patch }), replace });
    },
    [navigate],
  );

  const data = history.data;
  const lines: LineHistoryPayload | undefined = traced ? lineHistory.data : undefined;
  const fileCommits = useMemo(() => data?.commits ?? [], [data]);
  const lineCommits = useMemo(() => lines?.commits.map(asListed) ?? [], [lines]);
  const commits = traced ? lineCommits : fileCommits;
  const found = search.sel ? commits.findIndex((commit) => commit.sha.startsWith(search.sel!)) : 0;
  const index = Math.max(0, found);
  const commit = commits[index];
  const lineCommit = traced ? lines?.commits[index] : undefined;
  const folder = data ? isFolder(data) : false;
  const compare: CompareWith = commit && search.parent !== undefined && supports(commit, search.parent) ? search.parent : 1;
  const picked = parseLines(search.lines);
  const canBlame = !folder && data?.kind !== 'submodule';
  // Blame for a file (the user's pick), the change for a line history; a deletion has only its change.
  const defaultView: View = !canBlame || traced || commit?.status === 'deleted' ? 'diff' : 'blame';
  const view: View = canBlame ? (search.view ?? defaultView) : 'diff';
  const viewPatch = (next: View): Pick<FilesSearch, 'view'> => ({ view: next === defaultView ? undefined : next });
  const options: BlameOptions = { ws: search.ws === true, moves: search.moves === true, skip: search.skip !== '0' };

  /** Clicks add a Back entry; stepping with the keys replaces it. The comparison carries over where it can; picked lines don't. */
  const select = useCallback(
    (i: number, replace = false) => {
      const next = commits[i];
      if (!next) return;
      update({ sel: next.sha, parent: search.parent !== undefined && supports(next, search.parent) ? search.parent : undefined, lines: undefined }, replace);
    },
    [commits, search.parent, update],
  );
  useHistoryKeys(commits.length, index, select);

  const openPath = (next: string, sel?: string) =>
    update({ path: next, sel, file: undefined, parent: undefined, lines: undefined, L: undefined, view: undefined });

  /** Clicking a commit in blame (the user's pick): its change to those lines, here when the list has it, else in History. */
  const showChange = (chunk: BlameChunk) => {
    const lines = formatLines({ start: chunk.sourceLine, end: chunk.sourceLine + chunk.count - 1 });
    const here = commits.find((c) => c.sha === chunk.sha);
    if (here?.path === chunk.path) {
      // A line history shows changes anyway; a file's history needs to be told.
      update({ sel: chunk.sha, lines, parent: undefined, file: undefined, view: traced ? undefined : 'diff' });
      return;
    }
    const inFile = traced ? fileCommits.find((c) => c.sha === chunk.sha) : undefined;
    if (inFile?.path === chunk.path) {
      // Not among the traced lines' commits: the file's own history has it.
      update({ L: undefined, sel: chunk.sha, lines, parent: undefined, file: undefined, view: 'diff' });
      return;
    }
    // Lines copied from another file, or a commit `--follow` didn't list.
    void navigate({ to: '/r/$repoId/history', params: { repoId }, search: { sel: chunk.sha, file: chunk.path } });
  };

  /** ↶: blame at the parent the lines came from, under the file's name there, the lines' place marked. */
  const blameBefore = (chunk: BlameChunk) => {
    if (!chunk.previous) return;
    update({
      at: chunk.previous.sha,
      path: chunk.previous.path,
      sel: undefined,
      lines: String(chunk.sourceLine),
      L: undefined,
      view: undefined,
      file: undefined,
      parent: undefined,
    });
  };

  /** A line history of lines picked in the selected commit's version: the history goes up to that commit. */
  const trace = (span: LineSpan) => {
    if (!commit) return;
    update({ L: formatLines(span), at: commit.sha, sel: undefined, lines: undefined, view: undefined, file: undefined, parent: undefined });
  };

  let body: ReactNode;
  const listError = traced ? lineHistory.error : history.error;
  const listReady = traced ? lines !== undefined : data !== undefined;
  if (!listReady) {
    body = listError ? (
      <ViewMessage title={traced ? 'Couldn’t trace the lines' : 'Couldn’t load the history'}>{errorMessage(listError)}</ViewMessage>
    ) : (
      <ViewMessage title={traced ? 'Tracing the lines…' : 'Loading history…'} />
    );
  } else if (commits.length === 0) {
    body = (
      <ViewMessage title="No commits">
        No commit up to {shortSha(at)} changed {traced ? `${linesLabel(traced)} of ` : ''}
        {visiblePath(path)}.
      </ViewMessage>
    );
  } else {
    body = (
      <div className="flex min-h-0 flex-1">
        <section aria-label="History" className="flex w-[clamp(16rem,32%,26rem)] shrink-0 flex-col border-r border-zinc-200 dark:border-zinc-800">
          {traced && lines && (
            <TracedLines lines={traced} path={path} at={at} truncated={lines.truncated === true} onClear={() => update({ L: undefined, view: undefined })} />
          )}
          {!traced && data && <HistoryNotes history={data} folder={folder} />}
          <HistoryList commits={commits} selected={index} folder={folder} onSelect={select} />
          <p className="shrink-0 border-t border-zinc-200 px-3 py-1.5 text-[11px] text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
            <kbd>j</kbd> / <kbd>k</kbd> next / previous commit
          </p>
        </section>
        {commit && (
          <Change
            key={commit.sha}
            repoId={repoId}
            repo={repo}
            commit={commit}
            lineCommit={lineCommit}
            folder={folder ? path : null}
            compare={compare}
            ignoreWhitespace={options.ws}
            mode={mode}
            view={view}
            canBlame={canBlame}
            selectedFile={search.file}
            picked={picked}
            options={options}
            onCompare={(value) => update({ parent: value === 1 ? undefined : value })}
            onMode={setMode}
            onView={(next) => update(viewPatch(next))}
            onIgnoreWhitespace={(ignore) => update({ ws: ignore ? true : undefined }, true)}
            onOptions={(patch) =>
              update({ ...('moves' in patch ? { moves: patch.moves ? true : undefined } : {}), ...('skip' in patch ? { skip: patch.skip ? undefined : '0' } : {}) }, true)
            }
            onOpenFile={(file) => update({ file })}
            onFileHistory={(file) => openPath(file, commit.sha)}
            onPick={(span) => update({ lines: span ? formatLines(span) : undefined }, true)}
            onChunk={showChange}
            onBefore={blameBefore}
            onTrace={trace}
            onBlameParent={() => update({ at: commit.parents[0], sel: undefined, lines: undefined, view: undefined })}
          />
        )}
      </div>
    );
  }

  // The hosting link points at the picked lines, or at the traced ones as they are in this commit.
  const anchored = commit?.status === 'deleted' ? null : (picked ?? lineCommit?.range ?? null);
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
        lines={anchored}
        onPath={(next) => openPath(next)}
        onHead={() => update({ at: undefined, sel: undefined, lines: undefined, L: undefined, view: undefined })}
        onShowTree={props.onShowTree}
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
  /** Lines the hosting link points at. */
  lines: LineSpan | null;
  onPath(path: string): void;
  onHead(): void;
  onShowTree: (() => void) | undefined;
}) {
  const { repoId, repo, at, path, folder, history, commit, lines, onPath, onHead, onShowTree } = props;
  const parts = path.split('/');
  // A deleted file is linked as it was just before.
  const linkSha = commit && (commit.status === 'deleted' ? commit.parents[0] : commit.sha);
  const web = repo.web;
  return (
    <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-zinc-200 px-3 py-1 text-xs dark:border-zinc-800">
      {onShowTree && <ShowTreeButton onClick={onShowTree} />}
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
            href={webUrlFor(web, linkSha, commit!.path, folder, lines)}
            target="_blank"
            rel="noreferrer noopener"
            title={`Open this ${folder ? 'folder' : 'file'}${lines ? `, ${linesLabel(lines)},` : ''} at ${shortSha(linkSha)} on ${web.host}`}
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

/** Line history (extra taken in M6): which lines the list is about, and the way back to the whole file. */
function TracedLines(props: { lines: LineSpan; path: string; at: string; truncated: boolean; onClear(): void }) {
  const { lines, at, truncated } = props;
  return (
    <div className="shrink-0 space-y-1 border-b border-zinc-200 px-3 py-2 text-xs dark:border-zinc-800" data-traced-lines>
      <div className="flex items-center gap-2">
        <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 font-medium whitespace-nowrap text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          {linesLabel(lines)}
          <button type="button" className="ml-1 rounded px-0.5 hover:bg-amber-200 dark:hover:bg-amber-900" aria-label="Back to the whole file’s history" title="Back to the whole file’s history" onClick={props.onClear}>
            ×
          </button>
        </span>
        <span className="min-w-0 truncate text-zinc-500 dark:text-zinc-400">
          as of <code className="font-mono">{shortSha(at)}</code>, followed back through renames
        </span>
      </div>
      {truncated && <p className="text-zinc-500 dark:text-zinc-400">Only the newest commits that changed them are listed.</p>}
    </div>
  );
}

interface ChangeProps {
  repoId: string;
  repo: RepoInfo;
  commit: FileHistoryCommit;
  /** In a line history: the commit's change to the traced lines. */
  lineCommit: LineHistoryCommit | undefined;
  /** A folder's history: the folder, whose changed files are listed. */
  folder: string | null;
  compare: CompareWith;
  ignoreWhitespace: boolean;
  mode: DiffMode;
  view: View;
  /** Files (not folders or submodules) have a Blame side. */
  canBlame: boolean;
  /** A folder's history: the file whose diff is open (the first when absent or not changed). */
  selectedFile: string | undefined;
  /** Lines picked in this commit's version. */
  picked: LineSpan | null;
  options: BlameOptions;
  onCompare(compare: CompareWith): void;
  onMode(mode: DiffMode): void;
  onView(view: View): void;
  onIgnoreWhitespace(ignore: boolean): void;
  onOptions(patch: Partial<BlameOptions>): void;
  onOpenFile(path: string): void;
  onFileHistory(path: string): void;
  onPick(lines: LineSpan | null): void;
  onChunk(chunk: BlameChunk): void;
  onBefore(chunk: BlameChunk): void;
  onTrace(lines: LineSpan): void;
  /** A deletion has nothing to blame: blame the version before. */
  onBlameParent(): void;
}

/** What the selected commit changed (the file's diff, a folder's changed files, a line history's lines), or blame at it. */
function Change(props: ChangeProps) {
  const { repoId, repo, commit, lineCommit, folder, compare, ignoreWhitespace, mode, view, selectedFile, picked } = props;
  const blame = view === 'blame';
  // git log -L's own patch: the traced lines only. Merges have none; their change to the file shows instead.
  const lineDiff = !blame && lineCommit && lineCommit.hunks.length > 0 ? lineCommit : null;
  const details = useQuery({ ...commitQuery(repoId, commit.sha, compare), enabled: !blame && !lineDiff });
  const data = details.data?.sha === commit.sha ? details.data : undefined;
  const all = data?.compare?.files;
  const files = useMemo((): ChangedFile[] | null => {
    if (!all) return null;
    if (folder === null) return all.filter((file) => file.path === commit.path);
    return all.filter((file) => isInside(file.path, folder) || (file.oldPath !== undefined && isInside(file.oldPath, folder)));
  }, [all, folder, commit.path]);
  const file = (folder !== null && files?.find((f) => f.path === selectedFile)) || files?.[0];
  const shownMode = compare === 'cc' ? 'unified' : mode;
  const web = repo.web;

  let message: string | null = null;
  if (!data) message = details.error ? `Couldn’t load the changes: ${errorMessage(details.error)}` : 'Loading…';
  else if (!data.compare) message = 'This commit’s parents aren’t in this shallow clone, so its changes can’t be shown.';
  else if (!file) {
    message =
      compare === 'cc'
        ? 'No conflict resolutions here: each change came from one of the parents.'
        : `Compared with this parent, the commit doesn’t change ${folder === null ? 'the file' : 'anything in the folder'}.`;
  }

  let content: ReactNode;
  if (blame) {
    content =
      commit.status === 'deleted' ? (
        <Notice>
          This commit deleted {visiblePath(commit.path)}: there are no lines to blame.
          <button
            type="button"
            className="mt-2 block rounded border border-zinc-300 px-2 py-1 text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
            onClick={props.onBlameParent}
          >
            Blame the version before
          </button>
        </Notice>
      ) : (
        <BlameView
          repoId={repoId}
          sha={commit.sha}
          path={commit.path}
          time={commit.authorTime}
          options={props.options}
          onOptions={props.onOptions}
          picked={picked}
          traced={lineCommit?.range ?? null}
          onPick={props.onPick}
          onChunk={props.onChunk}
          onBefore={props.onBefore}
          onTrace={props.onTrace}
          permalink={web && picked ? { url: webUrlFor(web, commit.sha, commit.path, false, picked), host: web.host } : null}
          onDiff={() => props.onView('diff')}
        />
      );
  } else if (lineDiff) {
    content = <LineDiff repoId={repoId} commit={lineDiff} mode={mode} />;
  } else {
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
        focus={folder === null ? picked : null}
      />
    ) : (
      <Notice>{message}</Notice>
    );
    content =
      folder === null ? (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {lineCommit && (
            <p className="shrink-0 border-b border-zinc-200 px-3 py-1.5 text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
              git shows no change to the traced lines for a merge: it brought changes to them from more than one parent. Here is its change to the whole file.
            </p>
          )}
          {diff}
        </div>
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
      );
  }

  return (
    <section aria-label="Change" className="flex min-w-0 flex-1 flex-col">
      <header className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-zinc-200 px-2 py-1 text-xs dark:border-zinc-800">
        <Link
          to="/r/$repoId/history"
          params={{ repoId }}
          search={{ sel: commit.sha, file: (folder === null ? commit.path : file?.path) ?? undefined, parent: compare === 1 ? undefined : compare }}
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
          {props.canBlame && <ViewToggle view={view} onChange={props.onView} />}
          {!blame && !lineDiff && <CompareSwitch choices={parentChoices(commit.parents)} value={compare} onChange={props.onCompare} />}
          {!blame && <ModeToggle mode={lineDiff ? mode : shownMode} onChange={props.onMode} disabled={!lineDiff && compare === 'cc'} />}
          {!lineDiff && (
            <label className="flex items-center gap-1.5 whitespace-nowrap" title={`Ignore changes in whitespace (git ${blame ? 'blame' : 'diff'} -w)`}>
              <input type="checkbox" checked={ignoreWhitespace} onChange={(event) => props.onIgnoreWhitespace(event.target.checked)} />
              Ignore whitespace
            </label>
          )}
        </div>
      </header>
      {content}
    </section>
  );
}

/** Diff (the commit's change) or Blame (who last changed each line as of the commit). */
function ViewToggle({ view, onChange }: { view: View; onChange(view: View): void }) {
  return (
    <div role="group" aria-label="Show" className="flex overflow-hidden rounded border border-zinc-300 dark:border-zinc-700">
      {(['diff', 'blame'] as const).map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={view === value}
          className={cx('px-2 py-0.5', view === value ? 'bg-zinc-800 text-white dark:bg-zinc-200 dark:text-zinc-900' : 'hover:bg-zinc-100 dark:hover:bg-zinc-800')}
          title={value === 'diff' ? 'What this commit changed' : 'Who last changed each line, as of this commit'}
          onClick={() => onChange(value)}
        >
          {value === 'diff' ? 'Diff' : 'Blame'}
        </button>
      ))}
    </div>
  );
}

/** A line history commit's change to the traced lines, as git log -L shows it (they are all there, unchanged ones folded). */
function LineDiff({ repoId, commit, mode }: { repoId: string; commit: LineHistoryCommit; mode: DiffMode }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const diff = useMemo(
    (): FileDiff => ({
      path: commit.path,
      ...(commit.oldPath !== undefined ? { oldPath: commit.oldPath } : {}),
      status: commit.status ?? 'modified',
      // One hunk holds all the traced lines; when they came apart over time, git's headers say where each part is.
      fullContext: commit.hunks.length === 1,
      columns: 1,
      hunks: commit.hunks,
    }),
    [commit],
  );
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-line-diff>
      <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-2 gap-y-0.5 border-b border-zinc-200 px-3 py-1 text-xs dark:border-zinc-800">
        <h3 className="min-w-0 truncate font-mono font-semibold" title={commit.path}>
          {commit.oldPath !== undefined && commit.oldPath !== commit.path && (
            <span className="font-normal text-zinc-500 dark:text-zinc-400">{visiblePath(commit.oldPath)} → </span>
          )}
          {visiblePath(commit.path)}
        </h3>
        {commit.range && (
          <span className="text-zinc-500 dark:text-zinc-400">
            {linesLabel(commit.range)} in this version{commit.status === 'added' ? ', where they were added' : ''}
          </span>
        )}
      </div>
      <DiffLines diff={diff} mode={mode} cacheKey={['line-history', repoId, commit.sha, commit.path, JSON.stringify(commit.range)]} scrollRef={scrollRef} />
    </div>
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
