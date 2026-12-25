import { describe, expect, it } from 'vitest';
import { coverSizes, entrySizes, nextSizes, SLOT_RATIO, TALL_SLOT_RATIO } from '../seriesCopy';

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
    it('asks for its frame\'s width, a quarter, a third or half of the window less its gutters and gaps, and the column on a phone', () => {
        const frame = '(min-width: 64rem) calc(25vw - 2rem), (min-width: 40rem) calc(33vw - 1.25rem), (min-width: 30rem) calc(50vw - 1.25rem), calc(100vw - 2rem)';
        expect(entrySizes({ width: 2400, height: 1600 }, SLOT_RATIO)).toBe(frame);
        // Wider than the frame, it still fills the width.
        expect(entrySizes({ width: 3000, height: 1000 }, SLOT_RATIO)).toBe(frame);
        expect(entrySizes(null, SLOT_RATIO)).toBe(frame);
    });

    it('asks for less for an upright one, by how much of its frame it fills, but the column on a phone, where its frame is its own shape', () => {
        expect(entrySizes({ width: 1000, height: 1000 }, SLOT_RATIO)).toBe(
            '(min-width: 64rem) calc(16.67vw - 1.33rem), (min-width: 40rem) calc(22vw - 0.83rem), (min-width: 30rem) calc(33.33vw - 0.83rem), calc(100vw - 2rem)',
        );
        expect(entrySizes({ width: 800, height: 1000 }, TALL_SLOT_RATIO)).toBe(entrySizes(null, TALL_SLOT_RATIO));
    });
});

describe('the next series\' cover\'s sizes', () => {
    it('asks for the column on a phone, and past it for no more than the photograph at 60vh', () => {
        expect(nextSizes({ width: 2400, height: 1600 })).toBe('(max-width: 27.99rem) calc(100vw - 2rem), min(clamp(26rem, 33vw, 64rem), 90vh)');
        expect(nextSizes({ width: 1600, height: 2400 })).toBe('(max-width: 27.99rem) calc(100vw - 2rem), min(clamp(26rem, 33vw, 64rem), 40vh)');
    });
});
