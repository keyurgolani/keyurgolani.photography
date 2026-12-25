'use client';

import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { boxOf, copyTone, positionOf, unionOf, type Box } from '../badgePlace';

/** How long a resize or a rotation settles before the tone is measured again. */
export const TONE_SETTLE_MS = 150;

/** Each photograph's tone as last measured in this tab, so a Home come back to paints its first frame in it. */
const measured = new Map<string, string>();

/**
 * Sets the tone, or none, all at once. Enter the series fades for a pointer (CatalogHome.module.css), and through that
 * fade its ground and its words crossed at the same grey, so the words went for a moment. The title never fades.
 */
function turn(root: HTMLElement, tone: string | null) {
  if (root.getAttribute('data-copy-tone') === tone) return;
  const links = [...root.querySelectorAll<HTMLElement>('[data-chrome-region="story"] a')];
  for (const link of links) link.style.transition = 'none';
  if (tone === null) root.removeAttribute('data-copy-tone');
  else root.setAttribute('data-copy-tone', tone);
  // Read, so the new colours are in place before the fade is back.
  for (const link of links) void getComputedStyle(link).backgroundColor;
  for (const link of links) link.style.transition = '';
}

/** Whether a photograph is shown whole, with the mat or the ground under part of the copy, or all of it. */
const isWhole = (image: Element) => image.closest('[data-crop="contain"]') !== null || getComputedStyle(image).objectFit === 'contain';

/** Where the words take the photograph's tone: an upright phone's or tablet's stand on the ground (HomeChrome.module.css). */
const TONED = '(min-width: 68.76rem), (orientation: landscape)';

/**
 * Ends the wait for the first measure (`data-copy-wait` on Home's root). Words already due, and held back by the
 * stylesheet, fade in now; otherwise they come with the rest of the chrome.
 */
function showWords(root: HTMLElement) {
  if (root.getAttribute('data-copy-wait') !== 'on') return;
  if (root.dataset.interfaceState === 'interactive') root.setAttribute('data-copy-wait', 'over');
  else root.removeAttribute('data-copy-wait');
}

/**
 * The tone of the photograph under Home's copy, on Home's root as `data-copy-tone`: measured once the photograph on
 * screen (`photoId`, in the slide stack under `carousel`) has loaded, at each slide change, and again whenever its
 * image loads a new source (a rotation or a wider window picks a larger srcset candidate, M5) or the copy or the
 * window changes size, settled for TONE_SETTLE_MS. Light's and Bright's copy takes a dark scrim over a dark photograph
 * (HomeChrome.module.css; spec §5). Before it's measured, with no copy on the page, or over one shown whole,
 * there's no tone, which is the theme's own scrim. A measure that can't read the image now keeps the tone it has.
 * Until the first measure the words are held back, for 1.2 s at most from when they're due, so a slow device doesn't show
 * them in one shade and then the other. Later slides change under words that are already up.
 * Between a photograph that fills the screen and one shown whole, the words go from its shade to the ground, so there the
 * tone turns halfway through the crossfade, and never shows light words on a pale wall.
 * A newer measure aborts the one before it, and a slide change or Home's going aborts the one in flight, so a stale
 * measure stops fetching and decoding (#209).
 */
export function useCopyTone(carousel: RefObject<HTMLElement | null>, photoId: string | undefined, loaded: boolean) {
  /** The photograph last given a tone, or none, and whether it was shown whole. */
  const last = useRef<{ id?: string; whole: boolean } | null>(null);
  // Coming back, the copy is up from the first frame, and the measure lands a moment later: without the tone it had, the
  // scrim would show in the theme's own and then change. The measure below still has the last word.
  useLayoutEffect(() => {
    const tone = photoId === undefined ? undefined : measured.get(photoId);
    const root = carousel.current?.closest('main');
    const image = photoId === undefined ? null : carousel.current?.querySelector(`[data-photo-id="${CSS.escape(photoId)}"] img`);
    if (tone && root && last.current === null && !(image && isWhole(image)) && !root.hasAttribute('data-copy-tone')) {
      turn(root, tone);
      showWords(root);
    }
  }, [carousel, photoId]);

  // Before the first paint, so words never go once they're up. The stylesheet's own animation ends the wait, whatever
  // happens to the photograph.
  useLayoutEffect(() => {
    const root = carousel.current?.closest('main');
    const story = root?.querySelector('[data-chrome-region="story"]');
    if (!root || !story || root.hasAttribute('data-copy-tone') || !window.matchMedia?.(TONED).matches) return;
    root.setAttribute('data-copy-wait', 'on');
    const ended = (event: Event) => {
      if (event.target === story) root.removeAttribute('data-copy-wait');
    };
    story.addEventListener('animationend', ended);
    return () => {
      story.removeEventListener('animationend', ended);
      root.removeAttribute('data-copy-wait');
    };
  }, [carousel]);

  useEffect(() => {
    const root = carousel.current?.closest('main');
    if (!root) return;
    const image = photoId !== undefined && loaded ? carousel.current?.querySelector<HTMLImageElement>(`[data-photo-id="${CSS.escape(photoId)}"] img`) : null;
    const story = root.querySelector('[data-chrome-region="story"]');
    if (!image || !story) return;
    let current = true;
    // Only the newest measure writes, however the samples resolve (L6).
    let latest = 0;
    let settle: ReturnType<typeof setTimeout> | undefined;
    let pending: AbortController | undefined;
    let halfway: ReturnType<typeof setTimeout> | undefined;
    const give = (tone: string | null) => {
      const before = last.current;
      last.current = { id: photoId, whole: isWhole(image) };
      const crossing = before !== null && before.id !== photoId && before.whole !== last.current.whole;
      const half = crossing ? 500 * parseFloat(getComputedStyle(image.closest('[data-photo-id]')!).transitionDuration) : 0;
      clearTimeout(halfway);
      const now = () => {
        turn(root, tone);
        showWords(root);
      };
      if (half > 1) halfway = setTimeout(now, half);
      else now();
    };
    const measure = () => {
      // copyTone samples as if the photograph covered its box, so one shown whole isn't measured: the theme's own scrim applies, with no tone from a photograph before it.
      if (isWhole(image)) {
        latest++;
        pending?.abort();
        give(null);
        return;
      }
      const boxes = [...story.querySelectorAll(':is(h1, h2, p, a)'), ...root.querySelectorAll('[data-chrome-panel]')].map(boxOf).filter((box): box is Box => box !== null);
      const copy = unionOf(boxes);
      if (!copy) return;
      const run = ++latest;
      pending?.abort();
      pending = new AbortController();
      void copyTone(image, copy, { position: positionOf(getComputedStyle(image).objectPosition), signal: pending.signal }).then((tone) => {
        if (!current || run !== latest || tone === null) return;
        give(tone);
        if (photoId !== undefined) measured.set(photoId, tone);
      });
    };
    const later = () => {
      clearTimeout(settle);
      // A phone turned upright has its words on the ground at once, and an ink for a photograph wouldn't show there.
      if (isWhole(image)) measure();
      else settle = setTimeout(measure, TONE_SETTLE_MS);
    };
    measure();
    image.addEventListener('load', measure);
    window.addEventListener('resize', later);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(later);
    observer?.observe(story);
    return () => {
      current = false;
      pending?.abort();
      clearTimeout(settle);
      clearTimeout(halfway);
      image.removeEventListener('load', measure);
      window.removeEventListener('resize', later);
      observer?.disconnect();
    };
  }, [carousel, photoId, loaded]);

  useEffect(() => {
    const root = carousel.current?.closest('main');
    return () => root?.removeAttribute('data-copy-tone');
  }, [carousel]);
}
