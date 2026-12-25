import { heightCappedSizes } from '@/components/photoSizes';

/**
 * The tallest box StoryViewer.module.css gives a photograph on each larger screen, in Dark, whose print has no mat to
 * make room for. The header, the stage's padding and the title line grow a little with the screen's width, so each
 * entry takes off what they come to at its narrowest: the box is never taller than this, and seldom 5% shorter.
 * A browser that can't read min() in `sizes` skips these and takes the entries after them, which ask for more.
 */
const BOXES = [
    // An upright tablet: the arrows under the photograph take their room too, down to 72% of the screen.
    { media: '(min-width: 48rem) and (max-width: 64rem) and (orientation: portrait)', vw: 100, tall: 'max(72vh, 100vh - 15.5rem)' },
    // From 900 px tall a caption's second line has its room as well.
    { media: '(min-width: 70rem) and (min-height: 56.25rem)', vw: 80, tall: '(100vh - 15rem)' },
    { media: '(min-width: 70rem) and (min-height: 49rem)', vw: 80, tall: '(100vh - 13.2rem)' },
    { media: '(min-width: 48rem) and (min-height: 49rem)', vw: 80, tall: '(100vh - 11.4rem)' },
    // A small laptop's window: the title line's room comes in as the height grows, and the photograph holds its size.
    { media: '(min-width: 48rem) and (min-height: 40rem)', vw: 80, tall: 'max(35.25rem, 100vh - 10.8rem)' },
] as const;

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
 * On a taller wide screen, and an upright tablet, BOXES takes off the least the
 * header, the padding and the title line ever do, so the photograph asks for
 * what it's drawn at there too, and never for less.
 *
 * `(height < 40rem)` is the exact complement of the CSS's `(min-height: 40rem)`,
 * so no fractional height (page zoom) falls between the two. A browser that
 * can't read the range form (Safari before 16.4) skips that entry and takes
 * the taller screen's, which only asks for a larger rung.
 */
export const fitSizes = (width: number, height: number) =>
    `${BOXES.map(({ media, vw, tall }) => `${media} min(${vw}vw, ${Number((width / height).toFixed(4))} * ${tall})`).join(', ')}, ` +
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
 * little soft. On an upright phone the box may go on past this, until it fills
 * the height (StoryViewer.module.css), and the file asked for follows the box
 * (StoryViewer's `enlarged`). Before the fitted width is known (the server HTML), the largest
 * file's width.
 */
export function zoomWidth(fitted: number | null, natural: number): number {
    if (fitted === null || !(fitted > 0)) return natural;
    // Up to a whole pixel, so it's never short of that.
    return Math.ceil(Math.min(2 * fitted, Math.max(1.6 * fitted, natural)));
}
