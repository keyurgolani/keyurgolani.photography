'use client';

import { useEffect, useLayoutEffect } from 'react';
import { prefersReducedMotion } from '@/components/motion/usePrefersReducedMotion';

/** What this reads of the Navigation API, which TypeScript's DOM types may not have yet. */
interface Navigate extends Event {
    navigationType: string;
    canIntercept: boolean;
    hasUAVisualTransition?: boolean;
    destination: { url: string; key: string; sameDocument: boolean };
    intercept(options: { scroll: 'manual'; focusReset: 'manual'; handler: () => Promise<void> }): void;
}
type Navigation = EventTarget & { currentEntry: { key: string } | null };
const navigationOf = () => (window as { navigation?: Navigation }).navigation;

const WORK = /^\/work\/?$/;
const SERIES = /^\/work\/[^/]+\/?$/;
/** Whether the two pages are Work and a series, either way: the two that share a cover. */
const shareCover = (one: string, other: string) => (WORK.test(one) && SERIES.test(other)) || (SERIES.test(one) && WORK.test(other));

/** How long the browser shows the way back as under way, at most, on a slow connection. */
const WAIT_MS = 5000;

/** Where each page of this visit was left, by its history entry. */
const leftAt = new Map<string, number>();
/** The page on its way back: where it was left, where the one still here stands, and the end of the browser's wait. */
let coming: { top: number; from: number; end: () => void } | null = null;

const noteTop = () => {
    const key = navigationOf()?.currentEntry?.key;
    if (key !== undefined) leftAt.set(key, window.scrollY);
};

const onClick = (event: MouseEvent) => {
    if (event.target instanceof Element && event.target.closest('a[href]')) noteTop();
};

/** The browser says where it is about to go, before it moves anything. */
function onNavigate(event: Event): void {
    const { navigationType, canIntercept, hasUAVisualTransition, destination } = event as Navigate;
    // The router rewrites the entry it has just come to; anything else leaves the page.
    if (navigationType === 'replace') return;
    coming?.end();
    coming = null;
    if (navigationType !== 'traverse') return;
    noteTop();
    const top = leftAt.get(destination.key);
    // A swipe the browser draws itself has moved the pages already. One it can't speak for is left alone too.
    if (hasUAVisualTransition !== false || !canIntercept || !destination.sameDocument || top === undefined) return;
    if (prefersReducedMotion() || !('startViewTransition' in document) || !shareCover(window.location.pathname, new URL(destination.url).pathname)) return;
    const wait = new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, WAIT_MS);
        coming = {
            top,
            from: window.scrollY,
            end: () => {
                clearTimeout(timer);
                resolve();
            },
        };
    });
    // Or the browser would put the old scroll back at once, on the page that is still here.
    (event as Navigate).intercept({ scroll: 'manual', focusReset: 'manual', handler: () => wait });
}

/**
 * Firefox puts the old scroll back whatever it was asked, on the page still here. A scroll is heard before it's drawn,
 * so that one is undone unseen, and any other is the visitor's.
 */
function onScroll(): void {
    if (coming === null) return;
    const { top, from } = coming;
    const reached = Math.min(top, document.documentElement.scrollHeight - window.innerHeight);
    if (Math.abs(window.scrollY - reached) < 2) window.scrollTo({ top: from, behavior: 'instant' });
}

/** The state events sent on, which aren't held again. */
const sentOn = new WeakSet<Event>();

/**
 * React changes the page inside the browser's own event at once, and so with no movement, for the browser's scroll to
 * find the page there. That scroll is held (onNavigate), so the router hears of the event a moment later, outside it,
 * and the page comes as it does after a press.
 */
function onPopState(event: PopStateEvent): void {
    if (coming === null || sentOn.has(event) || (event as { hasUAVisualTransition?: boolean }).hasUAVisualTransition) return;
    event.stopImmediatePropagation();
    const held = coming;
    setTimeout(() => {
        // Another Back since then has an event of its own.
        if (coming !== held) return;
        onScroll();
        const copy = new PopStateEvent('popstate', { state: event.state });
        sentOn.add(copy);
        window.dispatchEvent(copy);
    });
}

let watching = false;

/**
 * The browser's Back and Forward between Work and a series move the cover as a pressed link does, where the browser has
 * view transitions and says where it is going (the Navigation API), and the page comes back where it was left. Never
 * under a swipe that the browser animates itself. Anywhere else, and between any other two pages, the browser and the
 * router do it all, as before. Renders nothing; both pages have it.
 */
export default function BackTravel() {
    // Before the covers are measured, so each travels to the place it will be seen in.
    useLayoutEffect(() => {
        if (coming === null) return;
        const { top, end } = coming;
        coming = null;
        window.scrollTo({ top, behavior: 'instant' });
        end();
    }, []);
    useEffect(() => {
        // Once for the whole visit: the page between may be one without it.
        if (watching) return;
        watching = true;
        navigationOf()?.addEventListener('navigate', onNavigate);
        window.addEventListener('popstate', onPopState, true);
        window.addEventListener('scroll', onScroll, { passive: true });
        document.addEventListener('click', onClick, true);
    }, []);
    return null;
}
