import { photoSizes, type Fit } from '@/components/photoSizes';

/**
 * Home's slide fills the viewport (HomeSequence.module.css), so #6's size
 * rule gives a cover crop the wider of the viewport and the photograph at
 * the viewport's height, and a contain one the narrower. Light's and
 * Bright's margin draws the box a few percent smaller, which this leaves out.
 * An upright phone or tablet shows each one whole, across the screen, or as
 * tall as the room above the words, 24rem less than the screen, where that's
 * narrower.
 * A plain module, so the tests and the client slide read the same value.
 */
export function heroSizes(image: { width: number; height: number }, fit: Fit = 'cover'): string {
    const shape = image.width / image.height;
    const upright = shape < 0.8 ? `calc(${Number((100 * shape).toFixed(2))}vh - ${Number((24 * shape).toFixed(2))}rem)` : '100vw';
    return `(max-width: 68.75rem) and (orientation: portrait) ${upright}, ${photoSizes(image, fit, [{ vw: 100, heightVh: 100 }])}`;
}
