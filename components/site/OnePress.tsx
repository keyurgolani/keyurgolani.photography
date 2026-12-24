'use client';

import { useEffect } from 'react';

/** A second press this soon and this near is the other half of a double press. */
const SOON_MS = 400;
const NEAR_PX = 24;

/** Whether a press on `target` changes what's under the pointer: a link to another page of the site, or the Viewer's Close. */
function moves(target: Element): boolean {
    if (target.hasAttribute('data-viewer-close')) return true;
    return target instanceof HTMLAnchorElement && target.origin === window.location.origin && target.target !== '_blank' && !target.getAttribute('href')?.startsWith('#');
}

/**
 * A double press on a link or on Close does what one press does. The second
 * half used to land on whatever had just appeared under the pointer, so
 * closing one photograph opened another; on the same link it asked for the
 * page twice, and cut its arrival short. Only a pointer's presses: Enter on
 * the keyboard is never held back. On the window, ahead of every listener on
 * the document (KeepPlace, SeriesReturn, ViewerHost), which would otherwise
 * note a press that goes nowhere. Renders nothing.
 */
export default function OnePress() {
    useEffect(() => {
        let last: { at: number; x: number; y: number } | null = null;
        const onClick = (event: MouseEvent) => {
            if (event.button !== 0 || event.detail === 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            const target = event.target instanceof Element ? event.target.closest('a[href], button') : null;
            const { timeStamp: at, clientX: x, clientY: y } = event;
            if (last !== null && target !== null && at - last.at < SOON_MS && Math.hypot(x - last.x, y - last.y) < NEAR_PX) {
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            last = target !== null && moves(target) ? { at, x, y } : null;
        };
        window.addEventListener('click', onClick, true);
        return () => window.removeEventListener('click', onClick, true);
    }, []);
    return null;
}
