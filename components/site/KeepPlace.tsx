'use client';

import { useEffect } from 'react';
import { isViewerPath } from '@/components/viewer/viewerKeys';

/** The key in `history.state`. Next keeps its router keys in the same object, so every write spreads it. */
export const PLACE_KEY = 'kgPlace';

/** How long Home gets on Back to bring in its photograph, and with it the link to it. */
const HOME_WAIT_MS = 3000;

/** The page's links to `href`, in order. A page renders the same ones again on Back, unless a publish came between. */
const linksTo = (href: unknown) => [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].filter((link) => link.getAttribute('href') === href);

const idle = () => document.activeElement === null || document.activeElement === document.body;

/** How the link that led to this page was pressed, until the page has read it. Null on any other way here. */
let followed: 'key' | 'pointer' | null = null;

/** A series' entry on Work, which its page's All work links name. */
const ENTRY_HASH = /^#series-/;

/** Whether a key made the click. Firefox counts Enter on a link as one click, as a mouse's is, but names no pointer for it. */
const byKey = (event: MouseEvent) => event.detail === 0 || (event as Partial<PointerEvent>).pointerType === '';

/**
 * Each page left by the browser's Back or Forward, by its history entry, and the link that had the focus. Not in the
 * entry's own state, as a press is: by the time the page hears of a Back, the browser has moved on from that entry.
 * Gone with a reload, and empty where the browser doesn't name its entries (no Navigation API).
 */
const left = new Map<string, { at: number; href: string }>();
const entryKey = () => (window as { navigation?: { currentEntry: { key: string } | null } }).navigation?.currentEntry?.key ?? null;

const stateOf = (state: unknown): Record<string, unknown> => (typeof state === 'object' && state !== null ? { ...state } : {});

/** Tries `settle` as the page's links change, until it's true, the visitor acts, or HOME_WAIT_MS is up. Returns the stop. */
function untilSettled(settle: () => boolean): () => void {
    const acts = ['keydown', 'pointerdown'] as const;
    const observer = new MutationObserver(() => {
        if (settle()) stop();
    });
    const stop = () => {
        observer.disconnect();
        clearTimeout(timer);
        for (const act of acts) document.removeEventListener(act, stop, true);
    };
    const timer = setTimeout(stop, HOME_WAIT_MS);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['href'] });
    for (const act of acts) document.addEventListener(act, stop, true);
    return stop;
}

/**
 * The browser's Back brings back the scroll, but not the focus: the next Tab started from the page's first link and threw
 * a keyboard visitor to the top of a long page. So the link that opened the next page is noted in this one's own history
 * entry, and on the way back focus returns to it, without moving the page, and the note is used up. A page left by Back
 * itself notes the link that had the focus, for Forward to return to, and the same the other way. Focus the visitor or
 * the page has already placed stays. A photograph's links have their own return (SeriesReturn). Renders nothing.
 *
 * On Home (`home`) a photograph's link counts too, since nothing else returns to it. Only a press by key is noted there:
 * focus would hold the slideshow for a visitor with a mouse. That link comes in with its photograph, a moment after the
 * page, so focus waits for it, unless the visitor does something first.
 *
 * All work lands on the series' entry, and Safari and Firefox leave the keyboard at the top of the page there too, so the
 * entry's link takes focus, with its ring only after a press by key.
 */
export default function KeepPlace({ home = false }: { home?: boolean }) {
    useEffect(() => {
        let stopWaiting = () => {};
        const state = stateOf(window.history.state);
        const pressedAt = state[PLACE_KEY] as { at?: unknown; href?: unknown } | undefined;
        const entry = entryKey();
        const leftAt = entry === null ? undefined : left.get(entry);
        if (entry !== null) left.delete(entry);
        const place = pressedAt ?? leftAt;
        if (place !== undefined) {
            delete state[PLACE_KEY];
            window.history.replaceState(state, '');
            const at = typeof place.at === 'number' ? place.at : -1;
            /** Whether it's settled: focus is on the link, or somewhere the visitor or the page put it. */
            const settle = () => {
                if (idle()) linksTo(place.href)[at]?.focus({ preventScroll: true });
                return !idle();
            };
            // Home's photograph, and a long series' later ones, come in a moment after the page.
            if (!settle() && (home || place === leftAt)) stopWaiting = untilSettled(settle);
        }
        const pressed = followed;
        followed = null;
        if (pressed !== null && ENTRY_HASH.test(window.location.hash) && (document.activeElement ?? document.body) === document.body) {
            const named = document.getElementById(window.location.hash.slice(1))?.querySelector('a');
            // TypeScript's FocusOptions doesn't have focusVisible yet.
            named?.focus({ preventScroll: true, focusVisible: pressed === 'key' } as FocusOptions);
        }
        const onClick = (event: MouseEvent) => {
            if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
            const href = link?.getAttribute('href') ?? null;
            // A jump on this page, like Top, leaves nothing to come back from.
            if (link === null || href === null || href.startsWith('#') || link.target === '_blank') return;
            if (home ? !byKey(event) : isViewerPath(new URL(link.href).pathname)) return;
            followed = byKey(event) ? 'key' : 'pointer';
            window.history.replaceState({ ...stateOf(window.history.state), [PLACE_KEY]: { at: linksTo(href).indexOf(link), href } }, '');
        };
        const onLeave = () => {
            const link = document.activeElement;
            if (entry === null) return;
            // On Home a mouse's focus would hold the slideshow. In the open Viewer it's that page's, not this one's.
            const held = link instanceof HTMLAnchorElement && link.closest('dialog') === null && (!home || link.matches(':focus-visible'));
            const href = held ? link.getAttribute('href') : null;
            if (href === null) left.delete(entry);
            else left.set(entry, { at: linksTo(href).indexOf(link as HTMLAnchorElement), href });
        };
        // Capture, so the note is in this page's entry before the link's own handler pushes the next one, and the focus is
        // read before the router takes this page away.
        document.addEventListener('click', onClick, true);
        window.addEventListener('popstate', onLeave, true);
        return () => {
            stopWaiting();
            window.removeEventListener('popstate', onLeave, true);
            document.removeEventListener('click', onClick, true);
        };
    }, [home]);
    return null;
}
