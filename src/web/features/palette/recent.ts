/** Recent picks kept per repository (or for the home page). */
export const RECENT_PICKS = 8;

const keyFor = (scope: string) => `gittree.palette.recent.${scope}`;

/**
 * What was picked in the palette lately, newest first, kept in this browser (localStorage). A
 * private window or blocked storage just means no recent picks.
 */
export function readRecentPicks(scope: string): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(keyFor(scope)) ?? '[]');
    return Array.isArray(value) ? value.filter((key): key is string => typeof key === 'string').slice(0, RECENT_PICKS) : [];
  } catch {
    return [];
  }
}

export function rememberPick(scope: string, key: string): void {
  try {
    const picks = [key, ...readRecentPicks(scope).filter((existing) => existing !== key)].slice(0, RECENT_PICKS);
    localStorage.setItem(keyFor(scope), JSON.stringify(picks));
  } catch {
    // storage unavailable: nothing to remember
  }
}
