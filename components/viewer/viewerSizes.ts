import { heightCappedSizes } from '@/components/photoSizes';

/**
 * The fitted photograph is at most about four fifths of a wide viewport and
 * the full width of a narrow one, and no taller than the first screen, as
 * StoryViewer.module.css sizes its box. With the height cap, a tall
 * photograph on a wide screen asks for the rung it renders at (#6).
 *
 * An upright tablet takes the phone's layout, the arrows under the photograph,
 * so the photograph has the full width there too.
 *
 * On a wide screen under 40rem tall (a phone held sideways), the header and
 * the stage's padding (4.75rem there) are a large share of the height, and the box
 * keeps the rest, with no room for the title line (#9b). The cap takes them
 * off there, so the photograph asks for the rung it's drawn at, not one up.
 * On a taller wide screen the share alone stays a little over the box, room
 * for the title line included, which keeps #6's rungs as they were.
 *
 * `(height < 40rem)` is the exact complement of the CSS's `(min-height: 40rem)`,
 * so no fractional height (page zoom) falls between the two. A browser that
 * can't read the range form (Safari before 16.4) skips that entry and takes
 * the taller screen's, which only asks for a larger rung.
 */
export const fitSizes = (width: number, height: number) =>
    heightCappedSizes(width, height, 100, [
        { media: '(max-width: 64rem) and (orientation: portrait)', vw: 100 },
        { media: '(min-width: 48rem) and (height < 40rem)', vw: 80, offsetRem: 4.75 },
        { media: '(min-width: 48rem)', vw: 80 },
        { vw: 100 },
    ]);

/**
 * #7's zoomed width. Zoom doubles the photograph, stopping at `natural`, the
 * largest file's width, but never short of 1.6 times the fitted size: on a
 * large screen the file is no wider than the photograph already is, and a Zoom
 * that changes nothing reads as broken, so there it goes past the file, a
 * little soft. Before the fitted width is known (the server HTML), the largest
 * file's width.
 */
export function zoomWidth(fitted: number | null, natural: number): number {
    if (fitted === null || !(fitted > 0)) return natural;
    // Up to a whole pixel, so it's never short of that.
    return Math.ceil(Math.min(2 * fitted, Math.max(1.6 * fitted, natural)));
}
