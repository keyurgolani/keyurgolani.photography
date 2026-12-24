'use client';

import { useEffect, useLayoutEffect, type RefObject } from 'react';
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

/**
 * The tone of the photograph under Home's copy, on Home's root as `data-copy-tone`: measured once the photograph on
 * screen (`photoId`, in the slide stack under `carousel`) has loaded, at each slide change, and again whenever its
 * image loads a new source (a rotation or a wider window picks a larger srcset candidate, M5) or the copy or the
 * window changes size, settled for TONE_SETTLE_MS. Light's and Bright's copy takes a dark scrim over a dark photograph
 * (HomeChrome.module.css; spec §5). Before it's measured, with no copy on the page, or over a contain photograph (#4),
 * there's no tone, which is the theme's own scrim. A measure that can't read the image now keeps the tone it has.
 * A newer measure aborts the one before it, and a slide change or Home's going aborts the one in flight, so a stale
 * measure stops fetching and decoding (#209).
 */
export function useCopyTone(carousel: RefObject<HTMLElement | null>, photoId: string | undefined, loaded: boolean) {
  // Coming back, the copy is up from the first frame, and the measure lands a moment later: without the tone it had, the
  // scrim would show in the theme's own and then change. The measure below still has the last word.
  useLayoutEffect(() => {
    const tone = photoId === undefined ? undefined : measured.get(photoId);
    const root = carousel.current?.closest('main');
    if (tone && root && !root.hasAttribute('data-copy-tone')) turn(root, tone);
  }, [carousel, photoId]);

  useEffect(() => {
    const root = carousel.current?.closest('main');
    if (!root) return;
    const image = photoId !== undefined && loaded ? carousel.current?.querySelector<HTMLImageElement>(`[data-photo-id="${CSS.escape(photoId)}"] img`) : null;
    const story = root.querySelector('[data-chrome-region="story"]');
    if (!image || !story) return;
    // A contain photograph leaves the mat under part of the copy, and copyTone samples as if the photograph covered its
    // box, so it isn't measured: the theme's own scrim applies, with no tone from a photograph before it.
    if (image.closest('[data-crop="contain"]')) {
      turn(root, null);
      return;
    }
    let current = true;
    // Only the newest measure writes, however the samples resolve (L6).
    let latest = 0;
    let settle: ReturnType<typeof setTimeout> | undefined;
    let pending: AbortController | undefined;
    const measure = () => {
      const boxes = [...story.querySelectorAll(':is(h1, h2, p, a)'), ...root.querySelectorAll('[data-chrome-panel]')].map(boxOf).filter((box): box is Box => box !== null);
      const copy = unionOf(boxes);
      if (!copy) return;
      const run = ++latest;
      pending?.abort();
      pending = new AbortController();
      void copyTone(image, copy, { position: positionOf(getComputedStyle(image).objectPosition), signal: pending.signal }).then((tone) => {
        if (!current || run !== latest || tone === null) return;
        turn(root, tone);
        if (photoId !== undefined) measured.set(photoId, tone);
      });
    };
    const later = () => {
      clearTimeout(settle);
      settle = setTimeout(measure, TONE_SETTLE_MS);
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
