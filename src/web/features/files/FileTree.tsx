import { useQuery } from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { create } from 'zustand';

import { errorMessage } from '../../components/Screens.tsx';
import { cx } from '../../lib/cx.ts';
import { numberFormat, plural } from '../../lib/format.ts';
import { treeQuery } from '../../lib/queries.ts';
import { visiblePath } from '../details/FileList.tsx';
import { buildTree, filterTree, foldersAbove, parentRow, rowsOf, type TreeNode, type TreeRow } from './tree.ts';

const ROW_HEIGHT = 24;
const INDENT = 12;
const ICON_BUTTON =
  'shrink-0 rounded p-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100';

const SHOWN_KEY = 'gittree.fileTree';

/** Whether the Files view shows the tree; it does until hidden, which the browser remembers. */
const useShown = create<{ shown: boolean }>()(() => ({ shown: readShown() }));

function readShown(): boolean {
  try {
    return localStorage.getItem(SHOWN_KEY) !== 'hidden';
  } catch {
    return true;
  }
}

function showFileTree(shown: boolean): void {
  useShown.setState({ shown });
  try {
    if (shown) localStorage.removeItem(SHOWN_KEY);
    else localStorage.setItem(SHOWN_KEY, 'hidden');
  } catch {
    // storage unavailable (private window, blocked): the choice lasts until reload
  }
}

export function useFileTreeShown(): [boolean, (shown: boolean) => void] {
  return [useShown((state) => state.shown), showFileTree];
}

const NONE: ReadonlySet<string> = new Set();
const NO_TOGGLES: ReadonlyMap<string, boolean> = new Map();

/** Open folders per repository, for as long as the page is open: leaving the view and coming back finds them as they were. */
const useOpenFolders = create<{ byRepo: Readonly<Record<string, ReadonlySet<string>>> }>()(() => ({ byRepo: {} }));

function changeOpenFolders(repoId: string, change: (open: Set<string>) => void): void {
  useOpenFolders.setState((state) => {
    const open = new Set(state.byRepo[repoId] ?? NONE);
    change(open);
    return { byRepo: { ...state.byRepo, [repoId]: open } };
  });
}

const itemId = (index: number) => `file-tree-item-${index}`;

interface FileTreeProps {
  repoId: string;
  /** The revision whose files are listed: the view's (HEAD unless another was picked). */
  at: string;
  /** The open file or folder: marked, with its folders opened. */
  path: string | undefined;
  /** Shows a file's or folder's history. */
  onOpen(path: string): void;
  onHide(): void;
}

/**
 * The Files view's tree (the user's pick after M6): the revision's folders and files beside the
 * history. A click opens or closes a folder (the user's pick) and shows a file's history; a
 * folder's History button, or Enter, shows the commits that changed something inside it. The
 * filter (extra taken) narrows it to matching names.
 */
export function FileTree({ repoId, at, path, onOpen, onHide }: FileTreeProps) {
  const tree = useQuery(treeQuery(repoId, at));
  const root = useMemo(() => (tree.data ? buildTree(tree.data.paths) : null), [tree.data]);
  const [text, setText] = useState('');
  const query = useDeferredValue(text.trim());
  const filter = useMemo(() => (root && query !== '' ? filterTree(root, query) : null), [root, query]);
  const openFolders = useOpenFolders((state) => state.byRepo[repoId] ?? NONE);
  // While filtering, the folders with matches are open; clicks change that until the text changes.
  const [toggled, setToggled] = useState<{ query: string; open: ReadonlyMap<string, boolean> }>({ query: '', open: NO_TOGGLES });
  const toggles = toggled.query === query ? toggled.open : NO_TOGGLES;

  const rows = useMemo((): TreeRow[] => {
    if (!root) return [];
    if (!filter) return rowsOf(root, (folder) => openFolders.has(folder.path));
    return rowsOf(root, (folder) => toggles.get(folder.path) ?? filter.opened.has(folder), filter);
  }, [root, filter, toggles, openFolders]);
  const indexOf = useMemo(() => new Map(rows.map((row, index) => [row.node.path, index])), [rows]);
  const selected = path === undefined ? -1 : (indexOf.get(path) ?? -1);
  // The keyboard's row: the last one moved to or clicked, else the open file's.
  const [activePath, setActivePath] = useState<string | null>(null);
  const moved = activePath === null ? -1 : (indexOf.get(activePath) ?? -1);
  const active = moved >= 0 ? moved : selected >= 0 ? selected : rows.length > 0 ? 0 : -1;

  const treeRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => treeRef.current,
    estimateSize: () => ROW_HEIGHT,
    getItemKey: (index) => rows[index]?.node.path ?? index,
    overscan: 20,
  });

  // However a file or folder was opened (here, the finder, a link, Back), its folders open.
  useEffect(() => {
    if (path === undefined) return;
    const above = foldersAbove(path);
    const open = useOpenFolders.getState().byRepo[repoId] ?? NONE;
    if (above.some((folder) => !open.has(folder))) changeOpenFolders(repoId, (set) => above.forEach((folder) => set.add(folder)));
  }, [repoId, path]);

  // ... and its row scrolls into view, once (so scrolling away stays), and again after filtering.
  const revealed = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (filter) {
      revealed.current = null;
      return;
    }
    const key = `${at}\0${path}`;
    if (selected < 0 || revealed.current === key) return;
    revealed.current = key;
    virtualizer.scrollToIndex(selected, { align: 'auto' });
  });

  const setOpen = (folder: TreeNode, open: boolean) => {
    if (filter) setToggled({ query, open: new Map(toggles).set(folder.path, open) });
    else changeOpenFolders(repoId, (set) => void (open ? set.add(folder.path) : set.delete(folder.path)));
  };

  const moveTo = (index: number, focus = false) => {
    const target = Math.max(0, Math.min(rows.length - 1, index));
    const row = rows[target];
    if (!row) return;
    setActivePath(row.node.path);
    if (focus) treeRef.current?.focus({ preventScroll: true });
    virtualizer.scrollToIndex(target, { align: 'auto' });
  };

  // Rows are memoized: they call the latest handlers through stable callbacks.
  const latest = useRef({ click: (_row: TreeRow) => {}, history: (_path: string) => {} });
  latest.current = {
    click: (row) => {
      setActivePath(row.node.path);
      if (row.node.folder) setOpen(row.node, !row.open);
      else onOpen(row.node.path);
    },
    history: (folder) => {
      setActivePath(folder);
      onOpen(folder);
    },
  };
  const onRowClick = useCallback((row: TreeRow) => latest.current.click(row), []);
  const onRowHistory = useCallback((folder: string) => latest.current.history(folder), []);

  /** The tree pattern's keys: arrows move, open and close; Enter shows the history; Space is a click. */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const row = rows[active];
    if (event.metaKey || event.ctrlKey || event.altKey || !row) return;
    const page = Math.max(1, Math.floor((treeRef.current?.clientHeight ?? 0) / ROW_HEIGHT) - 1);
    switch (event.key) {
      case 'ArrowDown':
        moveTo(active + 1);
        break;
      case 'ArrowUp':
        moveTo(active - 1);
        break;
      case 'PageDown':
        moveTo(active + page);
        break;
      case 'PageUp':
        moveTo(active - page);
        break;
      case 'Home':
        moveTo(0);
        break;
      case 'End':
        moveTo(rows.length - 1);
        break;
      case 'ArrowRight':
        // Opens a folder; on an open one, goes to its first entry.
        if (!row.node.folder) return;
        if (!row.open) setOpen(row.node, true);
        else if (rows[active + 1]?.depth === row.depth + 1) moveTo(active + 1);
        break;
      case 'ArrowLeft': {
        // Closes a folder; elsewhere, goes to the folder above.
        const parent = parentRow(rows, active);
        if (row.node.folder && row.open) setOpen(row.node, false);
        else if (parent >= 0) moveTo(parent);
        break;
      }
      case 'Enter':
        setActivePath(row.node.path);
        onOpen(row.node.path);
        break;
      case ' ':
        latest.current.click(row);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  const onFilterKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'Enter') {
      // Into the tree, at the first match: Enter again shows its history.
      event.preventDefault();
      const first = filter ? rows.findIndex((row) => filter.matches.has(row.node)) : 0;
      moveTo(Math.max(0, first), true);
    } else if (event.key === 'Escape' && text !== '') {
      event.preventDefault();
      setText('');
    }
  };

  let body: ReactNode;
  if (!root) {
    body = <TreeMessage>{tree.error ? `Couldn’t list the files: ${errorMessage(tree.error)}` : 'Loading files…'}</TreeMessage>;
  } else if (rows.length === 0) {
    body = <TreeMessage>{filter ? `No file or folder name has “${query}”.` : 'No files at this commit.'}</TreeMessage>;
  } else {
    body = (
      <div
        ref={treeRef}
        role="tree"
        aria-label="Files"
        tabIndex={0}
        aria-activedescendant={active >= 0 ? itemId(active) : undefined}
        className="group/tree min-h-0 flex-1 overflow-x-hidden overflow-y-auto outline-none"
        onKeyDown={onKeyDown}
      >
        <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((item) => (
            <TreeItem
              key={item.key}
              index={item.index}
              row={rows[item.index]!}
              top={item.start}
              selected={item.index === selected}
              active={item.index === active}
              onClick={onRowClick}
              onHistory={onRowHistory}
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <nav aria-label="File tree" data-file-tree className="flex w-[clamp(12rem,20%,18rem)] shrink-0 flex-col border-r border-zinc-200 dark:border-zinc-800">
      <div className="flex min-h-9 shrink-0 items-center gap-1 border-b border-zinc-200 px-2 py-1 dark:border-zinc-800">
        <input
          type="search"
          aria-label="Filter files"
          placeholder="Filter files"
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          className="min-w-0 flex-1 rounded border border-zinc-300 bg-transparent px-1.5 py-0.5 text-xs outline-none focus:border-sky-500 dark:border-zinc-700"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onFilterKeyDown}
        />
        <span
          className="shrink-0 text-[11px] text-zinc-500 tabular-nums empty:hidden dark:text-zinc-400"
          aria-live="polite"
          title={filter ? `${plural(filter.matches.size, 'name')} with “${query}”` : undefined}
          data-tree-matches
        >
          {filter ? numberFormat.format(filter.matches.size) : ''}
        </span>
        {!filter && (
          <button type="button" className={ICON_BUTTON} aria-label="Close all folders" title="Close all folders" onClick={() => changeOpenFolders(repoId, (set) => set.clear())}>
            <CloseAllIcon />
          </button>
        )}
        <button type="button" className={ICON_BUTTON} aria-label="Hide the file tree" title="Hide the file tree" onClick={onHide}>
          <TreeIcon />
        </button>
      </div>
      {body}
      <p className="shrink-0 border-t border-zinc-200 px-3 py-1.5 text-[11px] text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
        <kbd>←</kbd> <kbd>→</kbd> close / open · <kbd>Enter</kbd> history
      </p>
    </nav>
  );
}

function TreeMessage({ children }: { children: ReactNode }) {
  return <p className="min-h-0 flex-1 px-3 py-2 text-xs text-zinc-500 dark:text-zinc-400">{children}</p>;
}

interface TreeItemProps {
  index: number;
  row: TreeRow;
  top: number;
  /** The open file or folder. */
  selected: boolean;
  /** The keyboard's row: outlined while the tree has the focus. */
  active: boolean;
  onClick(row: TreeRow): void;
  onHistory(folder: string): void;
}

const TreeItem = memo(function TreeItem({ index, row, top, selected, active, onClick, onHistory }: TreeItemProps) {
  const { node, depth, open, match } = row;
  const style: CSSProperties = { transform: `translateY(${top}px)`, height: ROW_HEIGHT, paddingLeft: 4 + depth * INDENT };
  return (
    <div
      id={itemId(index)}
      role="treeitem"
      aria-level={depth + 1}
      aria-expanded={node.folder ? open : undefined}
      aria-selected={selected}
      aria-label={visiblePath(node.name)}
      data-tree-path={node.path}
      title={visiblePath(node.folder ? `${node.path}/` : node.path)}
      className={cx(
        'group absolute top-0 left-0 flex w-full cursor-default items-center gap-1 pr-1 text-[13px] select-none',
        selected ? 'bg-[var(--selected-bg)]' : 'hover:bg-zinc-100 dark:hover:bg-zinc-900',
        active && 'group-focus-visible/tree:outline-1 group-focus-visible/tree:-outline-offset-1 group-focus-visible/tree:outline-sky-500 group-focus-visible/tree:outline-solid',
      )}
      style={style}
      onClick={() => onClick(row)}
    >
      <span className="flex w-3 shrink-0 justify-center text-zinc-500 dark:text-zinc-400">{node.folder && <Chevron open={open} />}</span>
      <span className="min-w-0 flex-1 truncate">
        <Name name={node.name} match={match} />
      </span>
      {node.folder && !selected && (
        <button
          type="button"
          tabIndex={-1}
          data-history-for={node.path}
          className={cx(
            'shrink-0 rounded px-1 text-[11px] text-zinc-500 opacity-0 group-hover:opacity-100 hover:bg-zinc-200 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100',
            active && 'group-focus-visible/tree:opacity-100',
          )}
          aria-label={`History of ${visiblePath(node.path)}/`}
          title={`${visiblePath(node.path)}/: the commits that changed something inside (Enter)`}
          onClick={(event) => {
            event.stopPropagation();
            onHistory(node.path);
          }}
        >
          History
        </button>
      )}
    </div>
  );
});

/** The name, with the filter's text in it marked. */
function Name({ name, match }: { name: string; match: TreeRow['match'] }) {
  // visiblePath swaps single characters, so the match's place stays the same.
  const shown = visiblePath(name);
  if (!match || match[0] === match[1]) return shown;
  return (
    <>
      {shown.slice(0, match[0])}
      <mark className="bg-transparent font-semibold text-sky-700 dark:text-sky-300">{shown.slice(match[0], match[1])}</mark>
      {shown.slice(match[1])}
    </>
  );
}

/** Shows the tree again where it was hidden (the Files view's toolbar and empty page). */
export function ShowTreeButton({ onClick }: { onClick(): void }) {
  return (
    <button type="button" className={ICON_BUTTON} aria-label="Show the file tree" title="Show the file tree" onClick={onClick}>
      <TreeIcon />
    </button>
  );
}

/** › for a closed folder, turned down for an open one. */
function Chevron({ open }: { open: boolean }) {
  return (
    <svg width="10" height="10" viewBox="0 0 16 16" aria-hidden="true" className={open ? 'rotate-90' : undefined}>
      <path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A panel at the left of a window. */
function TreeIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M6.25 3v10" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

/** A folded box in front of another. */
function CloseAllIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M5 1.75h7.75a1.5 1.5 0 0 1 1.5 1.5V11" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <rect x="1.75" y="4.75" width="9.5" height="9.5" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M4.5 9.5h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
