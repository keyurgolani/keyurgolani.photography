/** The four derivative widths every set has, as manifest keys and `/media` file names. */
export const VARIANT_WIDTHS = ['w400', 'w800', 'w1200', 'w1920'] as const;
export type VariantWidth = (typeof VARIANT_WIDTHS)[number];

/**
 * The fifth width, for Home and the photograph page on a large or sharp
 * screen. Only a set built since it was added has it, and only for a source
 * wider than w1920, so every reader takes a set with it or without.
 */
export const WIDE_VARIANT = 'w2560';
export type SetWidth = VariantWidth | typeof WIDE_VARIANT;

/** Something kept for each width of a set. */
export type ByWidth<T> = Record<VariantWidth, T> & { [WIDE_VARIANT]?: T };

/** The widths `variants` has, narrowest first. */
export const widthsOf = (variants: ByWidth<unknown>): readonly SetWidth[] => (variants[WIDE_VARIANT] === undefined ? VARIANT_WIDTHS : [...VARIANT_WIDTHS, WIDE_VARIANT]);

export const VARIANT_FORMATS = ['avif', 'webp'] as const;
export type VariantFormat = (typeof VARIANT_FORMATS)[number];

/** The pixel width each variant targets. Narrower sources are never enlarged. */
export const VARIANT_PIXELS: Record<VariantWidth, number> = { w400: 400, w800: 800, w1200: 1200, w1920: 1920 };

/** One of the four widths' files, `w1200.webp` and the like: all About's portrait has. */
export const VARIANT_FILE_RE = /^w(400|800|1200|1920)\.(avif|webp)$/;

/** The `[variant]` segment of a `/media` URL: one of those, or the fifth width's. */
export const SET_FILE_RE = /^w(400|800|1200|1920|2560)\.(avif|webp)$/;
