import { describe, expect, it } from 'vitest';
import { coverSizes, entrySizes, nextSizes } from '../seriesCopy';

// The series cover is drawn at its own shape, at most 82svh tall, beside the words on a wide or a low, wide screen (62vw at
// most) and under the title in the column elsewhere: the window less its two gutters, clamp(1rem, 3.3vw, 3rem) each
// (styles/tokens.css). #6's size rule then asks for the narrower of that and the photograph at 82vh, the same rule Work's
// covers and Home's slide take.
/** Beside the words: 62vw, or the photograph at 75vh on a wide screen and 67vh on a low one. */
const beside = (wide: [string, string], low: [string, string]) =>
    ([['(min-width: 64rem)', wide], ['(min-width: 35rem) and (max-height: 30rem)', low]] as const).map(([media, [aspect, atHeight]]) => `${media} and (min-aspect-ratio: ${aspect}) ${atHeight}, ${media} 62vw, `).join('');

describe('the series cover\'s sizes', () => {
    it('takes the gutters off the column, 2rem on a phone and 6.6vw past 485 px, and the 82vh cap where it binds', () => {
        expect(coverSizes({ width: 2400, height: 1600 })).toBe(
            beside(['1815/1000', '112.5vh'], ['1621/1000', '100.5vh']) + '(min-width: 485px) and (min-aspect-ratio: 1317/1000) 123vh, (min-width: 485px) 93.4vw, (min-aspect-ratio: 1230/1000) 123vh, calc(100vw - 2rem)',
        );
        expect(coverSizes({ width: 1600, height: 2400 })).toBe(
            beside(['806/1000', '50vh'], ['720/1000', '44.67vh']) + '(min-width: 485px) and (min-aspect-ratio: 585/1000) 54.67vh, (min-width: 485px) 93.4vw, (min-aspect-ratio: 547/1000) 54.67vh, calc(100vw - 2rem)',
        );
    });
});

describe('a sequence thumbnail\'s sizes', () => {
    it('asks for its share of its row less that of the gaps, half the window where two stand side by side, and the column on a phone', () => {
        expect(entrySizes({ narrow: { share: 0.5, gaps: 1 }, wide: { share: 0.33333, gaps: 2 } })).toBe(
            '(min-width: 64rem) calc((max(93.4vw, 100vw - 6rem) - 2.5rem) * 0.33333), (min-width: 40rem) calc((93.4vw - 0.75rem) * 0.5), (min-width: 30rem) calc(50vw - 1.25rem), calc(100vw - 2rem)',
        );
    });

    it('has no gap to take off for one alone in its row', () => {
        expect(entrySizes({ narrow: { share: 1, gaps: 0 }, wide: { share: 0.625, gaps: 0 } })).toBe('(min-width: 64rem) calc(max(93.4vw, 100vw - 6rem) * 0.625), (min-width: 40rem) calc(93.4vw * 1), (min-width: 30rem) calc(50vw - 1.25rem), calc(100vw - 2rem)');
    });
});

describe('the next series\' cover\'s sizes', () => {
    it('asks for the column on a phone, and past it for no more than the photograph at 60vh', () => {
        expect(nextSizes({ width: 2400, height: 1600 })).toBe('(max-width: 27.99rem) calc(100vw - 2rem), min(clamp(26rem, 33vw, 64rem), 90vh)');
        expect(nextSizes({ width: 1600, height: 2400 })).toBe('(max-width: 27.99rem) calc(100vw - 2rem), min(clamp(26rem, 33vw, 64rem), 40vh)');
    });
});
