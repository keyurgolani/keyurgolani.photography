import { photoSizes, type Fit } from '@/components/photoSizes';

/**
 * The photographs a wide window shows whole, beside the words or over them,
 * since filling it would cut most of them away: `tall` ones, up to about 9:10,
 * and panoramas, `wide`, past about 2:1.
 */
export function wholeShape(image: { width: number; height: number }): 'tall' | 'wide' | undefined {
    const shape = image.width / image.height;
    return shape < 0.9 ? 'tall' : shape > 2.1 ? 'wide' : undefined;
}

/**
 * Home's slide fills the viewport (HomeSequence.module.css), so #6's size
 * rule gives a cover crop the wider of the viewport and the photograph at
 * the viewport's height, and a contain one the narrower. Light's and
 * Bright's margin draws the box a few percent smaller, which this leaves out.
 * An upright phone or tablet shows each one whole, across the screen, or as
 * tall as the room above the words, 24rem less than the screen, where that's
 * narrower. A wide window shows wholeShape()'s so too, in the height the menu
 * leaves a tall one, or the words a panorama.
 * A plain module, so the tests and the client slide read the same value.
 */
export function heroSizes(image: { width: number; height: number }, fit: Fit = 'cover'): string {
    const shape = image.width / image.height;
    const upright = shape < 0.8 ? `calc(${Number((100 * shape).toFixed(2))}vh - ${Number((24 * shape).toFixed(2))}rem)` : '100vw';
    const roomRem = { tall: 8, wide: 26 };
    const whole = fit === 'cover' ? wholeShape(image) : undefined;
    const beside = whole ? `(min-width: 60rem) and (min-height: 30.01rem) and (orientation: landscape) min(100vw, calc(${Number((100 * shape).toFixed(2))}vh - ${Number((roomRem[whole] * shape).toFixed(2))}rem)), ` : '';
    return `(max-width: 68.75rem) and (orientation: portrait) ${upright}, ${beside}${photoSizes(image, fit, [{ vw: 100, heightVh: 100 }])}`;
}
