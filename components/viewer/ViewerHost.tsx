'use client';

import { usePathname, useSelectedLayoutSegments } from 'next/navigation';
import { use, useCallback, useEffect, useRef, type ReactNode } from 'react';
import { entryId, focusHeading, noteViewer, revealOnBack } from '@/components/series/returnPosition';
import { focusAfterPress, watchPresses } from './pressFocus';
import { useLandingHold } from './routeAnnouncer';
import type { ViewerMode } from './viewerContext';
import { cancelViewerShellLoad, loadViewerShell, preloadViewerShell, viewerShellLoaded, type LinkOf } from './viewerShellLoader';
import { isViewerPath, photoIdOf } from './viewerKeys';
import { whenIdle } from './whenIdle';

/**
 * The shell, read from viewerShellLoader, so the Viewer's styles stay out of the series page's first load. The load
 * never rejects (a modal's failure settles on the fallback, a page's waits over the server's HTML), and `use` reads
 * whichever load is current, so a failed one is never kept the way React.lazy would keep it.
 */
function ViewerShell(props: { mode: ViewerMode; linkOf?: LinkOf; children: ReactNode }) {
    const Shell = use(loadViewerShell(props.mode));
    return <Shell {...props} />;
}

// A direct load of a photo page asks for the shell as soon as this module runs, ahead of hydration.
if (typeof window !== 'undefined' && isViewerPath(window.location.pathname)) void loadViewerShell('page');

/** Marks a photo link busy while its open waits on the shell (the review's L4), and clears it. */
function markBusy(link: HTMLElement | null, busy: boolean): void {
    if (link === null) return;
    if (busy) {
        link.setAttribute('aria-busy', 'true');
        link.style.cursor = 'progress';
    } else {
        link.removeAttribute('aria-busy');
        link.style.removeProperty('cursor');
    }
}

/** The intercepted route's segment in the `@modal` slot. */
const MODAL_SEGMENT = '(.)photo';

interface Opener {
    element: HTMLElement;
    /** The photograph the link opened, so its series entry, `id="photo-<photoId>"`, can stand in for a re-rendered link. */
    photoId: string;
}

/**
 * The Viewer's host in `app/work/[slug]/layout.tsx` (#9), above both the
 * page (`children`) and the `@modal` slot, so one ViewerShell outlives every
 * move in either mode.
 *
 * - The child is a photo page (a direct load, or a refresh): page mode. A
 *   move from a photo page matches the interception too, since its URL is
 *   under `/work/<slug>`, so after one the photograph arrives in `@modal`.
 *   The page shell shows it in place of the child, so the move never opens
 *   a dialog over the page.
 * - Otherwise (#5's series page), an intercepted photo opens in the modal
 *   shell over it. The slot keeps its last photo after a soft navigation that
 *   doesn't match it, so the modal shows only while the URL is a Viewer URL.
 *
 * It records the link that opened the modal when it's activated, since
 * Safari doesn't focus a link on click, and puts focus back on it when the
 * modal closes on the photograph it opened. Closed on another one, focus goes
 * to that photograph's own entry, brought into view, so the visitor lands on
 * what they were looking at. If that entry isn't on the page, focus goes to
 * the link after all, and if the link is no longer in the document, focus goes to the series entry of the photograph that
 * opened the modal, `photo-<photoId>`, and if that's gone too (a publish
 * dropped it), to the series heading, `#series-title` (#178). The heading says
 * the page's name, so that landing takes the landing hold, and Next's route
 * announcer doesn't say it too (#255).
 */
export default function ViewerHost({ children, modal }: { children: ReactNode; modal: ReactNode }) {
    const pathname = usePathname();
    const onPhotoPage = useSelectedLayoutSegments()[0] === 'photo';
    // Next wraps the slot's tree in a `(__SLOT__)` segment, so look for the route's own segment anywhere in it.
    const slotHoldsPhoto = useSelectedLayoutSegments('modal').includes(MODAL_SEGMENT) && isViewerPath(pathname);
    const modalOpen = !onPhotoPage && slotHoldsPhoto;
    const opener = useRef<Opener | null>(null);
    const wasOpen = useRef(false);
    /** The photograph the modal showed last. */
    const shown = useRef('');
    const busy = useRef<HTMLElement | null>(null);
    const holdLanding = useLandingHold();

    // After the effects of a page this commit mounted, which read what was shown before it (SeriesReturn).
    useEffect(() => noteViewer(isViewerPath(pathname) ? pathname : null), [pathname]);
    useEffect(() => () => noteViewer(null), []);

    // Before a press can open or close the modal, so the focus either one moves knows what pressed it.
    useEffect(() => watchPresses(), []);

    useEffect(() => {
        const onClick = (event: MouseEvent) => {
            if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
            if (link === null || link.closest('[data-surface="viewer"]') !== null) return;
            const url = new URL(link.href, window.location.href);
            if (url.origin !== window.location.origin || !isViewerPath(url.pathname)) return;
            opener.current = { element: link, photoId: photoIdOf(url.pathname) };
            markBusy(busy.current, false);
            busy.current = viewerShellLoaded() ? null : link;
            markBusy(busy.current, true);
        };
        // Capture, so it's recorded before the link's own handler starts the navigation.
        document.addEventListener('click', onClick, true);
        return () => document.removeEventListener('click', onClick, true);
    }, []);

    // On the series page, the shell and its styles load ahead of an open: on a photo link's intent (a pointer over
    // it, focus on it, a touch on it) and once the browser is idle.
    useEffect(() => {
        if (onPhotoPage) return;
        const intents = ['pointerover', 'focusin', 'touchstart'] as const;
        const stopListening = () => {
            for (const type of intents) document.removeEventListener(type, onIntent, { capture: true });
        };
        const onIntent = (event: Event) => {
            // Once the shell is in, nothing is left to ask for.
            if (viewerShellLoaded()) return stopListening();
            const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
            if (link === null || link.closest('[data-surface="viewer"]') !== null) return;
            if (isViewerPath(new URL(link.href, window.location.href).pathname)) preloadViewerShell();
        };
        for (const type of intents) document.addEventListener(type, onIntent, { capture: true, passive: true });
        const cancelIdle = whenIdle(preloadViewerShell, { afterLoad: true });
        return () => {
            stopListening();
            cancelIdle();
            cancelViewerShellLoad();
            markBusy(busy.current, false);
            busy.current = null;
        };
    }, [onPhotoPage]);

    useEffect(() => {
        if (modalOpen) {
            shown.current = photoIdOf(pathname);
            markBusy(busy.current, false);
            busy.current = null;
        }
        if (wasOpen.current && !modalOpen) {
            const recorded = opener.current;
            opener.current = null;
            // The series page stays mounted under the modal, so the opener is normally the same node. If the series re-rendered its
            // entries (Show more, #6), the old node is gone: focus the entry for the photograph that opened the modal instead.
            // Neither there (a publish dropped the photograph, #178): the series heading, as #5's return does, which says the
            // page's name. This effect runs in the passive flush of the close's commit, as the landing hold needs (#255).
            if (recorded !== null) {
                const moved = shown.current === recorded.photoId ? null : document.getElementById(entryId(shown.current));
                const entry = moved ?? (recorded.element.isConnected ? recorded.element : document.getElementById(entryId(recorded.photoId)));
                if (entry !== null) focusAfterPress(entry, { preventScroll: moved !== null });
                else if (focusHeading() !== null) holdLanding();
            } else if (document.getElementById(entryId(shown.current)) === null && (document.activeElement ?? document.body) === document.body) {
                // Come to by Forward, with nothing pressed, and the photograph is gone: the heading here too.
                if (focusHeading() !== null) holdLanding();
            }
        }
        wasOpen.current = modalOpen;
    }, [modalOpen, pathname, holdLanding]);

    /** The photograph's place on the series page, for the modal's opening and closing (viewerShellLoader's LinkOf). */
    const linkOf = useCallback<LinkOf>((photoId, closing = false) => {
        const pressed = opener.current;
        if (pressed?.photoId === photoId && pressed.element.isConnected) {
            // Asked for before the closing movement measures, so the photograph flies to where the page ends up.
            if (closing) revealOnBack(pressed.element, true);
            return pressed.element;
        }
        const entry = document.getElementById(entryId(photoId));
        if (closing && entry !== null) revealOnBack(entry);
        return entry;
    }, []);

    if (onPhotoPage) return <ViewerShell mode="page">{slotHoldsPhoto ? modal : children}</ViewerShell>;
    return (
        <>
            {children}
            {modalOpen ? <ViewerShell mode="modal" linkOf={linkOf}>{modal}</ViewerShell> : null}
        </>
    );
}
