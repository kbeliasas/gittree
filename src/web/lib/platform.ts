/** macOS (and iOS) use ⌘ where other systems use Ctrl. */
export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);

/** The palette shortcut as shown: ⌘K on a Mac, Ctrl+K elsewhere. */
export const PALETTE_KEYS = IS_MAC ? '⌘K' : 'Ctrl+K';

/**
 * Cmd+K on a Mac, Ctrl+K elsewhere. On a Mac, Ctrl+K is left alone: in a text field it deletes to
 * the end of the line.
 */
export function isPaletteShortcut(event: KeyboardEvent): boolean {
  if (event.key.toLowerCase() !== 'k' || event.altKey || event.shiftKey) return false;
  return IS_MAC ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}
