import { mediaUrl, type AssetRef } from './url';

/**
 * How a photograph sits in the 1200 by 630 picture a link preview shows.
 * Large previews cut anything else to that shape through its middle, which
 * left an upright portrait without its head. Pure: the projections name the
 * picture here, and lib/media/shareCard.ts draws it from a published file.
 */

export const SHARE_SIZE = { width: 1200, height: 630 } as const;

/** `whole`, or the crop's place as whole percentages, across then down, as `object-position` reads them. */
export type ShareFrame = 'whole' | `${number}-${number}`;

/** The least of a photograph a crop nobody placed may keep. */
const KEPT = 2 / 3;

/**
 * The frame for a photograph of this size. An authored `contain` is whole.
 * An authored focal point (0 to 1) places the crop. Without one, a crop
 * through the middle that keeps two thirds of the photograph is used, as
 * for a 3:2 landscape, and any other shape is shown whole on the dark
 * ground, so a head or a foot is never lost by a guess.
 */
export function shareFrameOf(photo: { width: number; height: number }, focalPoint: { x: number; y: number } | null, crop?: string): ShareFrame {
    if (crop === 'contain') return 'whole';
    if (focalPoint) return `${Math.round(focalPoint.x * 100)}-${Math.round(focalPoint.y * 100)}`;
    const shape = photo.width / photo.height / (SHARE_SIZE.width / SHARE_SIZE.height);
    return Math.min(shape, 1 / shape) >= KEPT ? '50-50' : 'whole';
}

/** The picture's file name. The 1 is its recipe: these URLs are immutable, so raise it when the drawing changes. */
export const shareFile = (frame: ShareFrame) => `share1-${frame}.jpg`;

const SHARE_FILE_RE = /^share1-(whole|(?:0|[1-9]\d?|100)-(?:0|[1-9]\d?|100))\.jpg$/;

/** The frame a file name asks for, or null when it isn't a share picture's. */
export const parseShareFile = (name: string) => (SHARE_FILE_RE.exec(name)?.[1] ?? null) as ShareFrame | null;

/** The picture's URL, beside the photograph's variants, so whatever closes the set closes it too. */
export const shareUrl = (ref: AssetRef, frame: ShareFrame) => mediaUrl(ref, 'w1920', 'webp').replace('w1920.webp', shareFile(frame));
