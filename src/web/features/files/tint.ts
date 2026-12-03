const DAY = 86_400;

/**
 * Where a line's age falls on the age tint (PLAN §8, the user's pick: the repository's history):
 * 0 at the blamed commit's time, 1 at the repository's first commit. Logarithmic in days, so the
 * recent end gets more of the scale: in a 10-year-old repository a week-old line sits at about a
 * quarter, a year-old one at about three quarters.
 */
export function agePosition(time: number, newest: number, oldest: number): number {
  const span = newest - oldest;
  if (span <= 0) return 0;
  const age = Math.min(Math.max(newest - time, 0), span);
  return Math.log1p(age / DAY) / Math.log1p(span / DAY);
}

/** The tint for a position: the "new" color fading into the "old" one (styles.css, light and dark). */
export function tintColor(position: number): string {
  const newness = Math.round((1 - position) * 100);
  return `color-mix(in oklab, var(--age-new) ${newness}%, var(--age-old))`;
}

/** A faint version, for the gutter behind the commit's name. */
export function tintWash(position: number): string {
  const newness = Math.round((1 - position) * 24);
  return `color-mix(in oklab, var(--age-new) ${newness}%, transparent)`;
}
