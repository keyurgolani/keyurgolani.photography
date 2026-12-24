/**
 * Two sizes, in rem, so an icon grows with the visitor's own text size. The stroke is in the icon's own 24 units, so
 * each draws a line of 1.5 px at the ordinary text size, like the words beside it.
 */

/** An icon alone in a button: 20 px. */
export const LONE_ICON = {
  size: '1.25rem',
  strokeWidth: 1.8,
} as const;

/** An icon beside words: 16 px. */
export const WORD_ICON = {
  size: '1rem',
  strokeWidth: 2.25,
} as const;
