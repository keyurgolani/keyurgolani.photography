'use client';

import { useEffect, type RefObject } from 'react';
import { RETURN_SLOW, isPinched } from './swipe';
import { CURRENT_SELECTOR, zoomAt } from './useDoubleTap';
import { STAGE_SELECTOR } from './useSwipe';
import { matOf } from './zoomGrow';

/** Fingers this many times as far apart as they landed are Zoom, and closed by as much, back out. Less goes back. */
export const PINCH_ZOOMS = 1.15;
/**
 * How many times larger Zoom makes the photograph, about, which is as far as it follows the fingers: twice, and on an
 * upright phone until it fills the height, up to four times (StoryViewer.module.css, whose --viewer-phone-stage is that
 * layout's alone). Zoomed, how many times its fitted size it is.
 */
function pinchLimit(stage: HTMLElement, zoomed: boolean): number {
    const box = stage.querySelector(CURRENT_SELECTOR)?.getBoundingClientRect();
    if (!box?.height) return 2;
    const upright = getComputedStyle(stage).getPropertyValue('--viewer-phone-stage') !== '';
    return Math.min(4, Math.max(2, zoomed ? box.width / stage.clientWidth : upright ? stage.clientHeight / box.height : 2));
}
const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)';

/** What the pinch reads from the shell as it goes, kept current there. */
export interface PinchShell {
    /** Whether there's a photograph to zoom, with no move on its way. */
    ready(): boolean;
    /** False under reduced motion: nothing follows the fingers, and Zoom is at the lift. */
    motion: boolean;
    toggle(): void;
}

interface Point {
    x: number;
    y: number;
}

interface Pinch {
    /** How far apart the fingers landed, and the point between them. */
    gap: number;
    from: Point;
    /** How much further apart they are now, within what this pinch can do, and the point between them. */
    ratio: number;
    limit: number;
    at: Point;
    zoomed: boolean;
    /** Whether it's the Viewer's: at once unzoomed, and zoomed once the fingers close. */
    claimed: boolean;
    held: { stage: HTMLElement; box: HTMLElement; image: HTMLElement } | null;
}

/** How far apart the event's two fingers are, and the point between them. */
function spreadOf({ touches: [a, b] }: TouchEvent): { gap: number; at: Point } {
    return { gap: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), at: { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 } };
}

/**
 * Two fingers spreading on the photograph are Zoom, at the place between them, as in a phone's own photo viewer: the
 * photograph follows them, and goes on to its zoomed size when they lift. Closing them on the zoomed one goes back.
 *
 * Both fingers have to be on the stage. Anywhere else, on the zoomed photograph once more, and on a page already
 * pinched, a pinch is the browser's, which enlarges the whole page: that is never turned off. It reads touch events,
 * since cancelling their moves is what keeps the browser from taking the pinch.
 */
export function usePinchZoom(rootRef: RefObject<HTMLElement | null>, shellRef: RefObject<PinchShell>): void {
    useEffect(() => {
        const root = rootRef.current;
        if (root === null) return;
        let pinch: Pinch | null = null;

        const follow = (now: Pinch) => {
            if (now.held === null) {
                const stage = root.querySelector<HTMLElement>(STAGE_SELECTOR);
                const box = stage?.querySelector<HTMLElement>(CURRENT_SELECTOR);
                const image = box?.querySelector('img');
                if (!stage || !box || !image) return;
                now.held = { stage, box, image };
                const { left, top } = image.getBoundingClientRect();
                image.style.transformOrigin = `${now.from.x - left}px ${now.from.y - top}px`;
                // The mat goes with it (zoomGrow), and the stage holds it in, over the bar and the words.
                const mat = matOf(image);
                if (mat !== 'none') Object.assign(image.style, { boxShadow: mat });
                box.style.boxShadow = 'none';
                stage.style.overflowY = now.zoomed ? '' : 'clip';
            }
            now.held.image.style.transform = `translate(${now.at.x - now.from.x}px, ${now.at.y - now.from.y}px) scale(${now.ratio})`;
        };
        const letGo = ({ box, image }: NonNullable<Pinch['held']>) => {
            box.style.boxShadow = '';
            Object.assign(image.style, { transform: '', transformOrigin: '', boxShadow: '' });
        };
        /** Back to its place from where the fingers left it. */
        const back = () => {
            const held = pinch?.held ?? null;
            pinch = null;
            if (held === null) return;
            const { stage, image } = held;
            const { transform, transformOrigin } = image.style;
            letGo(held);
            const landed = () => {
                if (pinch === null) stage.style.overflowY = '';
            };
            if (typeof image.animate !== 'function') return landed();
            image.animate([{ transform, transformOrigin }, { transform: 'none', transformOrigin }], { duration: RETURN_SLOW, easing: EASE }).onfinish = landed;
        };
        const onStart = (event: TouchEvent) => {
            if (event.touches.length !== 2) return back();
            const stage = root.querySelector<HTMLElement>(STAGE_SELECTOR);
            const both = [...event.touches].every(({ target }) => target instanceof Node && stage?.contains(target));
            if (!both || stage === null || !shellRef.current.ready() || isPinched(window.visualViewport?.scale)) return;
            const { gap, at } = spreadOf(event);
            const zoomed = stage.hasAttribute('data-zoomed');
            if (gap > 0) pinch = { gap, from: at, ratio: 1, limit: pinchLimit(stage, zoomed), at, zoomed, claimed: !zoomed, held: null };
        };
        const onMove = (event: TouchEvent) => {
            if (pinch === null || event.touches.length !== 2) return;
            const { gap, at } = spreadOf(event);
            pinch.claimed ||= gap < pinch.gap;
            // The browser has it already, or it's a spread on the zoomed photograph, which is the page's.
            if (!pinch.claimed || !event.cancelable) return back();
            event.preventDefault();
            pinch.at = at;
            pinch.ratio = Math.min(Math.max(gap / pinch.gap, pinch.zoomed ? 1 / pinch.limit : 1), pinch.zoomed ? 1 : pinch.limit);
            if (shellRef.current.motion) follow(pinch);
        };
        const onEnd = () => {
            if (pinch === null) return;
            const { ratio, zoomed, at, from, held } = pinch;
            if (!(zoomed ? ratio <= 1 / PINCH_ZOOMS : ratio >= PINCH_ZOOMS) || !shellRef.current.ready()) return back();
            pinch = null;
            // Zoom goes on from where the photograph is now (zoomGrow), which it reads before this lets go.
            zoomAt(root, () => shellRef.current.toggle(), at, from);
            if (held !== null) letGo(held);
        };
        root.addEventListener('touchstart', onStart, { passive: true });
        root.addEventListener('touchmove', onMove, { passive: false });
        root.addEventListener('touchend', onEnd);
        root.addEventListener('touchcancel', back);
        return () => {
            root.removeEventListener('touchstart', onStart);
            root.removeEventListener('touchmove', onMove);
            root.removeEventListener('touchend', onEnd);
            root.removeEventListener('touchcancel', back);
        };
    }, [rootRef, shellRef]);
}
