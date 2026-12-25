import { describe, expect, it } from 'vitest';
import { NARROW_ROWS, rowsOf, WIDE_ROWS } from '../rows';

/** How many photographs each row holds. */
function counts(ratios: number[], rule = WIDE_ROWS): number[] {
    const rows: number[] = [];
    const shares = rowsOf(ratios, rule);
    for (let i = 0; i < shares.length; i += shares[i].gaps + 1) rows.push(shares[i].gaps + 1);
    return rows;
}
const land = (n: number) => Array<number>(n).fill(3 / 2);
const up = (n: number) => Array<number>(n).fill(2 / 3);

describe('the sequence\'s rows', () => {
    it('hold about three landscapes on a wide screen and two on a narrow one, and never leave the last one alone', () => {
        expect(counts(land(9))).toEqual([3, 3, 3]);
        expect(counts(land(4), NARROW_ROWS)).toEqual([2, 2]);
        for (let n = 2; n <= 40; n++) {
            expect(Math.min(...counts(land(n))), `${n} landscapes`).toBeGreaterThan(1);
            expect(Math.max(...counts(land(n))), `${n} landscapes`).toBeLessThanOrEqual(WIDE_ROWS.most);
        }
    });

    it('fill the width, each photograph by its shape, so a row is one height', () => {
        const ratios = [3 / 2, 2 / 3, 1, 16 / 9, 3 / 2, 3 / 2, 2 / 3];
        const shares = rowsOf(ratios, WIDE_ROWS);
        expect(shares).toHaveLength(ratios.length);
        for (let i = 0; i < shares.length; i += shares[i].gaps + 1) {
            const row = shares.slice(i, i + shares[i].gaps + 1);
            expect(row.reduce((sum, { share }) => sum + share, 0)).toBeCloseTo(1, 3);
            const heights = row.map(({ share }, n) => share / ratios[i + n]);
            for (const height of heights) expect(height).toBeCloseTo(heights[0], 4);
        }
    });

    it('hold no more than the most, however narrow the photographs', () => {
        expect(counts(up(10))).toEqual([3, 3, 4]);
        expect(counts(up(6), NARROW_ROWS)).toEqual([3, 3]);
    });

    it('keep one photograph alone on the screen', () => {
        expect(rowsOf([3 / 2], WIDE_ROWS)).toEqual([{ share: 0.75, gaps: 0 }]);
        expect(rowsOf([2 / 3], NARROW_ROWS)).toEqual([{ share: 0.51282, gaps: 0 }]);
        expect(rowsOf([], WIDE_ROWS)).toEqual([]);
    });

    it('put the larger row first where two splits are as good', () => {
        expect(counts(land(7))).toEqual([3, 4]);
    });
});
