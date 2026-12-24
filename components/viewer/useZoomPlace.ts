'use client';

import { useLayoutEffect, type RefObject } from 'react';
import { CURRENT_SELECTOR } from './useDoubleTap';
import { STAGE_SELECTOR } from './useSwipe';

/**
 * Keeps the place the visitor is looking at in the middle of the zoomed stage when that changes size: a phone turned,
 * or the window resized. The browser keeps the scroll from the top left corner, which shows another part.
 *
 * The place is a share of the photograph each way, taken from every scroll of the visitor's. Putting it back can stop
 * short, at the photograph's edge, and is no scroll of theirs, so turning back finds the same place again.
 *
 * `photo` is anything that changes when the photograph may be a new element.
 */
export function useZoomPlace(rootRef: RefObject<HTMLElement | null>, zoomed: boolean, photo: unknown): void {
    useLayoutEffect(() => {
        const stage = zoomed ? rootRef.current?.querySelector<HTMLElement>(`${STAGE_SELECTOR}[data-zoomed]`) : null;
        const photograph = stage?.querySelector<HTMLElement>(CURRENT_SELECTOR);
        if (!stage || !photograph || typeof ResizeObserver === 'undefined') return;

        /** The photograph's box, and the middle of the stage on it, in px. */
        const measure = () => {
            const [around, box] = [stage.getBoundingClientRect(), photograph.getBoundingClientRect()];
            return { box, x: around.left + stage.clientWidth / 2 - box.left, y: around.top + stage.clientHeight / 2 - box.top };
        };
        const sizes = () => [stage.clientWidth, stage.clientHeight, photograph.offsetWidth].join();
        const placeNow = () => {
            const { box, x, y } = measure();
            return { x: x / box.width, y: y / box.height };
        };
        let place = placeNow();
        let measured = sizes();
        /** Where putting the place back left the stage, whose scroll event comes later. */
        let own: { left: number; top: number } | null = null;

        const onScroll = () => {
            // The browser's own, as the size changed: the observer below hasn't put the place back yet.
            if (sizes() !== measured) return;
            if (own !== null && own.left === stage.scrollLeft && own.top === stage.scrollTop) return;
            own = null;
            place = placeNow();
        };
        const observer = new ResizeObserver(() => {
            const now = sizes();
            if (now === measured) return;
            measured = now;
            const { box, x, y } = measure();
            stage.scrollLeft += place.x * box.width - x;
            stage.scrollTop += place.y * box.height - y;
            own = { left: stage.scrollLeft, top: stage.scrollTop };
            // Turned, it may have more to either side than it did, or nothing now (ViewerShell).
            stage.toggleAttribute('data-narrow', stage.scrollWidth - stage.clientWidth <= 1);
        });
        observer.observe(stage);
        observer.observe(photograph);
        stage.addEventListener('scroll', onScroll, { passive: true });
        return () => {
            observer.disconnect();
            stage.removeEventListener('scroll', onScroll);
        };
    }, [rootRef, zoomed, photo]);
}
