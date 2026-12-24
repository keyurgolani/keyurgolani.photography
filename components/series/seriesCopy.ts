/**
 * The sequence's sizes and interface copy, in a plain module, so the server
 * SeriesPage and the client SeriesSequence read the same values (a server
 * module importing a value from a 'use client' one gets a reference, not
 * the value).
 */

import { photoSizes, type PhotoBox } from '@/components/photoSizes';

/** Where the cover stands beside the words, on a phone held sideways and in a low window: 56% of the page at most. */
const BESIDE = ['(min-width: 35rem) and (max-height: 30rem)', '(min-width: 64rem) and (max-height: 44rem)'];

/**
 * The cover's box: the column, the window less its two gutters, which are
 * clamp(1rem, 3.3vw, 3rem) each (styles/tokens.css), so 2rem off under 485 px
 * and 6.6vw off over it, and at most 82svh tall, or 72svh on a laptop (SeriesPage.module.css).
 */
const COVER_BOXES: PhotoBox[] = [
    ...BESIDE.map((media) => ({ media, vw: 56, heightVh: 82 })),
    { media: '(min-width: 64rem) and (max-height: 50rem)', vw: 93.4, heightVh: 72 },
    { media: '(min-width: 485px)', vw: 93.4, heightVh: 82 },
    { vw: 100, lessRem: 2, heightVh: 82 },
];

/** A cover taller than it's wide, or as good as square, stands beside the words on every wide screen. */
export const tallCover = (image: { width: number; height: number }) => image.width / image.height < 1.1;
const TALL_BOX: PhotoBox = { media: '(min-width: 64rem)', vw: 56, heightVh: 82 };

/**
 * The cover's sizes by #6's size rule: drawn at its own shape, it's shown
 * whole, so it asks for the column until the height cap makes the box
 * narrower than that, as it does for most photographs on a wide screen.
 * Without its dimensions, the column.
 */
export const coverSizes = (image: { width: number; height: number } | null) =>
    image === null ? '(min-width: 485px) 93.4vw, calc(100vw - 2rem)' : photoSizes(image, 'contain', tallCover(image) ? [TALL_BOX, ...COVER_BOXES] : COVER_BOXES);

/**
 * A sequence frame's width from two across up: a quarter, a third or half of the window, less its share of the gutters
 * and gaps (SeriesPage.module.css, .entries). Light's and Bright's mats make it a little narrower, never wider.
 */
const ENTRY_WIDTHS = [
    { media: '(min-width: 64rem)', vw: 25, lessRem: 2 },
    { media: '(min-width: 40rem)', vw: 33, lessRem: 1.25 },
    { media: '(min-width: 30rem)', vw: 50, lessRem: 1.25 },
];

/**
 * A sequence thumbnail's sizes: it's shown whole in a frame of `slotRatio`, so an upright one asks for less than the
 * frame's width. One across on a phone, its frame is its own shape and the column wide. Without its dimensions there's
 * no photograph, and the frame's width stands.
 */
export const entrySizes = (image: { width: number; height: number } | null, slotRatio: number) =>
    `${photoSizes(image ?? { width: slotRatio, height: 1 }, 'contain', ENTRY_WIDTHS.map((width) => ({ ...width, ratio: slotRatio })))}, calc(100vw - 2rem)`;

/** The frames' shapes, as SeriesPage.module.css has them: 3:2, and 4:5 where every photograph is upright. */
export const SLOT_RATIO = 3 / 2;
export const TALL_SLOT_RATIO = 4 / 5;

/**
 * The next series' cover at the end: the column on a phone, and from there up a third of the window, or its shape at 60svh where that's
 * narrower (SeriesPage.module.css, .nextFrame).
 */
const NEXT_WIDTH = 'clamp(26rem, 33vw, 64rem)';
export const nextSizes = (image: { width: number; height: number } | null) =>
    `(max-width: 27.99rem) calc(100vw - 2rem), min(${NEXT_WIDTH}, ${image === null ? 90 : Number(((60 * image.width) / image.height).toFixed(2))}vh)`;
/** Over the photographs. A chapter's title that comes first stands alone, and this is for screen readers only. */
export const SEQUENCE_HEADING = 'Photographs';

/**
 * #6's continuation copy, final (B5). The buttons keep short names, apart
 * from Try again, which names the range it asks for again. Every state goes
 * through the one polite status line under the sequence, with the range it
 * added and whether it reached an end.
 */
export const SKIP_PHOTOGRAPHS = 'Skip the photographs';
export const SHOW_MORE = 'Show more photographs';
export const SHOW_EARLIER = 'Show earlier photographs';
export const SERIES_UPDATED = 'This series was updated.';
export const RELOAD_SERIES = 'Show the updated series';
export const OFFLINE = 'You’re offline.';

/** Counts as the site writes them, with a comma past a thousand, the same on the server and in every browser. */
const count = new Intl.NumberFormat('en-US');
const range = (from: number, to: number) => `${count.format(from)} to ${count.format(to)}`;
const span = (from: number, to: number) => `photographs ${range(from, to)}`;

export const showingLabel = (from: number, to: number, total: number) => `Showing ${span(from, to)} of ${count.format(total)}.`;
export const addedLabel = (from: number, to: number, total: number) => `Added ${span(from, to)} of ${count.format(total)}.`;
export const START_OF_SERIES = 'Start of series.';
export const END_OF_SERIES = 'End of series.';
/** The line's words while a page is on its way. */
export const loadingLabel = (from: number, to: number) => `Loading ${span(from, to)}`;
export const failedLabel = (from: number, to: number) => `Photographs ${range(from, to)} didn’t load.`;
export const tryAgainLabel = (from: number, to: number) => `Try again: ${span(from, to)}`;
