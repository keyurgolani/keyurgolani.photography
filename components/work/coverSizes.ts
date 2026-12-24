// The Work covers' sizes, by their entry's span and their crop. Its own module, so the two components keep exporting
// components only (fast refresh).
import { ONE_RUNG_DOWN, photoSizes, type Fit, type PhotoBox } from '@/components/photoSizes';

export type CoverSpan = 'wide' | 'narrow';

/**
 * The column: the window less its two gutters, clamp(1rem, 3.3vw, 3rem) each
 * (styles/tokens.css). That's 2rem off under 485 px and 6.6vw off over it, a
 * little under the column from 1455 px, where the gutter stops at 3rem.
 */
const COLUMN_VW = 93.4;
/**
 * Under 48rem a cover takes the one rung smaller rule 5 allows. On a 3x
 * phone the rule's rung for a 3:2 cover is w1920, which put Work's LCP
 * behind v1.7.0's (#172). A 1x desktop keeps the rule's rung, so a cover is
 * never drawn from a file narrower than its box.
 */
const phoneBox = (ratio: number): PhotoBox[] => [
    { media: '(min-width: 485px)', vw: COLUMN_VW, ratio, scale: ONE_RUNG_DOWN },
    { vw: 100, lessRem: 2, ratio, scale: ONE_RUNG_DOWN },
];
/**
 * From 48rem up wide entries span 7 of the grid's 12 columns at 4:3, and
 * narrow ones 5 at the same height (SeriesCatalog.module.css), which is 0.91
 * to 0.95 of a square by the gap, the least here: 7/12 or 5/12 of the column, less 5/12 or 7/12 of a column gap. The gap is clamp(1rem, 2.5vw,
 * 2rem), plus two 12 px surrounds in Light and Bright, so at most 2.5vw and
 * 1.5rem there. Below 48rem every entry is the column wide, at 4:3, or 4:5
 * for a tall cover. Black's
 * covers meet the screen's edge and are a little wider, which only asks for
 * a rung less.
 */
const GAP = { vw: 2.5, rem: 1.5 };
const BOXES: Record<CoverSpan, PhotoBox> = {
    wide: { media: '(min-width: 48rem)', vw: (7 / 12) * COLUMN_VW - (5 / 12) * GAP.vw, lessRem: (5 / 12) * GAP.rem, ratio: 4 / 3 },
    narrow: { media: '(min-width: 48rem)', vw: (5 / 12) * COLUMN_VW - (7 / 12) * GAP.vw, lessRem: (7 / 12) * GAP.rem, ratio: 0.91 },
};

/** Whether a cover is upright enough that a phone's 4:3 frame would cut a standing or seated person's head off. */
export function isTallCover(cover: { width: number; height: number }): boolean {
    return cover.width / cover.height < 0.9;
}

/** A cover's sizes by #6's size rule: its box for the span, and its own shape and crop. */
export function coverSizes(cover: { width: number; height: number; crop: Fit }, span: CoverSpan): string {
    return photoSizes(cover, cover.crop, [BOXES[span], ...phoneBox(isTallCover(cover) ? 4 / 5 : 4 / 3)]);
}

/**
 * Each entry's span from 48rem up. The wide place alternates by row, so the 1st and 4th of every four have it, unless the
 * other of the pair asks for it and that one doesn't: then the two swap widths, never places.
 */
export function coverSpans(series: readonly { wide?: true }[]): CoverSpan[] {
    return series.map(({ wide }, index) => {
        const byTurn = index % 4 === 0 || index % 4 === 3;
        const beside = series[index ^ 1];
        const swapped = beside !== undefined && (byTurn ? !wide && beside.wide === true : wide === true && !beside.wide);
        return byTurn !== swapped ? 'wide' : 'narrow';
    });
}
