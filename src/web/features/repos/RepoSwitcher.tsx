import { Link } from '@tanstack/react-router';
import { useEffect, useId, useRef, useState } from 'react';

import type { RepoInfo } from '../../../shared/api.ts';
import { RepoPicker } from './RepoPicker.tsx';

/** The repository's name in the header; a click opens the switcher (recent, scanned, or a typed path). */
export function RepoSwitcher({ repo }: { repo: RepoInfo }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    // Capture: Esc closes the menu before the History view's own Esc handling sees it.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  const close = () => setOpen(false);
  return (
    <div ref={box} className="relative min-w-0">
      <h1 className="min-w-0">
        <button
          ref={button}
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          aria-haspopup="dialog"
          title={`${repo.path}\nSwitch to another repository`}
          className="flex max-w-full min-w-0 items-center gap-1 rounded px-1 font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800"
          onClick={() => setOpen(!open)}
        >
          <span className="truncate">{repo.name}</span>
          <span aria-hidden="true" className="text-xs text-zinc-500 dark:text-zinc-400">
            ▾
          </span>
        </button>
      </h1>
      {open && (
        <div
          id={panelId}
          role="dialog"
          aria-label="Switch repository"
          className="absolute top-full left-0 z-40 mt-1 rounded border border-zinc-200 bg-[var(--page-bg)] p-2 text-sm font-normal shadow-lg dark:border-zinc-700"
        >
          <RepoPicker variant="menu" currentId={repo.id} autoFocus onOpened={close} />
          <div className="mt-2 flex gap-3 border-t border-zinc-200 px-2 pt-2 text-xs dark:border-zinc-800">
            <Link to="/" className="text-sky-700 hover:underline dark:text-sky-300" onClick={close}>
              All repositories
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
