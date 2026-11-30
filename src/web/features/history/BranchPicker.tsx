import { useEffect, useId, useMemo, useRef, useState } from 'react';

import type { GraphRef } from '../../../shared/api.ts';
import { cx } from '../../lib/cx.ts';
import { adjust, isPicked, picksLabel, PRESETS, type BranchPicks, type HeadBranch } from './branches.ts';

interface BranchPickerProps {
  picks: BranchPicks;
  /** Local and remote branches, locals first. */
  branches: readonly GraphRef[];
  head: HeadBranch;
  open: boolean;
  onOpenChange(open: boolean): void;
  onChange(picks: BranchPicks): void;
}

/**
 * PLAN §7 branch visibility: presets, a Tags switch and a checklist of every
 * branch. Commits shown are those the picked branches reach.
 */
export function BranchPicker({ picks, branches, head, open, onOpenChange, onChange }: BranchPickerProps) {
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const filterInput = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState('');
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    filterInput.current?.focus();
    const close = () => {
      onOpenChange(false);
      setFilter('');
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) close();
    };
    // Capture: Esc closes the picker before the History view's own Esc handling sees it.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      close();
      button.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, onOpenChange]);

  const picked = useMemo(() => new Set(branches.filter((ref) => isPicked(picks, ref, head)).map((ref) => ref.name)), [branches, picks, head]);
  const listed = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return needle === '' ? branches : branches.filter((ref) => ref.name.toLowerCase().includes(needle));
  }, [branches, filter]);
  const label = picksLabel(picks, branches, head);

  return (
    <div ref={box} className="relative shrink-0">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        title="Which branches to show (b)"
        className={cx(
          'flex max-w-64 items-center gap-1 rounded border px-2 py-0.5',
          picks.preset === 'all' && picks.tags
            ? 'border-zinc-300 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800'
            : 'border-sky-400 bg-sky-50 text-sky-900 dark:border-sky-700 dark:bg-sky-950 dark:text-sky-100',
        )}
        onClick={() => onOpenChange(!open)}
      >
        <span className="text-zinc-500 dark:text-zinc-400">Branches</span>
        <span className="truncate font-medium" data-branch-picks>
          {label}
        </span>
        <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div
          id={panelId}
          role="dialog"
          aria-label="Branches to show"
          className="absolute top-full left-0 z-30 mt-1 w-80 rounded border border-zinc-200 bg-[var(--page-bg)] p-2 text-xs shadow-lg dark:border-zinc-700"
        >
          <div role="group" aria-label="Branch presets" className="flex overflow-hidden rounded border border-zinc-300 dark:border-zinc-700">
            {PRESETS.map((preset) => (
              <button
                key={preset.value}
                type="button"
                aria-pressed={picks.preset === preset.value}
                title={preset.title}
                className={cx(
                  'flex-auto px-1.5 py-0.5 whitespace-nowrap',
                  picks.preset === preset.value
                    ? 'bg-zinc-800 text-white dark:bg-zinc-200 dark:text-zinc-900'
                    : 'hover:bg-zinc-100 dark:hover:bg-zinc-800',
                )}
                onClick={() => onChange({ preset: preset.value, names: new Set(), tags: picks.tags })}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <label className="mt-2 flex items-center gap-1.5">
            <input type="checkbox" checked={picks.tags} onChange={(event) => onChange({ ...picks, tags: event.target.checked })} />
            Tags
            <span className="text-zinc-500 dark:text-zinc-400">— badges, and with All what only tags reach</span>
          </label>
          <input
            ref={filterInput}
            type="search"
            aria-label="Filter branches"
            placeholder="Filter branches"
            className="mt-2 w-full rounded border border-zinc-300 bg-transparent px-1.5 py-0.5 outline-none focus:border-sky-500 dark:border-zinc-700"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
          <ul aria-label="Branches" className="mt-1 max-h-72 overflow-auto">
            {listed.map((ref) => {
              const on = picked.has(ref.name);
              // The last picked branch stays: a pick that shows nothing helps no one.
              const last = on && picked.size === 1;
              return (
                <li key={ref.name} className="group flex items-center rounded hover:bg-zinc-100 dark:hover:bg-zinc-800">
                  <label className="flex min-w-0 flex-1 items-center gap-1.5 px-1 py-0.5">
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={last}
                      onChange={() => onChange(adjust(picks, branches, head, on ? { remove: [ref.name] } : { add: [ref.name] }))}
                    />
                    <span className="truncate font-mono">{ref.name}</span>
                    {ref.kind === 'remote' && <span className="shrink-0 text-zinc-500 dark:text-zinc-400">remote</span>}
                    {ref.name === head.branch && <span className="shrink-0 text-zinc-500 dark:text-zinc-400">checked out</span>}
                  </label>
                  <button
                    type="button"
                    title={`Show only ${ref.name}`}
                    className="mr-1 rounded px-1 text-sky-700 opacity-0 group-hover:opacity-100 hover:underline focus:opacity-100 dark:text-sky-300"
                    onClick={() => onChange({ preset: 'custom', names: new Set([ref.name]), tags: picks.tags })}
                  >
                    only
                  </button>
                </li>
              );
            })}
            {listed.length === 0 && <li className="px-1 py-0.5 text-zinc-500">No branch matches.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
