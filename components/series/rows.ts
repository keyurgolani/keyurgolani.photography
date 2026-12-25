/**
 * How the sequence breaks into rows from 40rem up (SeriesPage.module.css, .item). Every row runs the full width with its
 * photographs at one height, each at its own shape, so an upright stands as tall as the landscape beside it. The split
 * depends only on the shapes, never on the screen, so the server writes it and nothing moves once the page is up.
 */

/** A row's photographs' shapes, width over height, should add up to `target`, and never number more than `most`. */
export interface RowRule {
    target: number;
    most: number;
    /** A row that adds up to less than this keeps the height it would have at it, so an upright alone isn't taller than the screen. */
    least: number;
}

/** From 64rem, and from 40rem: about three landscapes across, then two. */
export const WIDE_ROWS: RowRule = { target: 4.7, most: 4, least: 2 };
export const NARROW_ROWS: RowRule = { target: 3.3, most: 3, least: 1.3 };

/** A photograph's part of its row: its share of the width the gaps leave, and how many gaps that is. */
export interface RowShare {
    share: number;
    gaps: number;
}

/** Costs closer than this are a tie, so rounding never decides one. */
const TIE = 1e-9;

/**
 * Splits `ratios`, in order, into the rows that come closest to `target` between them, the last row weighed with the
 * rest, so none is left with a stray. Of two splits as good, the one whose earlier rows hold fewer, larger photographs.
 */
export function rowsOf(ratios: readonly number[], { target, most, least }: RowRule): RowShare[] {
    /** For the photographs from `i` on: the cost of the best split, where its first row ends, and that row's sum. */
    const best: { cost: number; end: number; sum: number }[] = [];
    best[ratios.length] = { cost: 0, end: ratios.length, sum: 0 };
    for (let i = ratios.length - 1; i >= 0; i--) {
        let sum = 0;
        for (let end = i + 1; end <= Math.min(i + most, ratios.length); end++) {
            sum += ratios[end - 1];
            // Zero at the target, and the same for twice it and half of it.
            const cost = sum / target + target / sum - 2 + best[end].cost;
            if (best[i] === undefined || cost < best[i].cost - TIE) best[i] = { cost, end, sum };
        }
    }
    const shares: RowShare[] = [];
    for (let i = 0; i < ratios.length; i = best[i].end) {
        const { end, sum } = best[i];
        for (let n = i; n < end; n++) shares.push({ share: Number((ratios[n] / Math.max(sum, least)).toFixed(5)), gaps: end - i - 1 });
    }
    return shares;
}
