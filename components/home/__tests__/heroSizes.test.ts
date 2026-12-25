import { describe, expect, it } from 'vitest';
import { heroSizes } from '../heroSizes';

// #6's size rule for Home's slide, which fills the viewport: a cover crop needs the wider of the viewport and the
// photograph at the viewport's height, a contain one the narrower. An upright phone or tablet shows each whole, so 100vw, or a tall one
// the width it has in the room above the words.
const UPRIGHT = '(max-width: 68.75rem) and (orientation: portrait) ';

describe('heroSizes', () => {
    it('asks for the photograph at the viewport\'s height wherever the screen is narrower than its shape', () => {
        expect(heroSizes({ width: 2400, height: 1600 })).toBe(UPRIGHT + '100vw, (min-aspect-ratio: 1500/1000) 100vw, 150vh');
        expect(heroSizes({ width: 3000, height: 1000 })).toBe(UPRIGHT + '100vw, (min-aspect-ratio: 3000/1000) 100vw, 300vh');
        expect(heroSizes({ width: 1600, height: 2400 })).toBe(UPRIGHT + 'calc(66.67vh - 16rem), (min-aspect-ratio: 667/1000) 100vw, 66.67vh');
    });

    it('caps a contain crop at the viewport\'s height times its shape instead', () => {
        expect(heroSizes({ width: 2400, height: 1600 }, 'contain')).toBe(UPRIGHT + '100vw, (min-aspect-ratio: 1500/1000) 150vh, 100vw');
    });
});
