import { IS_MAC, PALETTE_KEYS } from '../../lib/platform.ts';
import { openPalette } from './store.ts';

/** Opens the Cmd+K palette from the header; it shows the shortcut, so people learn it. */
export function PaletteButton() {
  return (
    <button
      type="button"
      aria-keyshortcuts={IS_MAC ? 'Meta+K' : 'Control+K'}
      title="Go to a repository, branch, tag, commit or file, or run an action"
      className="flex shrink-0 items-center gap-1.5 rounded border border-zinc-300 px-2 py-0.5 text-xs text-zinc-500 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800"
      onClick={() => openPalette()}
    >
      Go to…
      <kbd className="font-sans text-[11px]">{PALETTE_KEYS}</kbd>
    </button>
  );
}
