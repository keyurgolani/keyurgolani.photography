import { describe, expect, it } from 'vitest';
import { heroSizes, wholeShape } from '../heroSizes';

// #6's size rule for Home's slide, which fills the viewport: a cover crop needs the wider of the viewport and the
// photograph at the viewport's height, a contain one the narrower. An upright phone or tablet shows each whole, so 100vw, or a tall one
// the width it has in the room above the words.
const UPRIGHT = '(max-width: 68.75rem) and (orientation: portrait) ';
// A wide window shows a tall one and a panorama whole too, in the height that's left them.
const WIDE = '(min-width: 60rem) and (min-height: 30.01rem) and (orientation: landscape) ';

describe('heroSizes', () => {
    it('asks for the photograph at the viewport\'s height wherever the screen is narrower than its shape', () => {
        expect(heroSizes({ width: 2400, height: 1600 })).toBe(UPRIGHT + '100vw, (min-aspect-ratio: 1500/1000) 100vw, 150vh');
        expect(heroSizes({ width: 3000, height: 1000 })).toBe(UPRIGHT + '100vw, ' + WIDE + 'min(100vw, calc(300vh - 78rem)), (min-aspect-ratio: 3000/1000) 100vw, 300vh');
        expect(heroSizes({ width: 1600, height: 2400 })).toBe(UPRIGHT + 'calc(66.67vh - 16rem), ' + WIDE + 'min(100vw, calc(66.67vh - 5.33rem)), (min-aspect-ratio: 667/1000) 100vw, 66.67vh');
    });

    it('takes a tall photograph and a panorama whole on a wide window, and crops the rest', () => {
        const shapes = [0.67, 0.8, 1, 1.25, 1.5, 1.78, 2, 2.35, 4].map((shape) => wholeShape({ width: shape * 1000, height: 1000 }));
        expect(shapes).toEqual(['tall', 'tall', undefined, undefined, undefined, undefined, undefined, 'wide', 'wide']);
    });

    it('caps a contain crop at the viewport\'s height times its shape instead', () => {
        expect(heroSizes({ width: 2400, height: 1600 }, 'contain')).toBe(UPRIGHT + '100vw, (min-aspect-ratio: 1500/1000) 150vh, 100vw');
    });
});
