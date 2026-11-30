import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';

import type { Badge } from './RefBadges.tsx';

export interface BadgeMenuAt {
  badge: Badge;
  x: number;
  y: number;
}

interface BadgeMenuProps {
  at: BadgeMenuAt;
  /** Whether the badge's branch is the focused one. */
  focused: boolean;
  /** The branch can be focused (the default branch can't). */
  focusable: boolean;
  /** Hiding it would leave branches to show. */
  canHide: boolean;
  onFocus(): void;
  onShowOnly(): void;
  onHide(): void;
  onHideTags(): void;
  onClose(): void;
}

/** Right-click on a branch badge: focus it, show only it, or hide it; on a tag: hide tags. */
export function BadgeMenu({ at, focused, focusable, canHide, onFocus, onShowOnly, onHide, onHideTags, onClose }: BadgeMenuProps) {
  const menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: at.x, top: at.y });

  // Keep the menu inside the window.
  useLayoutEffect(() => {
    const rect = menu.current?.getBoundingClientRect();
    if (!rect) return;
    setPosition({
      left: Math.max(4, Math.min(at.x, window.innerWidth - rect.width - 4)),
      top: Math.max(4, Math.min(at.y, window.innerHeight - rect.height - 4)),
    });
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus();
  }, [at]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) onClose();
    };
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onEscape, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onEscape, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])];
    const index = items.indexOf(document.activeElement as HTMLElement);
    items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  };

  const act = (action: () => void) => () => {
    action();
    onClose();
  };
  const item = 'block w-full rounded px-2 py-1 text-left hover:bg-zinc-100 focus:bg-zinc-100 focus:outline-none disabled:opacity-40 dark:hover:bg-zinc-800 dark:focus:bg-zinc-800';
  const { badge } = at;
  const name = badge.names.join(' and ');

  return (
    <div
      ref={menu}
      role="menu"
      aria-label={badge.kind === 'tag' ? `Tag ${badge.label}` : `Branch ${name}`}
      className="fixed z-40 min-w-48 rounded border border-zinc-200 bg-[var(--page-bg)] p-1 text-xs shadow-lg dark:border-zinc-700"
      style={position}
      onKeyDown={onKeyDown}
    >
      {badge.kind === 'tag' ? (
        <button type="button" role="menuitem" className={item} onClick={act(onHideTags)}>
          Hide tags
        </button>
      ) : (
        <>
          <button type="button" role="menuitem" className={item} disabled={!focusable} onClick={act(onFocus)}>
            {focused ? 'Stop focusing' : 'Focus this branch'}
          </button>
          <button type="button" role="menuitem" className={item} onClick={act(onShowOnly)}>
            Show only this branch
          </button>
          <button type="button" role="menuitem" className={item} disabled={!canHide} onClick={act(onHide)}>
            Hide this branch
          </button>
        </>
      )}
    </div>
  );
}
