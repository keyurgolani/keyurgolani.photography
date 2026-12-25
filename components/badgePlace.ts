/**
 * Where Home's portrait lands once the opening is over: small, beside the
 * series title, and never on a photograph shown whole. HeroReveal measures
 * and applies it; this stays pure, so every screen's rule is testable
 * without a browser.
 */

/** A box on screen, as getBoundingClientRect gives it. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Where the portrait lands: px from the viewport's center, and its scale. 'none' has no room for it, so it shrinks away into the title. */
export interface BadgePlace {
  kind: 'beside' | 'above' | 'none';
  dx: number;
  dy: number;
  scale: number;
}

/** What the portrait finds on screen as it lands. */
export interface BadgeRoom {
  view: { width: number; height: number };
  /** ProfilePicture's box, unscaled: square, and this wide. */
  card: number;
  nav: Box | null;
  /** The title's words, not the room it could have, and the line its last one stands on. */
  title: Box;
  baseline: number;
  /** The photograph, where it's shown whole, clear of the title. One that fills the screen has the title on it. */
  photo: Box | null;
}

/** How wide it is: on a screen held upright, where it stands at the right margin, and on a wide one, just after the title. */
const UPRIGHT_SIZE = 88;
const WIDE_SIZE = 120;
/** A low window's is at most this share of its height. */
const MOST_OF_HEIGHT = 0.3;
/** Smaller than this it's a dot, and stays out. */
const LEAST_SIZE = 56;
/** The room it keeps from the title, and from the photograph's mat and the menu. */
const TITLE_GAP = 20;
const EDGE_GAP = 16;
/** ProfilePicture.module.css's frame: v1.1.0's 3394 x 3620 shape, 4 px wider than the card and 2 px over its top. */
const FACE_HEIGHT_PER_WIDTH = 3620 / 3394;

/**
 * The portrait's place, its foot on the title's own line. Where a photograph
 * shown whole leaves less room there, it's smaller, or stands over the title
 * instead, on the ground.
 */
export function badgePlace({ view, card, nav, title, baseline, photo }: BadgeRoom): BadgePlace {
  const upright = view.width < view.height;
  const most = Math.min(upright ? UPRIGHT_SIZE : WIDE_SIZE, MOST_OF_HEIGHT * view.height);
  const menu = (nav?.bottom ?? 0) + EDGE_GAP;
  /** The largest that stands on `foot` between two sides, against the left one or the right one. */
  const fit = (kind: 'beside' | 'above', left: number, right: number, foot: number, atRight: boolean): BadgePlace | null => {
    const inTheWay = photo !== null && photo.top < foot && photo.right > left && photo.left < right;
    // Under the photograph, or to the left of it, whichever leaves it larger.
    const rooms = inTheWay ? [{ ceiling: Math.max(menu, photo.bottom + EDGE_GAP), end: right }, { ceiling: menu, end: photo.left - EDGE_GAP }] : [{ ceiling: menu, end: right }];
    const [{ size, end }] = rooms.map((room) => ({ size: Math.min(most, room.end - left, (foot - room.ceiling) / FACE_HEIGHT_PER_WIDTH), end: room.end })).sort((a, b) => b.size - a.size);
    if (size < LEAST_SIZE) return null;
    const scale = size / (card + 4);
    const x = atRight ? end - size / 2 : left + size / 2;
    // The frame's foot is this far under the card's own middle.
    const y = foot - scale * ((card + 4) * FACE_HEIGHT_PER_WIDTH - card / 2 - 2);
    return { kind, dx: x - view.width / 2, dy: y - view.height / 2, scale };
  };
  const margin = view.width - title.left;
  return (
    fit('beside', title.right + TITLE_GAP, margin, baseline, upright) ??
    fit('above', title.left, margin, title.top - TITLE_GAP, false) ?? { kind: 'none', dx: title.right - view.width / 2, dy: baseline - view.height / 2, scale: 0 }
  );
}

/**
 * The top of Home's copy as a percentage of the scrim's height, from the
 * story's measured title, statement and link: where the themed phone wash
 * holds up to (HomeChrome.module.css, --home-copy-top), so a long title or
 * large text keeps the wash under it. Null with no copy, or no scrim, which
 * leaves the stylesheet's 66%.
 */
export function homeCopyTop(stage: Box, story: Box[]): number | null {
  const height = stage.bottom - stage.top;
  if (height <= 0 || story.length === 0) return null;
  const top = Math.min(...story.map((box) => box.top)) - stage.top;
  return Math.round(Math.min(100, Math.max(0, (top / height) * 100)) * 100) / 100;
}

/**
 * Where Dark's fixed phone wash stops holding its title and its statement over a white photograph, as tops in
 * homeCopyTop()'s percentages of the stage, each with some margin. That wash (HomeChrome.module.css) is set in
 * percentages of the stage: 0.92 at its bottom, 0.28 at 66% up it. CI measured the worst pixel under each line box at
 * 390 x 844 with reduced motion, the title's top 65.69% down and the statement's 75.20%: 4.577 and 4.615:1. Read as the
 * measure reads it, in whole 8-bit pixels, the title holds 4.5:1 from 65.09% down and the statement from 74.50%, so the
 * lines are 65.5 and 74.75, both still above 390 x 844's own tops.
 */
export const DARK_WASH_TITLE_TOP = 65.5;
export const DARK_WASH_STATEMENT_TOP = 74.75;

/**
 * Whether the title's top sits higher on the stage than Dark's fixed phone wash holds it, or the statement's does, as
 * on a short stage (a phone in Safari with its toolbars showing), with reduced motion's hint lifting the copy, or under
 * a one-line title, whose statement sits as high as a longer title's. Dark's wash then follows the copy; otherwise Dark
 * keeps today's. Null is a top that wasn't measured.
 */
export function copyAboveDarkWash(titleTop: number | null, statementTop: number | null): boolean {
  return (titleTop !== null && titleTop < DARK_WASH_TITLE_TOP) || (statementTop !== null && statementTop < DARK_WASH_STATEMENT_TOP);
}

/** Whether Home's chrome scrolls, as large text can make it: then the copy moves under a fixed scrim (M1). */
export function chromeOverflows(scrollHeight: number, clientHeight: number): boolean {
  return scrollHeight > clientHeight + 1;
}

/** The browser's default text size: 1rem at 16px is default text, and more is text the visitor enlarged. */
export const DEFAULT_REM_PX = 16;

/**
 * Whether the visitor enlarged the text, from 1rem in px. Dark's phone wash follows the copy then (spec §10); at
 * default text it follows only where the copy sits above its fixed wash (copyAboveDarkWash()), and is today's elsewhere.
 */
export function textEnlarged(remPx: number): boolean {
  return Number.isFinite(remPx) && remPx > DEFAULT_REM_PX;
}

export const boxOf = (element: Element | null): Box | null => {
  if (!element) return null;
  const { left, top, right, bottom } = element.getBoundingClientRect();
  return right > left && bottom > top ? { left, top, right, bottom } : null;
};

/** Which scrim the copy needs over the photograph under it: the theme's own ('light' in Light and Bright) or a dark one. */
export type CopyTone = 'light' | 'dark';

/**
 * The sample's width: the whole photograph is scaled to this, then the copy's region is read from the small copy, so
 * the crop never meets the image's own pixel density (a srcset candidate's intrinsic size isn't its natural size).
 */
export const TONE_SAMPLE_WIDTH = 256;

/**
 * Light only over a clearly light photograph (#125's design delta, P1): a dark scrim over a light-ish photograph
 * reads as dimming, a light one over a mid-tone photograph reads as fog, so the middle goes dark. The contrast rows
 * take each tone's worst pixel, so the split costs no contrast.
 */
export const TONE_LIGHT_FLOOR = 0.36;

const linear = (channel: number) => {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
/** WCAG relative luminance of an sRGB colour. */
export const luminance = (r: number, g: number, b: number) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);

/**
 * A region's level from its RGBA pixels, as getImageData gives them: the darker of their mean relative luminance and
 * its 25th percentile, so a dark band under a mostly bright region (the title's first line on a horizon) still counts.
 * Null for no pixels.
 */
export function regionLevel(pixels: ArrayLike<number>): number | null {
  const count = Math.floor(pixels.length / 4);
  if (count === 0) return null;
  const levels = new Float64Array(count);
  let sum = 0;
  for (let i = 0; i < count; i += 1) {
    levels[i] = luminance(pixels[i * 4], pixels[i * 4 + 1], pixels[i * 4 + 2]);
    sum += levels[i];
  }
  levels.sort();
  return Math.min(sum / count, levels[Math.floor((count - 1) * 0.25)]);
}

/** 'dark' below TONE_LIGHT_FLOOR, 'light' from it up. */
export function toneFor(level: number): CopyTone {
  return level < TONE_LIGHT_FLOOR ? 'dark' : 'light';
}

/** A rectangle in an image's natural (density-corrected) pixels, as naturalWidth and naturalHeight count them. */
export interface Source {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The part of an image that paints under `region`, for an image drawn into `shown` with `object-fit: cover` at
 * `position` (fractions, as `object-position`'s percentages), in natural pixels, or null where nothing of it does.
 */
export function coverSource(natural: { width: number; height: number }, shown: Box, region: Box, position = { x: 0.5, y: 0.5 }): Source | null {
  const width = shown.right - shown.left;
  const height = shown.bottom - shown.top;
  if (natural.width <= 0 || natural.height <= 0 || width <= 0 || height <= 0) return null;
  const scale = Math.max(width / natural.width, height / natural.height);
  const offsetX = shown.left + (width - natural.width * scale) * position.x;
  const offsetY = shown.top + (height - natural.height * scale) * position.y;
  const left = Math.max(0, (Math.max(region.left, shown.left) - offsetX) / scale);
  const top = Math.max(0, (Math.max(region.top, shown.top) - offsetY) / scale);
  const right = Math.min(natural.width, (Math.min(region.right, shown.right) - offsetX) / scale);
  const bottom = Math.min(natural.height, (Math.min(region.bottom, shown.bottom) - offsetY) / scale);
  return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}

/** The union of boxes, or null for none. */
export const unionOf = (boxes: Box[]): Box | null =>
  boxes.length === 0
    ? null
    : {
        left: Math.min(...boxes.map((box) => box.left)),
        top: Math.min(...boxes.map((box) => box.top)),
        right: Math.max(...boxes.map((box) => box.right)),
        bottom: Math.max(...boxes.map((box) => box.bottom)),
      };

/**
 * Returns the pixels of `source` (natural pixels) of `image`, or null when it can't sample; a throw also means it can't.
 * Once `signal` aborts, the measure is stale: it stops what it's doing and returns null.
 */
export type ToneSampler = (image: HTMLImageElement, source: Source, signal?: AbortSignal) => Promise<ArrayLike<number> | null>;

/** How long the sampler waits for an idle moment before it fetches anyway. */
export const TONE_IDLE_TIMEOUT_MS = 2000;

/** Where the browser can't say when it's idle (WebKit has no requestIdleCallback), how long after the page's load it waits. */
export const TONE_IDLE_FALLBACK_MS = 1000;

/** When the page's load ended, in performance.now() time, or 0 where the browser can't say. */
const pageLoadEnd = () => (performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined)?.loadEventEnd || 0;

/**
 * Resolves once the browser is idle, or after TONE_IDLE_TIMEOUT_MS. Where it can't say, as in WebKit, it waits for
 * the page's load and until TONE_IDLE_FALLBACK_MS after it, so the first sample stays clear of the slide's own load
 * and of LCP; a later slide, long after the load, samples at once.
 */
const idle = () =>
  new Promise<void>((resolve) => {
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(() => resolve(), { timeout: TONE_IDLE_TIMEOUT_MS });
      return;
    }
    const after = (loadEnd: number) => setTimeout(resolve, Math.max(0, loadEnd + TONE_IDLE_FALLBACK_MS - performance.now()));
    if (document.readyState === 'complete') after(pageLoadEnd());
    else window.addEventListener('load', () => after(performance.now()), { once: true });
  });

/**
 * The browser's sampler (H1, v2.0.0 TBT). It never decodes the image on screen: drawing an <img> into a canvas, or
 * createImageBitmap() of one, decodes it whole on the main thread, and the slide is w1920 on a 3x phone under #6's
 * size rule, a long task of about 90 ms at 4x CPU. Once the browser is idle, so after the slide's own load, it fetches
 * the file the slide shows (currentSrc) again, same origin and from the cache only (`only-if-cached`): public /media
 * is immutable for a year (lib/media/handler.ts), so on the site that's a cache hit and no bytes, and a browser with
 * no copy to share, as WebKit's private browsing, skips rather than download the slide again. Any other same-origin
 * file, as a curator's preview's `private, no-store` media, is fetched again (`force-cache`). It decodes that Blob at TONE_SAMPLE_WIDTH, which the
 * browser does off the main thread, from the same pixels the slide shows, so the tone is the one the image itself
 * gave. Home makes no other fetch() of /media, which is how ci/perf/measure.mjs finds it. The whole photograph is
 * scaled, with no crop rectangle, so the file's pixel density can't enter; the region is then read from the small
 * copy, in natural pixels scaled by the same factor. With no createImageBitmap, no same-origin currentSrc, a fetch or
 * decode that fails, or a decode that ignored the resize, it skips (null), and the theme keeps its own scrim. A measure
 * aborted by `signal` fetches nothing once the browser is idle, stops a fetch it started, and decodes and reads nothing
 * more (null).
 */
export const canvasSampler: ToneSampler = async (image, source, signal) => {
  const url = image.currentSrc;
  if (!url || typeof createImageBitmap !== 'function' || typeof fetch !== 'function') return null;
  if (new URL(url, document.baseURI).origin !== window.location.origin) return null;
  const width = TONE_SAMPLE_WIDTH;
  const height = Math.max(1, Math.round((width * image.naturalHeight) / image.naturalWidth));
  const k = width / image.naturalWidth;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  await idle();
  if (signal?.aborted) return null;
  let bitmap: ImageBitmap;
  try {
    // Public /media is immutable for a year, so it's read from the cache only: a browser with no copy to share, as
    // WebKit's private browsing, rejects with no request and the tone skips, so it never downloads the slide again.
    // Any other same-origin file, as a curator's preview's media, served `private, no-store` under its own path, is
    // fetched again. Keyed on the file, not the page: shipped visitor code never names the preview's routes (#16).
    const cache = new URL(url, document.baseURI).pathname.startsWith('/media/') ? 'only-if-cached' : 'force-cache';
    const response = await fetch(url, { cache, mode: 'same-origin', credentials: 'same-origin', priority: 'low', signal });
    if (!response.ok || signal?.aborted) return null;
    bitmap = await createImageBitmap(await response.blob(), { resizeWidth: width, resizeHeight: height, resizeQuality: 'low' });
  } catch {
    return null;
  }
  // A browser that ignored the resize gives the file's own size, and drawing that at 0, 0 would read its corner. An
  // aborted measure reads nothing either.
  if (signal?.aborted || bitmap.width !== width || bitmap.height !== height) {
    bitmap.close();
    return null;
  }
  try {
    context.drawImage(bitmap, 0, 0);
  } finally {
    bitmap.close();
  }
  const x = Math.min(width - 1, Math.floor(source.x * k));
  const y = Math.min(height - 1, Math.floor(source.y * k));
  const w = Math.max(1, Math.min(width - x, Math.ceil(source.width * k)));
  const h = Math.max(1, Math.min(height - y, Math.ceil(source.height * k)));
  return context.getImageData(x, y, w, h).data;
};

/** `object-position` as fractions; anything but two percentages is the centre. */
export const positionOf = (value: string) => {
  const [x, y] = value.split(/\s+/).map((part) => (part.endsWith('%') ? parseFloat(part) / 100 : Number.NaN));
  return { x: Number.isFinite(x) ? x : 0.5, y: Number.isFinite(y) ? y : 0.5 };
};

/**
 * The tone of the photograph under Home's copy: `image` (decoded, as it's drawn now, its box and crop) sampled over
 * `copy`, the union of the story's boxes and the title's panel.
 * - Null when it can't measure now (the image not in, as mid-swap to a larger srcset candidate, or not under the
 *   copy), so the caller keeps what it has and measures again when the image loads (M5).
 * - 'light', the theme's own scrim, when it can't measure at all: no canvas, no createImageBitmap, no currentSrc,
 *   or a fetch or decode that fails (canvasSampler()). Home's media is same-origin; media moved to another origin
 *   would leave the tone 'light' until the sampler fetched it with CORS.
 * - Null, too, once `signal` aborts: a newer measure has started, or Home moved on, so this one is stale.
 */
export async function copyTone(image: HTMLImageElement, copy: Box, { sample = canvasSampler, position = { x: 0.5, y: 0.5 }, signal }: { sample?: ToneSampler; position?: { x: number; y: number }; signal?: AbortSignal } = {}): Promise<CopyTone | null> {
  if (!image.complete || image.naturalWidth === 0 || image.naturalHeight === 0) return null;
  try {
    await image.decode?.();
  } catch {
    return null;
  }
  const shown = boxOf(image);
  const source = shown && coverSource({ width: image.naturalWidth, height: image.naturalHeight }, shown, copy, position);
  if (!source || signal?.aborted) return null;
  try {
    const pixels = await sample(image, source, signal);
    if (signal?.aborted) return null;
    const level = pixels ? regionLevel(pixels) : null;
    return level === null ? 'light' : toneFor(level);
  } catch {
    return signal?.aborted ? null : 'light';
  }
}
