// @vitest-environment node
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { drawShareCard } from '../shareCard';
import { parseShareFile, shareFile, shareFrameOf } from '../shareFrame';

describe('shareFrameOf', () => {
    it.each([
        ['a 3:2 landscape', { width: 3000, height: 2000 }, '50-50'],
        ['a preview-shaped photograph', { width: 1910, height: 1000 }, '50-50'],
        ['an upright', { width: 1600, height: 2000 }, 'whole'],
        ['a square', { width: 2000, height: 2000 }, 'whole'],
        ['a wide panorama', { width: 6000, height: 1500 }, 'whole'],
    ])('with no focal point, frames %s so that no more than a third is cut', (_name, size, frame) => {
        expect(shareFrameOf(size, null)).toBe(frame);
    });

    it('crops round an authored focal point, whatever the shape, and never crops a photograph authored whole', () => {
        expect(shareFrameOf({ width: 1600, height: 2000 }, { x: 0.5, y: 0.123 })).toBe('50-12');
        expect(shareFrameOf({ width: 3000, height: 2000 }, { x: 0.5, y: 0.5 }, 'contain')).toBe('whole');
    });

    it('reads back the file names it writes, and nothing else', () => {
        for (const frame of ['whole', '0-100', '50-12'] as const) expect(parseShareFile(shareFile(frame))).toBe(frame);
        for (const name of ['w1200.webp', 'share1-050-1.jpg', 'share1-1.jpg', 'share1-whole.jpg/..', 'xshare1-whole.jpg']) expect(parseShareFile(name)).toBeNull();
    });
});

describe('drawShareCard', () => {
    /** An upright: red above, blue below. */
    const upright = async () => {
        const half = (background: string) => sharp({ create: { width: 800, height: 500, channels: 3, background } }).png().toBuffer();
        return sharp({ create: { width: 800, height: 1000, channels: 3, background: '#000' } })
            .composite([{ input: await half('#f00'), left: 0, top: 0 }, { input: await half('#00f'), left: 0, top: 500 }])
            .withExif({ IFD0: { Copyright: 'someone' } })
            .webp()
            .toBuffer();
    };
    const at = async (card: Buffer, left: number, top: number) => [...(await sharp(card).extract({ left, top, width: 1, height: 1 }).raw().toBuffer())];

    it('crops where the focal point says', async () => {
        const source = await upright();
        const [top, foot] = [await drawShareCard(source, '50-0'), await drawShareCard(source, '50-100')];
        expect((await at(top, 600, 315))[0]).toBeGreaterThan(200);
        expect((await at(foot, 600, 315))[2]).toBeGreaterThan(200);
    });

    it('shows a whole photograph on the dark ground, top to foot, and keeps no metadata', async () => {
        const card = await drawShareCard(await upright(), 'whole');
        expect((await at(card, 600, 5))[0]).toBeGreaterThan(200);
        expect((await at(card, 600, 624))[2]).toBeGreaterThan(200);
        expect(Math.max(...(await at(card, 20, 315)))).toBeLessThan(20);
        const { width, height, exif } = await sharp(card).metadata();
        expect([width, height, exif]).toEqual([1200, 630, undefined]);
    });
});
