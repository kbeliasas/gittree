import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { SCAN_DEPTH, type DirSuggestion, type OpenResponse, type RepoListEntry, type ReposResponse } from '../../../shared/api.ts';
import { cx } from '../../lib/cx.ts';
import { longAge, plural, shortAge } from '../../lib/format.ts';
import { looksLikePath, tildify } from '../../lib/paths.ts';
import { dirsQuery, reposQuery } from '../../lib/queries.ts';
import { useNow } from '../../lib/useNow.ts';
import { addScanRoot, forgetRecent, openPath, rescan } from './repos.ts';

type Item =
  | { kind: 'repo'; key: string; entry: RepoListEntry; recent: boolean }
  | { kind: 'dir'; key: string; dir: DirSuggestion };

type Folder = Extract<OpenResponse, { kind: 'folder' }>;

type Outcome = { kind: 'folder'; folder: Folder; added: boolean } | { kind: 'error'; message: string };

interface RepoPickerProps {
  /** `menu`: inside the header's repository menu; `page`: the home page. */
  variant: 'menu' | 'page';
  /** The repository on screen. */
  currentId?: string;
  /** A folder to report on at once: the home page's `?folder=`, from `gittree` started outside a repository. */
  folder?: string;
  autoFocus?: boolean;
  /** A repository is being opened (the menu closes). */
  onOpened?(): void;
}

const LINK = 'text-sky-700 hover:underline dark:text-sky-300';

/**
 * PLAN §8 repo switcher: one field that filters the recent and scanned repositories, or, once it
 * starts with `/` or `~`, completes a path (Tab or Enter on a folder goes into it) and opens it.
 * A folder that holds repositories can become a scan root.
 */
export function RepoPicker({ variant, currentId, folder, autoFocus, onOpened }: RepoPickerProps) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const repos = useQuery(reposQuery());
  const [text, setText] = useState('');
  const [active, setActive] = useState<number | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const idPrefix = useId();
  const pathMode = looksLikePath(text);
  const dirs = useQuery({ ...dirsQuery(text), enabled: pathMode, placeholderData: keepPreviousData });
  const home = repos.data?.home ?? '';
  const now = useNow(60_000);

  const items = useMemo((): Item[] => {
    if (pathMode) return (dirs.data?.dirs ?? []).map((dir) => ({ kind: 'dir', key: `dir:${dir.path}`, dir }));
    if (!repos.data) return [];
    const needle = text.trim().toLowerCase();
    const matches = (entry: RepoListEntry) =>
      needle === '' || entry.name.toLowerCase().includes(needle) || tildify(entry.path, home).toLowerCase().includes(needle);
    return [
      ...repos.data.recent.filter(matches).map((entry): Item => ({ kind: 'repo', key: `recent:${entry.id}`, entry, recent: true })),
      ...repos.data.found.filter(matches).map((entry): Item => ({ kind: 'repo', key: `found:${entry.id}`, entry, recent: false })),
    ];
  }, [pathMode, dirs.data, repos.data, text, home]);

  const rowId = (index: number) => `${idPrefix}-row-${index}`;
  useEffect(() => {
    if (active !== null) document.getElementById(rowId(active))?.scrollIntoView({ block: 'nearest' });
  });

  const goTo = (repoId: string) => {
    onOpened?.();
    void navigate({ to: '/r/$repoId/history', params: { repoId } });
  };

  const open = async (path: string) => {
    setBusy(true);
    setOutcome(null);
    try {
      const result = await openPath(path);
      if (result.kind === 'repo') {
        setText('');
        goTo(result.repo.id);
      } else {
        setOutcome({ kind: 'folder', folder: result, added: false });
      }
    } catch (error) {
      setOutcome({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  // `gittree` started in a folder that isn't a repository: say what it holds.
  useEffect(() => {
    if (folder !== undefined) void open(folder);
  }, [folder]); // once per folder

  const typeInto = (path: string) => {
    setText(path);
    setActive(null);
    setOutcome(null);
    input.current?.focus();
  };

  const activate = (item: Item) => {
    if (item.kind === 'repo') {
      if (!item.entry.missing) goTo(item.entry.id);
    } else if (item.dir.repo) {
      void open(item.dir.path);
    } else {
      typeInto(`${item.dir.path}/`);
    }
  };

  const addRoot = async (target: Folder) => {
    setBusy(true);
    try {
      await addScanRoot(client, target.path);
      setOutcome({ kind: 'folder', folder: target, added: true });
      setText('');
    } catch (error) {
      setOutcome({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (items.length === 0) return;
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => (current === null ? (step === 1 ? 0 : items.length - 1) : (current + step + items.length) % items.length));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      // A path opens as typed unless a suggestion was picked; a filter opens its first match.
      const item = active !== null ? items[active] : pathMode ? undefined : items[0];
      if (item) activate(item);
      else if (pathMode && !busy) void open(text);
    } else if (event.key === 'Tab' && !event.shiftKey && pathMode) {
      const item = items[active ?? 0];
      if (item?.kind === 'dir') {
        event.preventDefault();
        typeInto(`${item.dir.path}/`);
      }
    } else if (event.key === 'Escape' && variant === 'page' && text !== '') {
      event.preventDefault();
      typeInto('');
    }
  };

  const recentCount = items.filter((item) => item.kind === 'repo' && item.recent).length;
  const settings = currentId ? (
    <Link to="/r/$repoId/settings" params={{ repoId: currentId }} className={LINK} onClick={onOpened}>
      Settings
    </Link>
  ) : (
    <Link to="/settings" className={LINK}>
      Settings
    </Link>
  );

  return (
    <div className={cx('flex flex-col gap-2 text-sm', variant === 'menu' && 'w-[30rem] max-w-[calc(100vw-2rem)]')}>
      <input
        ref={input}
        type="text"
        autoFocus={autoFocus}
        aria-label="Filter repositories, or type a path"
        placeholder="Filter, or type a path such as ~/code/shop"
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        className="w-full rounded border border-zinc-300 bg-transparent px-2 py-1 outline-none focus:border-sky-500 dark:border-zinc-700"
        value={text}
        onChange={(event) => typeInto(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {busy && <p className="text-xs text-zinc-500 dark:text-zinc-400">Opening…</p>}
      {outcome?.kind === 'error' && (
        <p role="alert" className="text-xs text-red-700 dark:text-red-400" data-open-error>
          {outcome.message}
        </p>
      )}
      {outcome?.kind === 'folder' && (
        <FolderReport folder={outcome.folder} added={outcome.added} home={home} busy={busy} onAdd={() => void addRoot(outcome.folder)} />
      )}

      <div className={cx(variant === 'menu' && 'max-h-80 overflow-auto')}>
        {pathMode ? (
          <Section title="Folders">
            {items.map((item, index) =>
              item.kind === 'dir' ? (
                <li key={item.key} id={rowId(index)} className={cx('rounded', index === active && 'bg-zinc-100 dark:bg-zinc-800')}>
                  <button
                    type="button"
                    className="flex w-full items-baseline gap-2 rounded px-2 py-1 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    onClick={() => activate(item)}
                  >
                    <span className="truncate font-mono text-xs">{item.dir.name}/</span>
                    {item.dir.repo && (
                      <span className="ml-auto shrink-0 rounded bg-emerald-100 px-1.5 text-[10px] font-medium tracking-wide text-emerald-900 uppercase dark:bg-emerald-950 dark:text-emerald-200">
                        repository
                      </span>
                    )}
                  </button>
                </li>
              ) : null,
            )}
            {items.length === 0 && <Empty>{dirs.isFetching ? 'Looking…' : 'No folder matches.'}</Empty>}
            <p className="px-2 pt-1 text-xs text-zinc-500 dark:text-zinc-400">Enter opens the path · Tab goes into the highlighted folder</p>
          </Section>
        ) : !repos.data ? (
          <Empty>{repos.isError ? `Couldn’t list repositories: ${repos.error.message}` : 'Looking for repositories…'}</Empty>
        ) : (
          <>
            {recentCount > 0 && (
              <Section title="Recent">
                {items.slice(0, recentCount).map((item, index) =>
                  item.kind === 'repo' ? (
                    <RepoRow
                      key={item.key}
                      id={rowId(index)}
                      entry={item.entry}
                      home={home}
                      now={now}
                      active={index === active}
                      current={item.entry.id === currentId}
                      onOpen={onOpened}
                      onRemove={() => void forgetRecent(client, item.entry.id)}
                    />
                  ) : null,
                )}
              </Section>
            )}
            {items.length > recentCount && (
              <Section title="In scan roots">
                {items.slice(recentCount).map((item, offset) =>
                  item.kind === 'repo' ? (
                    <RepoRow
                      key={item.key}
                      id={rowId(recentCount + offset)}
                      entry={item.entry}
                      home={home}
                      now={now}
                      active={recentCount + offset === active}
                      current={item.entry.id === currentId}
                      onOpen={onOpened}
                    />
                  ) : null,
                )}
              </Section>
            )}
            {items.length === 0 &&
              (text.trim() === '' ? (
                <Empty>No repositories yet. Type the path of one to open it.</Empty>
              ) : (
                <Empty>No repository matches. A path that starts with / or ~ opens any folder.</Empty>
              ))}
          </>
        )}
      </div>

      {!pathMode && repos.data && <ScanStatus data={repos.data} home={home} settings={settings} />}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="mt-1 first:mt-0">
      <h2 className="px-2 pb-0.5 text-[11px] font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">{title}</h2>
      <ul>{children}</ul>
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="px-2 py-1 text-xs text-zinc-500 dark:text-zinc-400">{children}</p>;
}

interface RepoRowProps {
  id: string;
  entry: RepoListEntry;
  home: string;
  now: number;
  active: boolean;
  current: boolean;
  onOpen?: () => void;
  /** Recent repositories can be taken off the list. */
  onRemove?: () => void;
}

function RepoRow({ id, entry, home, now, active, current, onOpen, onRemove }: RepoRowProps) {
  const body = (
    <>
      <span className="shrink-0 font-medium">{entry.name}</span>
      <span className="min-w-0 truncate text-xs text-zinc-500 dark:text-zinc-400">{tildify(entry.path, home)}</span>
      <span className="ml-auto shrink-0 pl-2 text-xs text-zinc-500 dark:text-zinc-400">
        {entry.missing ? (
          <span className="text-amber-700 dark:text-amber-400">not found</span>
        ) : current ? (
          <span className="text-sky-700 dark:text-sky-300">open</span>
        ) : entry.openedAt !== null ? (
          <span title={`Opened ${longAge(entry.openedAt, now)}`}>{shortAge(entry.openedAt, now)}</span>
        ) : null}
      </span>
    </>
  );
  const row = 'flex min-w-0 flex-1 items-baseline gap-2 rounded px-2 py-1';
  return (
    <li id={id} className={cx('group flex items-center rounded', active && 'bg-zinc-100 dark:bg-zinc-800')} data-repo-row={entry.id}>
      {entry.missing ? (
        <span className={cx(row, 'opacity-60')} title={`${entry.path} isn’t there any more`}>
          {body}
        </span>
      ) : (
        <Link
          to="/r/$repoId/history"
          params={{ repoId: entry.id }}
          title={entry.path}
          className={cx(row, 'hover:bg-zinc-100 dark:hover:bg-zinc-800')}
          onClick={onOpen}
        >
          {body}
        </Link>
      )}
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove ${entry.name} from Recent`}
          title="Remove from Recent (the repository stays where it is)"
          className="mr-1 shrink-0 rounded px-1 text-xs text-zinc-400 opacity-0 group-hover:opacity-100 hover:text-zinc-900 focus:opacity-100 dark:hover:text-zinc-100"
          onClick={onRemove}
        >
          ✕
        </button>
      )}
    </li>
  );
}

function FolderReport({ folder, added, home, busy, onAdd }: { folder: Folder; added: boolean; home: string; busy: boolean; onAdd: () => void }) {
  const where = <span className="font-medium">{tildify(folder.path, home)}</span>;
  const found = folder.found ?? 0;
  let message: ReactNode;
  if (added) {
    message = (
      <>
        Added {where} as a scan root: its {plural(found, 'repository', 'repositories')} {found === 1 ? 'is' : 'are'} listed under In scan roots.
      </>
    );
  } else if (folder.scanRoot) {
    message = <>{where} isn’t a git repository. It is a scan root: the repositories in it are listed under In scan roots.</>;
  } else if (folder.found === null) {
    message = <>{where} isn’t a git repository. Pick one below, or type the path of one.</>;
  } else if (found === 0) {
    message = (
      <>
        {where} isn’t a git repository, and there are none in it ({SCAN_DEPTH} folders down).
      </>
    );
  } else {
    message = (
      <>
        {where} isn’t a git repository, but {plural(found, 'repository is', 'repositories are')} in it.{' '}
        <button
          type="button"
          disabled={busy}
          className="rounded border border-sky-400 px-1.5 py-0.5 text-xs font-medium text-sky-900 hover:bg-sky-100 disabled:opacity-50 dark:border-sky-700 dark:text-sky-100 dark:hover:bg-sky-900"
          onClick={onAdd}
        >
          Add as a scan root
        </button>
      </>
    );
  }
  return (
    <p role="status" className="rounded border border-zinc-200 bg-zinc-50 px-2 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-900" data-folder-report>
      {message}
    </p>
  );
}

function ScanStatus({ data, home, settings }: { data: ReposResponse; home: string; settings: ReactNode }) {
  const client = useQueryClient();
  const [scanning, setScanning] = useState(false);
  const { roots } = data.scan;
  if (roots.length === 0) {
    return (
      <p className="px-2 text-xs text-zinc-500 dark:text-zinc-400" data-scan-status>
        Add scan roots in {settings} to list every repository in a folder.
      </p>
    );
  }
  const run = async () => {
    setScanning(true);
    try {
      await rescan(client);
    } finally {
      setScanning(false);
    }
  };
  return (
    <p className="flex flex-wrap items-center gap-x-2 px-2 text-xs text-zinc-500 dark:text-zinc-400" data-scan-status>
      <span>Scan roots:</span>
      {roots.map((root) => (
        <span key={root.path} className={cx(root.problem && 'text-amber-700 dark:text-amber-400')}>
          {tildify(root.path, home)} ({root.problem ?? numberLabel(root.found)})
        </span>
      ))}
      <button type="button" className={cx(LINK, 'disabled:opacity-50')} disabled={scanning} onClick={() => void run()}>
        {scanning ? 'Scanning…' : 'Rescan'}
      </button>
      <span>·</span>
      {settings}
    </p>
  );
}

function numberLabel(found: number): string {
  return plural(found, 'repository', 'repositories');
}
