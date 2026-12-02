import { useVirtualizer } from '@tanstack/react-virtual';
import { memo, useLayoutEffect, useRef, type CSSProperties } from 'react';

import type { FileHistoryCommit } from '../../../shared/api.ts';
import { cx } from '../../lib/cx.ts';
import { dateTime, numberFormat, plural, shortAge, shortSha } from '../../lib/format.ts';
import { StatusLetter, visiblePath } from '../details/FileList.tsx';
import { baseName, parentFolder } from './links.ts';

const ROW_HEIGHT = 48;

interface HistoryListProps {
  commits: readonly FileHistoryCommit[];
  /** Index of the selected commit. */
  selected: number;
  /** A folder's history: rows count files instead of showing a status. */
  folder: boolean;
  onSelect(index: number, replace?: boolean): void;
}

/** PLAN §8: the commits that changed a file (renames marked) or a folder, newest first; virtualized like the commit list. */
export function HistoryList({ commits, selected, folder, onSelect }: HistoryListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: commits.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
  });
  useLayoutEffect(() => {
    if (selected >= 0) virtualizer.scrollToIndex(selected, { align: 'auto' });
  }, [selected, virtualizer]);

  return (
    <div
      ref={scrollRef}
      className="min-h-0 flex-1 overflow-auto outline-none"
      role="listbox"
      aria-label="Commits"
      data-file-history
      aria-activedescendant={selected >= 0 ? `file-commit-${selected}` : undefined}
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[event.key];
        const target =
          step !== undefined
            ? Math.max(0, Math.min(commits.length - 1, selected + step))
            : event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? commits.length - 1
                : -1;
        if (target < 0) return;
        event.preventDefault();
        if (target !== selected) onSelect(target, true);
      }}
    >
      <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((item) => (
          <HistoryRow
            key={item.key}
            index={item.index}
            top={item.start}
            commit={commits[item.index]!}
            selected={item.index === selected}
            folder={folder}
            onSelect={onSelect}
          />
        ))}
      </div>
    </div>
  );
}

interface HistoryRowProps {
  index: number;
  top: number;
  commit: FileHistoryCommit;
  selected: boolean;
  folder: boolean;
  onSelect(index: number): void;
}

const HistoryRow = memo(function HistoryRow({ index, top, commit, selected, folder, onSelect }: HistoryRowProps) {
  const style: CSSProperties = { transform: `translateY(${top}px)`, height: ROW_HEIGHT };
  const merge = commit.parents.length > 1;
  return (
    <div
      role="option"
      id={`file-commit-${index}`}
      aria-selected={selected}
      data-sha={commit.sha}
      className={cx(
        'absolute top-0 left-0 flex w-full cursor-default flex-col justify-center gap-0.5 border-b border-zinc-100 px-3 text-sm select-none dark:border-zinc-900',
        selected ? 'bg-[var(--selected-bg)]' : 'hover:bg-zinc-50 dark:hover:bg-zinc-900/70',
      )}
      style={style}
      onClick={() => onSelect(index)}
    >
      <div className="flex min-w-0 items-center gap-2">
        {commit.status && <StatusLetter status={commit.status} />}
        <span className="min-w-0 flex-1 truncate" title={commit.subject}>
          {commit.subject || '(no subject)'}
        </span>
        <Counts commit={commit} folder={folder} />
      </div>
      <div className="flex min-w-0 items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
        {commit.status && <span className="w-3 shrink-0" />}
        <code className="shrink-0 font-mono">{shortSha(commit.sha)}</code>
        <span className="min-w-0 truncate">{commit.author.name}</span>
        <span className="shrink-0" title={dateTime(commit.authorTime)}>
          · {shortAge(commit.authorTime)}
        </span>
        {merge && <span className="shrink-0 rounded bg-zinc-100 px-1 text-[10px] dark:bg-zinc-800">merge</span>}
        {commit.oldPath !== undefined && commit.oldPath !== commit.path && (
          <span className="min-w-0 truncate text-violet-700 dark:text-violet-400" title={`${commit.oldPath} → ${commit.path}`} data-renamed-from={commit.oldPath}>
            {commit.status === 'copied' ? 'copied' : 'renamed'} from {renamedFrom(commit.oldPath, commit.path)}
          </span>
        )}
      </div>
    </div>
  );
});

/** The old name as short as it can be: just the file name when the folder stayed. */
function renamedFrom(oldPath: string, path: string): string {
  return visiblePath(parentFolder(oldPath) === parentFolder(path) ? baseName(oldPath) : oldPath);
}

function Counts({ commit, folder }: { commit: FileHistoryCommit; folder: boolean }) {
  const lines =
    commit.binary === true ? (
      <span className="text-xs text-zinc-500 dark:text-zinc-400">binary</span>
    ) : commit.additions === null || commit.deletions === null ? null : (
      <span className="font-mono text-xs tabular-nums">
        {commit.additions > 0 && <span className="text-emerald-700 dark:text-emerald-400">+{numberFormat.format(commit.additions)}</span>}
        {commit.additions > 0 && commit.deletions > 0 && ' '}
        {commit.deletions > 0 && <span className="text-rose-700 dark:text-rose-400">−{numberFormat.format(commit.deletions)}</span>}
      </span>
    );
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {folder && commit.files !== undefined && <span className="text-xs text-zinc-500 dark:text-zinc-400">{plural(commit.files, 'file')}</span>}
      {lines}
    </span>
  );
}
