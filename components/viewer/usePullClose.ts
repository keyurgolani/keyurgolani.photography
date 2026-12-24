'use client';

import { useEffect, type RefObject } from 'react';
import { ownTouch } from './ownTouch';
import { CLAIM_SLOP, FLICK_SPEED, POINTER_STOPPED, RETURN_SLOW, SWIPE_DISTANCE, keepSamples, releaseVelocity, type Sample } from './swipe';
import { CURRENT_SELECTOR } from './useDoubleTap';
import { STAGE_SELECTOR } from './useSwipe';

/** A pull down this far, in CSS px, closes when it lifts. A flick down needs only a swipe's travel. */
export const PULL_DISTANCE = 120;
/** What stands round the photograph, which fades as the photograph is pulled away from it. */
const AROUND = 'header, [data-viewer-step], [data-viewer-reading]';
const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)';

/** What the pull reads from the shell as it goes, kept current there. */
export interface PullShell {
    /** Whether a pull can close now: not zoomed, with no move on its way. */
    ready(): boolean;
    /** False under reduced motion: nothing follows the finger. */
    motion: boolean;
    close(): void;
}

interface Pull {
    id: number;
    x: number;
    y: number;
    /** Where the finger was when the pull was claimed, null before that. */
    from: { x: number; y: number } | null;
    samples: readonly Sample[];
}

/**
 * Pulling the photograph down closes the modal, as phones' own photo viewers do: it comes with the finger while what's
 * round it fades, and let go past PULL_DISTANCE, or flicked, it goes on from there to its place in the series
 * (openFrom's returnTo). Let go sooner, or flicked back up, it goes back. Close does the same with one tap.
 *
 * One finger, on the stage, with the modal at its top, where a drag down has nothing to scroll: anywhere else it's the
 * browser's scroll, and on a control there it's the control's (ownTouch). A drag more across than down is the swipe's (useSwipe). It reads touch events, since cancelling
 * their moves is what keeps the browser from taking the drag for a scroll of its own. `active` in the modal only.
 */
export function usePullClose(rootRef: RefObject<HTMLElement | null>, shellRef: RefObject<PullShell>, active: boolean): void {
    useEffect(() => {
        const root = rootRef.current;
        if (root === null || !active) return;
        let pull: Pull | null = null;
        let held: { stage: HTMLElement; print: HTMLElement; around: HTMLElement[] } | null = null;

        const follow = (x: number, y: number) => {
            if (held === null) {
                const stage = root.querySelector<HTMLElement>(STAGE_SELECTOR);
                const print = stage?.querySelector<HTMLElement>(CURRENT_SELECTOR);
                if (!stage || !print) return;
                held = { stage, print, around: root.dataset.bare === 'true' ? [] : [...root.querySelectorAll<HTMLElement>(AROUND)] };
                // The stage clips what leaves it, and the photograph is leaving by its foot.
                stage.style.overflowY = 'visible';
            }
            held.print.style.transform = `translate(${x}px, ${y}px)`;
            for (const part of held.around) part.style.opacity = String(Math.max(0, 1 - y / PULL_DISTANCE));
        };
        /** Back to its place from where the finger left it. */
        const back = () => {
            pull = null;
            if (held === null) return;
            const { stage, print, around } = held;
            held = null;
            const timing = { duration: RETURN_SLOW, easing: EASE };
            const { transform } = print.style;
            print.style.transform = '';
            const landed = () => {
                if (held === null) stage.style.overflowY = '';
            };
            if (typeof print.animate === 'function') print.animate([{ transform }, { transform: 'none' }], timing).onfinish = landed;
            else landed();
            for (const part of around) {
                const { opacity } = part.style;
                part.style.opacity = '';
                if (typeof part.animate === 'function') part.animate([{ opacity }, {}], timing);
            }
        };
        const onStart = (event: TouchEvent) => {
            // A second finger is a pinch.
            if (event.touches.length !== 1) return back();
            const target = event.target instanceof Element ? event.target : null;
            const [touch] = event.touches;
            if (!target?.closest(STAGE_SELECTOR) || ownTouch(target) || root.scrollTop > 0 || !shellRef.current.ready()) return;
            pull = { id: touch.identifier, x: touch.clientX, y: touch.clientY, from: null, samples: [{ x: touch.clientY, t: event.timeStamp }] };
        };
        const onMove = (event: TouchEvent) => {
            const id = pull?.id;
            const touch = id === undefined ? undefined : [...event.touches].find(({ identifier }) => identifier === id);
            if (pull === null || touch === undefined) return;
            const [across, down] = [touch.clientX - pull.x, touch.clientY - pull.y];
            if (pull.from === null) {
                // Up is a scroll and across a swipe. Down from the first pixel, before the browser makes up its own mind. The
                // swipe settles its axis first, on moves this event leaves out, and one it has is never the pull's too.
                if (down <= Math.abs(across) || !event.cancelable || root.dataset.gesture === 'swiping') {
                    if (Math.max(Math.abs(across), Math.abs(down)) >= CLAIM_SLOP) pull = null;
                    return;
                }
                if (down >= CLAIM_SLOP) pull.from = { x: touch.clientX, y: touch.clientY };
            }
            if (event.cancelable) event.preventDefault();
            pull.samples = keepSamples(pull.samples, { x: touch.clientY, t: event.timeStamp });
            if (pull.from !== null && shellRef.current.motion) follow(touch.clientX - pull.from.x, Math.max(0, touch.clientY - pull.from.y));
        };
        const onEnd = (event: TouchEvent) => {
            const id = pull?.id;
            const touch = id === undefined ? undefined : [...event.changedTouches].find(({ identifier }) => identifier === id);
            if (pull === null || touch === undefined) return;
            const down = touch.clientY - pull.y;
            // Held still before it lifted, the finger has no speed left (swipe.ts's liftVelocity).
            const speed = event.timeStamp - pull.samples[pull.samples.length - 1].t >= POINTER_STOPPED ? 0 : releaseVelocity(pull.samples);
            const closes = pull.from !== null && speed > -FLICK_SPEED && (down >= PULL_DISTANCE || (down >= SWIPE_DISTANCE && speed >= FLICK_SPEED));
            if (!closes || !shellRef.current.ready()) return back();
            // It stays where the finger left it, for the closing movement to start there.
            pull = null;
            held = null;
            shellRef.current.close();
        };
        const onHidden = () => back();
        root.addEventListener('touchstart', onStart, { passive: true });
        root.addEventListener('touchmove', onMove, { passive: false });
        root.addEventListener('touchend', onEnd);
        root.addEventListener('touchcancel', back);
        window.addEventListener('blur', onHidden);
        document.addEventListener('visibilitychange', onHidden);
        return () => {
            root.removeEventListener('touchstart', onStart);
            root.removeEventListener('touchmove', onMove);
            root.removeEventListener('touchend', onEnd);
            root.removeEventListener('touchcancel', back);
            window.removeEventListener('blur', onHidden);
            document.removeEventListener('visibilitychange', onHidden);
        };
    }, [rootRef, shellRef, active]);
}
