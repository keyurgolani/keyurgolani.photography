'use client';

import { useEffect } from 'react';

/** The photographs of a series, its cover, and Work's entries. */
const PLACES = '[id^="photo-"], #series-cover, li[id^="series-"]';
/** A scroll that has rested this long is where the visitor is. */
const REST_MS = 150;
/** The browser's own scrolls after a change of width are over by then. */
const SETTLED_MS = 500;

/** The place whose middle is nearest the screen's, or null when none is on it, or the page is at its top. */
function nearest(): Element | null {
    if (window.scrollY < 1) return null;
    const middle = window.innerHeight / 2;
    let found: Element | null = null;
    let distance = Infinity;
    for (const place of document.querySelectorAll(PLACES)) {
        const box = place.getBoundingClientRect();
        const away = Math.abs((box.top + box.bottom) / 2 - middle);
        if (box.bottom > 0 && box.top < window.innerHeight && away < distance) [found, distance] = [place, away];
    }
    return found;
}

/**
 * A page of photographs is another length at another width, so the same
 * scroll offset shows other photographs once a phone is turned, folded, or a
 * window is snapped. Browsers mostly make up for it, but not on a series
 * with chapter titles, and Safari's engine not at all. So the photograph
 * nearest the middle of the screen is remembered as the visitor scrolls, and
 * when a change of width takes its middle off the screen it's brought back.
 * A change of height alone, as when a phone's browser bar goes, moves
 * nothing. Renders nothing.
 */
export default function KeepOnTurn() {
    useEffect(() => {
        const root = document.documentElement;
        let width = root.clientWidth;
        let place = nearest();
        let turnedAt = -Infinity;
        let resting: ReturnType<typeof setTimeout> | undefined;
        const onScroll = () => {
            clearTimeout(resting);
            // The turn's own scroll isn't the visitor's, so turning back finds the same photograph.
            if (performance.now() - turnedAt < SETTLED_MS) return;
            resting = setTimeout(() => (place = nearest()), REST_MS);
        };
        const look = () => {
            if (!place?.isConnected) return;
            const box = place.getBoundingClientRect();
            const middle = (box.top + box.bottom) / 2;
            if (middle < 0 || middle > window.innerHeight) place.scrollIntoView({ block: 'center', behavior: 'instant' });
        };
        const onResize = () => {
            if (root.clientWidth === width) return;
            width = root.clientWidth;
            turnedAt = performance.now();
            clearTimeout(resting);
            // Twice, since the browser's own correction can come after the first.
            requestAnimationFrame(() => {
                look();
                requestAnimationFrame(look);
            });
        };
        window.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('resize', onResize);
        return () => {
            clearTimeout(resting);
            window.removeEventListener('scroll', onScroll);
            window.removeEventListener('resize', onResize);
        };
    }, []);
    return null;
}
