'use client';

import { useEffect } from 'react';
import { isViewerPath } from '@/components/viewer/viewerKeys';

/** The key in `history.state`. Next keeps its router keys in the same object, so every write spreads it. */
export const PLACE_KEY = 'kgPlace';

/** Every link on the page, in order. A page renders the same ones again on Back, unless a publish came between. */
const links = () => [...document.querySelectorAll<HTMLAnchorElement>('a[href]')];

/** How the link that led to this page was pressed, until the page has read it. Null on any other way here. */
let followed: 'key' | 'pointer' | null = null;

/** A series' entry on Work, which its page's All work links name. */
const ENTRY_HASH = /^#series-/;

const stateOf = (state: unknown): Record<string, unknown> => (typeof state === 'object' && state !== null ? { ...state } : {});

/**
 * The browser's Back brings back the scroll, but not the focus: the next Tab started from the page's first link and threw
 * a keyboard visitor to the top of a long page. So the link that opened the next page is noted in this one's own history
 * entry, and on the way back focus returns to it, without moving the page, and the note is used up. Focus the visitor or
 * the page has already placed stays. A photograph's links have their own return (SeriesReturn). Renders nothing.
 *
 * All work lands on the series' entry, and Safari and Firefox leave the keyboard at the top of the page there too, so the
 * entry's link takes focus, with its ring only after a press by key.
 */
export default function KeepPlace() {
    useEffect(() => {
        const state = stateOf(window.history.state);
        const place = state[PLACE_KEY] as { at?: unknown; href?: unknown } | undefined;
        if (place !== undefined) {
            delete state[PLACE_KEY];
            window.history.replaceState(state, '');
            const link = typeof place.at === 'number' ? links()[place.at] : undefined;
            const idle = document.activeElement === null || document.activeElement === document.body;
            if (idle && link !== undefined && link.getAttribute('href') === place.href) link.focus({ preventScroll: true });
        }
        const pressed = followed;
        followed = null;
        if (pressed !== null && ENTRY_HASH.test(window.location.hash) && (document.activeElement ?? document.body) === document.body) {
            const entry = document.getElementById(window.location.hash.slice(1))?.querySelector('a');
            // TypeScript's FocusOptions doesn't have focusVisible yet.
            entry?.focus({ preventScroll: true, focusVisible: pressed === 'key' } as FocusOptions);
        }
        const onClick = (event: MouseEvent) => {
            if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
            const href = link?.getAttribute('href') ?? null;
            // A jump on this page, like Back to top, leaves nothing to come back from.
            if (link === null || href === null || href.startsWith('#') || link.target === '_blank' || isViewerPath(new URL(link.href).pathname)) return;
            followed = event.detail === 0 ? 'key' : 'pointer';
            window.history.replaceState({ ...stateOf(window.history.state), [PLACE_KEY]: { at: links().indexOf(link), href } }, '');
        };
        // Capture, so the note is in this page's entry before the link's own handler pushes the next one.
        document.addEventListener('click', onClick, true);
        return () => document.removeEventListener('click', onClick, true);
    }, []);
    return null;
}
