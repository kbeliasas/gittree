/** macOS (and iOS) use ⌘ where other systems use Ctrl. */
export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);

/** The palette shortcut as shown: ⌘K on a Mac, Ctrl+K elsewhere. */
export const PALETTE_KEYS = IS_MAC ? '⌘K' : 'Ctrl+K';

/**
 * Cmd+K on a Mac, Ctrl+K elsewhere. On a Mac, Ctrl+K is left alone: in a text field it deletes to
 * the end of the line.
 */
export function isPaletteShortcut(event: KeyboardEvent): boolean {
  return isModKey(event, 'k');
}

/** The file finder's shortcut as shown: ⌘P on a Mac, Ctrl+P elsewhere. */
export const FINDER_KEYS = IS_MAC ? '⌘P' : 'Ctrl+P';

/** Cmd+P on a Mac, Ctrl+P elsewhere: the file finder instead of printing the page. */
export function isFinderShortcut(event: KeyboardEvent): boolean {
  return isModKey(event, 'p');
}

function isModKey(event: KeyboardEvent, key: string): boolean {
  if (event.key.toLowerCase() !== key || event.altKey || event.shiftKey) return false;
  return IS_MAC ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}
