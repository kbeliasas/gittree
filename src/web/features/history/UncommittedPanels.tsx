import { Link } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';

import type { ChangeArea, ChangesPayload } from '../../../shared/api.ts';
import { errorMessage } from '../../components/Screens.tsx';
import { plural } from '../../lib/format.ts';
import { ChangeDiff, ChangeGroups, Summary } from '../changes/ChangesView.tsx';
import { AREA_NAMES, changeBreakdown, changedFileCount, historyPath, type Selected } from '../changes/selection.ts';
import { ModeToggle } from '../diff/DiffPanel.tsx';
import { useDiffMode } from '../diff/mode.ts';

/**
 * PLAN §8 "Uncommitted changes" in History: what the row above HEAD shows on the right, the Changes
 * view's summary and groups, and a file's diff, as for a commit.
 */

interface UncommittedProps {
  repoId: string;
  /** Null while the working tree is read for the first time. */
  payload: ChangesPayload | null;
  readAt: number;
  /** Why the last read failed. */
  failed: Error | null;
  onOpenFile(area: ChangeArea, path: string): void;
  /** Opens a file's history (up to HEAD) in the Files view. */
  onFileHistory(path: string): void;
}

const PANEL = 'w-[26rem] shrink-0 overflow-y-auto border-l border-zinc-200 dark:border-zinc-800';

/** The details panel of the "Uncommitted changes" row. */
export function UncommittedDetails({ repoId, payload, readAt, failed, onOpenFile, onFileHistory }: UncommittedProps) {
  return (
    <aside className={PANEL} aria-label="Uncommitted changes">
      <div className="flex items-baseline gap-2 px-4 pt-4 pb-2">
        <h2 className="min-w-0 flex-1 text-sm font-semibold">Uncommitted changes</h2>
        <Link
          to="/r/$repoId/changes"
          params={{ repoId }}
          className="shrink-0 rounded border border-zinc-300 px-1.5 py-0.5 text-xs hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
          title="The Changes view: these files, with the stashes"
        >
          Changes view
        </Link>
      </div>
      {payload ? (
        <>
          <p className="px-4 pb-2 text-xs text-muted">
            {plural(changedFileCount(payload), 'file')}: {changeBreakdown(payload)}
          </p>
          <div className="border-t border-zinc-200 dark:border-zinc-800">
            <Summary repoId={repoId} payload={payload} readAt={readAt} failed={failed} />
          </div>
          <div className="p-2">
            <ChangeGroups payload={payload} selected={null} onOpen={onOpenFile} onHistory={onFileHistory} />
          </div>
          <p className="mx-4 mb-4 border-t border-zinc-200 pt-3 text-xs text-muted dark:border-zinc-800">
            <kbd>Enter</kbd> first file’s diff · <kbd>[</kbd> HEAD’s commit · <kbd>↑</kbd> <kbd>↓</kbd> move
          </p>
        </>
      ) : (
        <p className="px-4 text-sm text-muted">{failed ? `Couldn’t read the changes: ${errorMessage(failed)}` : 'Reading the working tree…'}</p>
      )}
    </aside>
  );
}

/** A file's diff, with the files beside it: the commit diff's layout, for the "Uncommitted changes" row. */
export function UncommittedDiff(props: UncommittedProps & {
  payload: ChangesPayload;
  selected: Selected;
  ignoreWhitespace: boolean;
  onIgnoreWhitespace(ignore: boolean): void;
  onClose(): void;
}) {
  const { repoId, payload, selected, ignoreWhitespace, onIgnoreWhitespace, onClose, onOpenFile, onFileHistory } = props;
  const [mode, setMode] = useDiffMode();
  const conflict = selected.area === 'conflicts';
  const names = AREA_NAMES[selected.area];
  const listRef = useRef<HTMLElement>(null);
  // Keeps the open file in sight as j and k move through the list.
  useEffect(() => {
    listRef.current?.querySelector(`[data-area="${selected.area}"] [data-path="${CSS.escape(selected.file.path)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [selected.area, selected.file.path]);
  return (
    <section aria-label="Diff" className="flex min-w-0 flex-1 flex-col border-l border-zinc-200 dark:border-zinc-800">
      <header className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-zinc-200 px-2 py-1 text-xs dark:border-zinc-800">
        <button
          type="button"
          className="shrink-0 rounded px-1.5 py-0.5 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          title="Back to the uncommitted changes (Esc)"
          onClick={onClose}
        >
          ← Details
        </button>
        <span className="min-w-24 flex-1 truncate">
          <span className="font-medium">Uncommitted · {names.name}</span>
          <span className="text-muted"> · {names.compares}</span>
        </span>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
          <ModeToggle mode={conflict ? 'unified' : mode} onChange={setMode} disabled={conflict} disabledTitle="A conflict shows as one combined diff" />
          <label className="flex items-center gap-1.5 whitespace-nowrap" title="Ignore changes in whitespace (git diff -w)">
            <input type="checkbox" checked={ignoreWhitespace} onChange={(event) => onIgnoreWhitespace(event.target.checked)} />
            Ignore whitespace
          </label>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <nav ref={listRef} aria-label="Changed files" className="w-[clamp(10rem,22%,16rem)] shrink-0 overflow-y-auto border-r border-zinc-200 p-2 dark:border-zinc-800">
          <ChangeGroups payload={payload} selected={{ area: selected.area, path: selected.file.path }} onOpen={onOpenFile} onHistory={onFileHistory} />
          <p className="mt-4 px-1 text-[11px] text-muted">
            <kbd>j</kbd> / <kbd>k</kbd> next / previous file · <kbd>Esc</kbd> back
          </p>
        </nav>
        <ChangeDiff
          key={`${selected.area}:${selected.file.path}`}
          repoId={repoId}
          selected={selected}
          ignoreWhitespace={ignoreWhitespace}
          mode={conflict ? 'unified' : mode}
          onHistory={onFileHistory}
          historyPath={historyPath(payload, selected.area, selected.file)}
        />
      </div>
    </section>
  );
}
