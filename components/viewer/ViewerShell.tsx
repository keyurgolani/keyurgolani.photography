'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import ResponsivePhoto from '@/components/ResponsivePhoto';
import { DURATION_MS } from '@/components/motion/tokens';
import { useDocumentVisible } from '@/components/motion/useDocumentVisible';
import { usePrefersReducedMotion } from '@/components/motion/usePrefersReducedMotion';
import { useLiveMessage } from '@/components/liveMessage';
import { savesData } from '@/components/savesData';
import { useOnline } from '@/components/site/onlineStatus';
import { holdPage } from '@/components/site/pageRequests';
import { useSiteRoutes } from '@/components/site/siteRoutesContext';
// Types only: the projection pulls the catalog schema and node:crypto in, which must stay out of the client bundle.
import type { PeekPhotoState } from '@/lib/catalog/projections/viewer';
import { StageMotion } from './stageMotion';
import ViewerChrome, { type ViewerChromeActions } from './ViewerChrome';
import { focusAfterPress, pressedByPointer } from './pressFocus';
import { pressClose } from './pressClose';
import { quietRouteAnnouncer } from './routeAnnouncer';
import { ViewerContext, peekKey, type ViewerChromeState, type ViewerMode, type ViewerPeek, type ViewerShellContext } from './viewerContext';
import { isPinched } from './swipe';
import { PAN_STEP, endForKey, isViewerPath, panForKey, stepForKey, wayOf, zoomForKey, type ViewerMove, type ViewerStep } from './viewerKeys';
import { CURRENT_SELECTOR, useDoubleTap } from './useDoubleTap';
import { useMousePan } from './useMousePan';
import { openFrom, returnTo, returnToPage } from './openFrom';
import { usePinchZoom, type PinchShell } from './usePinchZoom';
import { usePullClose, type PullShell } from './usePullClose';
import { STAGE_SELECTOR, useSwipe, type SwipeShell } from './useSwipe';
import { useZoomPlace } from './useZoomPlace';
import type { LinkOf } from './viewerShellLoader';
import { fitSizes } from './viewerSizes';
import { whenIdle } from './whenIdle';
import { growFrom, zoomStart, type ZoomStart } from './zoomGrow';
import { UNAVAILABLE_ANNOUNCEMENT, accentValue, boundaryText, failedText, lateText, moveText, offlineText } from './viewerLabels';
import styles from './StoryViewer.module.css';

function sameChrome(a: ViewerChromeState | null, b: ViewerChromeState): boolean {
    if (a === null) return false;
    return (Object.keys(b) as (keyof ViewerChromeState)[]).every((key) => a[key] === b[key]);
}

const NO_PEEKS: ReadonlyMap<string, ViewerPeek> = new Map();

/** The photograph a move left, by peekKey, the way the move went, and the one left before it that is still sliding out beyond it, or null. */
interface Leaving {
    key: string;
    step: ViewerStep;
    before: string | null;
    /** Left by Home or End: it slides out beside the one coming in, though the two aren't neighbors. */
    far: boolean;
}

/** A move on its way: the photograph it leaves, which way it goes, and what was asked for, `first` or `last` only when that isn't the neighbor. */
interface Pending {
    from: string;
    direction: ViewerStep;
    move: ViewerMove;
}

/** The photograph a move goes to, by ID, or null past an end. */
function targetOf(state: ViewerChromeState, move: ViewerMove): string | null {
    const neighbor = wayOf(move) === 'previous' ? state.previousPhotoId : state.nextPhotoId;
    return neighbor === null || move === wayOf(move) ? neighbor : state.ends[move === 'first' ? 0 : 1];
}

type PrefetchOptions = NonNullable<Parameters<ReturnType<typeof useRouter>['prefetch']>[1]>;
/**
 * Next's `PrefetchKind.FULL`, which `next/navigation` doesn't export: the whole page, not only up to a loading
 * boundary, since the Viewer's page is dynamic and has none.
 */
const FULL_PREFETCH = { kind: 'full' } as unknown as PrefetchOptions;

/**
 * The endpoint's answer when the revision asked for isn't the one it serves any more (its 409), with what the served
 * revision holds for the photograph asked for (#178): `kept`, `renamed` (its series' slug changed), `gone`, or null
 * when the answer doesn't say (the preview's mirror).
 */
interface Revised {
    revised: PeekPhotoState | null;
}

function isRevised(answer: unknown): answer is Revised {
    return typeof answer === 'object' && answer !== null && 'revised' in answer;
}

/** A 409's `photo`, when it's one the shell knows. */
async function revisedOf(response: Response): Promise<Revised> {
    try {
        const body: unknown = await response.json();
        const photo = typeof body === 'object' && body !== null ? (body as { photo?: unknown }).photo : undefined;
        return { revised: photo === 'kept' || photo === 'renamed' || photo === 'gone' ? photo : null };
    } catch {
        return { revised: null };
    }
}

/**
 * How often an open Viewer asks whether the revision it shows is still the one served (bug 5, #178), while its tab is
 * visible. Not 0: in Next 16.4.2 `staleTimes` is site-wide with a 30 s floor, and a non-full prefetch is the same as
 * none, so the bound is this check's (coordinator bug review, 11-04). One conditional GET per visible Viewer, mostly a 304.
 */
export const REVISION_CHECK_MS = 30_000;
/** A photograph that waited this long for the next one's page has dimmed (`waiting` in StoryViewer.module.css). */
const WAITED_MS = 550;
/** A move not here after this long gives the controls back, so a press can ask again. */
export const MOVE_WAIT_MS = 10_000;
/** A move's announcement waits this long after its photograph arrives, so rapid presses give one message (#178). */
export const ANNOUNCE_SETTLE_MS = 250;
/** How long the end's words stay by the controls after a press there. */
export const END_NOTICE_MS = 2500;
/** How long the offline words stay over the photograph after a press. */
export const OFFLINE_NOTICE_MS = 6000;
/** How far down its scroll Zoom opens an upright photograph: a portrait's face is in its top third. */
const UPRIGHT_PLACE = 0.22;
/** About how long the browser glides the zoomed photograph after an arrow press: a press inside it goes on from where that one was heading. */
const PAN_SETTLE_MS = 400;

/** Whether the zoomed photograph is wider than its stage, so a sideways drag or arrow moves it and not the Viewer. */
function pansSideways(root: HTMLElement | null): boolean {
    const stage = root?.querySelector(`${STAGE_SELECTOR}[data-zoomed]`);
    return stage != null && stage.scrollWidth - stage.clientWidth > 1;
}

/** Whether the browser says it's offline at the press. Unknown counts as online. */
function offlineNow(): boolean {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * A neighbor's peek from 9a's endpoint, in the revision this photograph came from, or null when it can't be had (an
 * error, a network failure): the photograph then follows the finger with nothing beside it. REVISED when the endpoint
 * serves another revision (its 409), so this photograph's page is from the one before.
 */
async function fetchPeek(catalogApiHref: (path: string) => string, slug: string, photoId: string, revisionId: string): Promise<ViewerPeek | Revised | null> {
    try {
        // Through the site's routes, so #16's preview asks its own mirror and never the public endpoint.
        const path = catalogApiHref(`series/${encodeURIComponent(slug)}/photos/${encodeURIComponent(photoId)}?revision=${encodeURIComponent(revisionId)}`);
        const response = await fetch(path, { headers: { accept: 'application/json' } });
        if (response.status === 409) return await revisedOf(response);
        if (!response.ok) return null;
        const body: unknown = await response.json();
        if (typeof body !== 'object' || body === null || (body as { photoId?: unknown }).photoId !== photoId) return null;
        const { image, accent } = body as { image?: ViewerPeek['image']; accent?: unknown };
        return { image: typeof image === 'object' && image !== null ? image : null, accent: accentValue(typeof accent === 'string' ? accent : null) };
    } catch {
        return null;
    }
}

export interface ViewerShellProps {
    mode: ViewerMode;
    /** The modal's. */
    linkOf?: LinkOf;
    children: ReactNode;
}

/**
 * The Viewer's frame for one session (#9). The [slug] layout keeps it mounted
 * across every move, so the controls it renders (Close, Zoom, Previous, Next)
 * keep keyboard focus while the photograph under them changes. Each
 * photograph (StoryViewer) reports its position and neighbors, and until the
 * first report the photograph renders the controls itself, so the server
 * HTML is whole.
 *
 * - `page`, a directly loaded Viewer URL: a `<main>` with page semantics.
 *   Nothing is inert, focus isn't moved on load, Close links to the series,
 *   and Escape goes where Close does.
 * - `modal`, opened from the series page through the intercepted route: a
 *   native `<dialog>` opened with `showModal()`, so everything else on the
 *   page, fixed chrome included, is inert and focus moves inside. It's named
 *   by the header line. Close and Escape go back one history entry to the
 *   series, once, however many Escape and close events arrive. The host puts
 *   focus back on the opener.
 *
 * In both, Left and Right move (see stepForKey), Home and End go to the
 * series' first and last photograph while the page is at its top (they scroll
 * it from anywhere else), + zooms, - and 0 end the zoom, and so does a horizontal
 * swipe on the photograph's stage (see useSwipe), which on a phone takes the
 * ground above and below the photograph too. A double-tap there toggles
 * Zoom, as the Zoom button does (see useDoubleTap), as do two fingers
 * spreading or closing on it (see usePinchZoom), and one tap clears
 * everything but the photograph away, until the next. In the modal, pulling
 * the photograph down closes it (see usePullClose). Previous and
 * Next replace the history entry without scrolling, an end announces itself
 * and doesn't move, and each move is announced in a polite live region
 * that's empty at mount (#178): 250 ms after its photograph arrives, so rapid
 * presses give one message, with the position, the title and the
 * description, and then that its file failed, if it did. An end is announced at once, alone, and drops a move's
 * message still settling; a repeat of the same message clears the region
 * first, so every press at an end is heard (bug 3). Each message leaves the
 * region once it's been heard (useLiveMessage), so reading on never meets it
 * again (#246). While the Viewer is mounted, Next's route announcer is kept
 * quiet (quietRouteAnnouncer), so its line is a move's one announcement (#247).
 * Keys ignore auto-repeat, composition and a key already taken; Escape while
 * zoomed only resets the zoom, and focus that was in the zoomed region goes
 * to Zoom. Offline, a move says so by the controls and waits for the connection. One
 * move runs at a time in every mode, the stage `aria-busy` until it lands.
 * Zoom resets on every move. The technical details stay as the visitor left
 * them, open or closed, for the whole visit.
 *
 * The photograph follows the finger (9a, useSwipe and StageMotion), with its
 * neighbors peeking in beside it once a finger has gone down on it (their
 * sets come from the peek endpoint then, never on a first load, #6), and a
 * move settles in: from the lift for a swipe, and from its arrival for
 * Previous, Next, and the arrow keys, so every move looks the same, the
 * photograph it leaves sliding out beside it. Until a finger has been on the
 * photograph, that one leaves the stage once the slide lands, so a
 * photograph passed stops loading (#6 gap 30). The
 * header and the reading area stay put. The counter, the accent rules and
 * the arrows' ends change once, at the lift (or the press). The words under the photograph
 * stay as they are until the photograph's page arrives, and change then with
 * a 200 ms fade, so the reading area is never empty. Once the Viewer is idle
 * it prefetches the neighbors' pages, so a move's page usually arrives
 * inside its settle, and once it learns of a publish it drops those pages
 * (dropStalePages). Every visitor's Viewer asks every 30 s while its tab is
 * visible, and at once when it's visible again, whether its revision is
 * still served (bug 5), never at load. The idle prefetch skips when the
 * visitor saves data (#174). While a move is on its way, no swipe can start, and the
 * latest press of a control or a key is remembered and runs once the
 * photograph arrives, under reduced motion too. Under reduced motion nothing
 * slides or fades: the next photograph replaces this one in place when it
 * arrives, and the counter changes then, as before 9a.
 *
 * A photograph unpublished or moved mid-visit renders ViewerUnavailable (the
 * intercepted route's not-found), which takes the controls' place: the shell
 * announces it and puts focus on its heading.
 */
export default function ViewerShell({ mode, linkOf, children }: ViewerShellProps) {
    const router = useRouter();
    const { catalogApiHref, photoHref } = useSiteRoutes();
    const [chrome, setChrome] = useState<ViewerChromeState | null>(null);
    const [zoomed, setZoomed] = useState(false);
    /** Whether a tap cleared the bar, the arrows and the words away, leaving the photograph alone. Null until the first. */
    const [bare, setBare] = useState<boolean | null>(null);
    const showAround = useCallback(() => setBare((value) => (value === null ? null : false)), []);
    /** The technical details, open or not, for the whole visit: a move keeps them as they are (#7, decided). */
    const [technicalOpen, setTechnicalOpen] = useState(false);
    const { message, say, drop } = useLiveMessage();
    /** The direction a move was asked for offline, which the notice by the controls names, or null (#178). */
    const [offline, setOffline] = useState<ViewerMove | null>(null);
    /** Whether that notice has faded off the photograph, still there for a screen reader, until the next press. */
    const [offlineFaded, setOfflineFaded] = useState(false);
    const offlineTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => () => clearTimeout(offlineTimer.current), []);
    /** The end a press just met, which the notice by the controls names for a moment, or null. */
    const [end, setEnd] = useState<ViewerStep | null>(null);
    const endTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const clearEnd = useCallback(() => {
        if (endTimer.current !== null) clearTimeout(endTimer.current);
        endTimer.current = null;
        setEnd(null);
    }, []);
    useEffect(() => clearEnd, [clearEnd]);
    /** The direction of a move given up on after MOVE_WAIT_MS, named in the same place, or null. */
    const [late, setLate] = useState<ViewerMove | null>(null);
    /** Whether ViewerUnavailable is the child: the photograph isn't there, so neither are its controls (#178). */
    const [unavailable, setUnavailable] = useState(false);
    const unavailableRef = useRef(false);
    const announceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    /** A move's message still settling, which a failure that comes meanwhile adds to, or null. */
    const settling = useRef<string | null>(null);
    /** Whether any move has navigated, so a page still shows the route it loaded with (see revised). */
    const movedOnce = useRef(false);
    /** The revision a page asked to be shown again for, once per publish. */
    const revisitedFrom = useRef<string | null>(null);
    const headingId = useId();
    const rootRef = useRef<HTMLElement | null>(null);
    const closing = useRef(false);
    const shownPhoto = useRef<string | null>(null);
    const movedWith = useRef<{ direction: ViewerStep; far: boolean; held: Element | null } | null>(null);
    const reduced = usePrefersReducedMotion();
    const motionRef = useRef<StageMotion | null>(null);
    /** The move decided and on its way, from the photograph it leaves, so the counter and accents show it at once. */
    const [pending, setPending] = useState<Pending | null>(null);
    const pendingRef = useRef<typeof pending>(null);
    /** When the move on its way was asked for. */
    const askedAt = useRef(0);
    /** The latest press of a control or a key while a move was on its way, which runs once its photograph arrives. */
    const queued = useRef<ViewerMove | null>(null);
    /** The peeks the shell has, by peekKey (revision and photo ID): every photograph it has shown, and the neighbors it asked the endpoint for. */
    const [peeks, setPeeks] = useState<ReadonlyMap<string, ViewerPeek>>(NO_PEEKS);
    /** Set once a finger goes down on the photograph: from then on, each photograph's neighbors are asked for. */
    const engaged = useRef(false);
    /** engaged, for the render: from then on every peek the shell has is beside the photograph, to drag in. */
    const [touched, setTouched] = useState(false);
    /** The peekKey of the photograph shown now, so the next arrival knows which one it leaves. */
    const shownKey = useRef<string | null>(null);
    /**
     * The photograph the last move left, while it slides out beside the one coming in, or null. Until a finger has
     * been on the photograph it's the only peek beside the stage, and it goes once the slide lands, so a photograph
     * passed stops loading (#6 gap 30): a visitor who never drags has no use for it there.
     */
    const [leaving, setLeaving] = useState<Leaving | null>(null);
    /** Counts the arrivals' slides, so a slide stopped by the next one doesn't clear that one's `leaving`. */
    const slides = useRef(0);
    const requested = useRef(new Set<string>());
    /** The way the visitor last moved, or is about to: a pointer on that arrow, or focus. Null until then. */
    const [headed, setHeaded] = useState<ViewerStep | null>(null);
    /** The revision the last photograph shown came from. */
    const shownRevision = useRef<string | null>(null);
    /** A revision the shell has learned isn't served any more, until it drops the pages it prefetched (dropStalePages). */
    const outdated = useRef<string | null>(null);
    /** The revision the shell last dropped its prefetched pages for, so it does that once per publish. */
    const refreshedFrom = useRef<string | null>(null);

    const report = useCallback((state: ViewerChromeState) => {
        setChrome((current) => (sameChrome(current, state) ? current : state));
    }, []);

    // Next's route announcer says nothing while the Viewer is here, and speaks again as it goes (#247).
    useLayoutEffect(() => quietRouteAnnouncer(), []);

    /** Drops a message still settling, and a repeat still waiting to land. */
    const clearAnnouncement = useCallback(() => {
        if (announceTimer.current !== null) clearTimeout(announceTimer.current);
        announceTimer.current = null;
        settling.current = null;
        drop();
    }, [drop]);
    /**
     * The one way the live region speaks. Whatever was waiting to land is dropped, so the latest message is the one
     * heard. `settle` waits ANNOUNCE_SETTLE_MS first, for a move's arrival.
     */
    const announce = useCallback(
        (text: string, { settle = false }: { settle?: boolean } = {}) => {
            clearAnnouncement();
            if (!settle) return say(text);
            settling.current = text;
            announceTimer.current = setTimeout(() => {
                announceTimer.current = null;
                settling.current = null;
                say(text);
            }, ANNOUNCE_SETTLE_MS);
        },
        [clearAnnouncement, say],
    );
    useEffect(() => clearAnnouncement, [clearAnnouncement]);

    /** Says a move can't come offline, by the controls for a few seconds and in the region. */
    const sayOffline = useCallback(
        (move: ViewerMove) => {
            setOffline(move);
            setOfflineFaded(false);
            clearTimeout(offlineTimer.current);
            offlineTimer.current = setTimeout(() => setOfflineFaded(true), OFFLINE_NOTICE_MS);
            announce(offlineText(move));
        },
        [announce],
    );

    const close = useCallback(() => {
        // One close, one Back: a quick second Escape fires close as well as cancel, and two Backs would leave the site.
        if (closing.current) return;
        closing.current = true;
        router.back();
    }, [router]);

    const swipeShell = useRef<SwipeShell>({ zoomed: () => false, motion: false, previous: false, next: false, online: () => true, pending: () => false, step: () => undefined, engage: () => undefined });
    const { pinched, drop: dropGesture } = useSwipe(rootRef, { zoomed, shellRef: swipeShell, motionRef, photoId: chrome?.photoId ?? null });

    /** Where the photograph was when Zoom was pressed, or a move ended the zoom, for it to grow or shrink from. */
    const zoomedFrom = useRef<ZoomStart | null>(null);
    /** The same for the photograph a move leaves zoomed, and when, so it goes on shrinking as it slides out. */
    const leftZoomed = useRef<{ from: ZoomStart; at: number } | null>(null);
    const step = useCallback(
        (asked: ViewerMove, settling = false) => {
            if (chrome === null || unavailableRef.current) return;
            const direction = wayOf(asked);
            const target = targetOf(chrome, asked);
            // The end that is the neighbor is an ordinary move to it.
            const far = target !== targetOf(chrome, direction);
            const move = far ? asked : direction;
            showAround();
            const motion = reduced ? null : motionRef.current;
            // A move already on its way is the one the visitor sees settling, or, under reduced motion, the one whose
            // photograph is coming. A press or a key now is remembered, the latest one, and runs once that photograph
            // arrives (the arrival effect below), so one move runs at a time in every mode (#178).
            if (pendingRef.current !== null) {
                // Offline, that photograph is still to come, and the notice by the controls says so.
                if (offlineNow()) sayOffline(pendingRef.current.move);
                // Back online, it was only waiting for the zoom to end, which this press does.
                else if (zoomed && offline !== null) {
                    if (motion !== null) zoomedFrom.current = zoomStart(rootRef.current?.querySelector(STAGE_SELECTOR) ?? null);
                    setZoomed(false);
                    if (asked !== pendingRef.current.move) queued.current = asked;
                }
                else if (!settling) queued.current = asked;
                return;
            }
            const href = far && target !== null ? photoHref(chrome.seriesSlug, target) : direction === 'previous' ? chrome.previousHref : chrome.nextHref;
            if (href === null) {
                // The end alone, at once (#178). A move's message still settling is dropped: the end says where the
                // visitor is, and the photograph they're on is never said again after it.
                announce(boundaryText(direction, chrome.seriesTitle));
                setOffline(null);
                setLate(null);
                setEnd(direction);
                if (endTimer.current !== null) clearTimeout(endTimer.current);
                endTimer.current = setTimeout(clearEnd, END_NOTICE_MS);
                return;
            }
            clearEnd();
            // Offline, the next page can't come (#178): say so by the controls and in the region, and stay.
            if (offlineNow()) {
                sayOffline(move);
                return;
            }
            clearAnnouncement();
            setOffline(null);
            if (zoomed && motion !== null) zoomedFrom.current = zoomStart(rootRef.current?.querySelector(STAGE_SELECTOR) ?? null);
            leftZoomed.current = zoomedFrom.current && { from: zoomedFrom.current, at: performance.now() };
            setLate(null);
            setZoomed(false);
            movedOnce.current = true;
            setHeaded(direction);
            movedWith.current = { direction, far, held: document.activeElement };
            if (motion !== null) {
                if (!settling) {
                    // A press or a key while a finger holds the photograph: the move is the press's. The gesture ends
                    // with no move, and the photograph slides back while the page comes.
                    dropGesture();
                    if (motion.heldOffset() !== 0) motion.release(null, 0);
                }
                motion.holdWords();
            }
            const next = { from: chrome.photoId, direction, move };
            pendingRef.current = next;
            askedAt.current = performance.now();
            setPending(next);
            router.replace(href, { scroll: false });
        },
        [chrome, router, photoHref, reduced, zoomed, offline, dropGesture, announce, sayOffline, clearAnnouncement, clearEnd, showAround],
    );

    /**
     * After a publish: Next keeps the neighbors' prefetched pages for minutes, by URL alone, so a move could land on the
     * revision before. A refresh drops them, and renders this photograph again in the revision served. Never while a
     * move is on its way: the arrival effect runs it once that photograph is in.
     */
    const dropStalePages = useCallback(() => {
        const revision = outdated.current;
        if (revision === null || pendingRef.current !== null) return;
        outdated.current = null;
        if (refreshedFrom.current === revision) return;
        refreshedFrom.current = revision;
        router.refresh();
    }, [router]);

    /** Ask for one of the current photograph's neighbors, once. */
    const askForPeek = useCallback(
        (state: ViewerChromeState, photoId: string) => {
            // By revision too: after a publish, a neighbor's set from the revision before isn't this one's.
            const key = peekKey(state.revisionId, photoId);
            if (requested.current.has(key)) return;
            requested.current.add(key);
            void fetchPeek(catalogApiHref, state.seriesSlug, photoId, state.revisionId).then((peek) => {
                if (isRevised(peek)) {
                    outdated.current = state.revisionId;
                    dropStalePages();
                } else if (peek !== null) setPeeks((current) => (current.has(key) ? current : new Map(current).set(key, peek)));
            });
        },
        [dropStalePages, catalogApiHref],
    );
    /** Ask for both, if a finger has gone down on the photograph. */
    const askForPeeks = useCallback(
        (state: ViewerChromeState | null) => {
            if (state === null || !engaged.current) return;
            for (const photoId of [state.previousPhotoId, state.nextPhotoId]) if (photoId !== null) askForPeek(state, photoId);
        },
        [askForPeek],
    );

    // A new photograph: announce its position, and if focus was inside the photograph that left, put it on the control for the direction moved.
    // Focus that was on the page itself (a swipe, or an arrow with nothing focused) stays there: a move never moves keyboard focus.
    useLayoutEffect(() => {
        if (chrome === null || chrome.photoId === shownPhoto.current) return;
        const first = shownPhoto.current === null;
        shownPhoto.current = chrome.photoId;
        // Every photograph shown can peek back in once the Viewer moves on from it.
        const { image, accent } = chrome;
        const key = peekKey(chrome.revisionId, chrome.photoId);
        const left = shownKey.current;
        shownKey.current = key;
        requested.current.add(key);
        setPeeks((current) => (current.has(key) ? current : new Map(current).set(key, { image, accent })));
        if (first) return;
        setZoomed(false);
        setOffline(null);
        setLate(null);
        announce(moveText(chrome.position, chrome.total, chrome.title, chrome.description), { settle: true });
        const root = rootRef.current;
        const moved = movedWith.current;
        movedWith.current = null;
        // Before paint: the settle goes on on the new photograph's track, or a move by a control slides in now.
        pendingRef.current = null;
        setPending(null);
        const motion = motionRef.current;
        if (motion !== null && !reduced) {
            // The photograph left slides out beside this one, and is beside the stage until the slide lands.
            const slide = ++slides.current;
            // Pressed on before the last one had left the screen: that one goes on beyond it, so the stage is never bare.
            const step = moved?.direction ?? null;
            setLeaving((last) => (left === null || step === null ? null : { key: left, step, before: last?.step === step && !moved?.far ? last.key : null, far: moved?.far ?? false }));
            root?.toggleAttribute('data-waited', performance.now() - askedAt.current > WAITED_MS);
            motion.arrive(step, () => {
                if (slides.current !== slide) return;
                setLeaving(null);
                root?.removeAttribute('data-waited');
            });
            motion.wordsIn();
        }
        // Read past the photograph's top, the next would come in part hidden under the bar: the page goes back up to it.
        // Not with the technical details open, where the visitor is comparing them from one photograph to the next, unless
        // this one has none to compare.
        const [top, bar] = [STAGE_SELECTOR, 'header'].map((selector) => root?.querySelector(selector)?.getBoundingClientRect());
        const comparing = technicalOpen && root?.querySelector('[data-viewer-focus="technical"]') != null;
        if (root && top && bar && !comparing && top.top < bar.bottom - 1) {
            (root instanceof HTMLDialogElement ? root : window).scrollTo({ top: 0, behavior: reduced ? 'instant' : 'smooth' });
        }
        const active = document.activeElement;
        const lost = moved?.held != null && !moved.held.isConnected;
        if (root && lost && (active === null || active === document.body)) {
            root.querySelector<HTMLElement>(`[data-viewer-step="${moved.direction}"]`)?.focus();
        }
    }, [chrome, reduced, announce, technicalOpen]);

    // A photograph whose file fails says so here too, as its box does for the eye. After the move's words, never in their place.
    const failed = chrome?.failed ?? false;
    useEffect(() => {
        if (failed) announce(failedText(settling.current), { settle: settling.current !== null });
    }, [failed, chrome?.photoId, announce]);

    // Once engaged, each photograph shown asks for its neighbors, so the next swipe has them peeking in.
    useEffect(() => {
        if (!reduced) askForPeeks(chrome);
    }, [chrome, reduced, askForPeeks]);

    // Once the Viewer is idle, the neighbors' pages (their RSC payloads, no image: that is `ahead`), so a move's page is usually there
    // by the time its settle lands, and the words change with it. Next keeps one request per page however often it's asked.
    // Keyed on the revision too, so after a publish's refresh lands the neighbors are prefetched again from the revision
    // served (bug 5). Nothing ahead when the visitor saves data (#174), or while the photograph isn't there.
    const previousHref = chrome?.previousHref ?? null;
    const nextHref = chrome?.nextHref ?? null;
    const revisionId = chrome?.revisionId ?? null;
    // When Next drops a neighbor's prefetched page (a refresh, or its own expiry), it's asked for again once idle.
    useEffect(() => {
        if (unavailable || (previousHref === null && nextHref === null) || savesData()) return;
        let live = true;
        const cancels: (() => void)[] = [];
        const ahead = (href: string) =>
            router.prefetch(href, {
                ...FULL_PREFETCH,
                onInvalidate: () => {
                    if (live && !savesData()) cancels.push(whenIdle(() => live && ahead(href)));
                },
            });
        cancels.push(
            whenIdle(() => {
                for (const href of [nextHref, previousHref]) if (href !== null) ahead(href);
            }),
        );
        return () => {
            live = false;
            for (const cancel of cancels) cancel();
        };
    }, [previousHref, nextHref, revisionId, unavailable, router]);

    /** What the modal's opening and closing movements read, kept current. No movement under reduced motion. */
    const flight = useRef({ reduced, linkOf });
    useLayoutEffect(() => {
        flight.current = { reduced, linkOf };
    }, [reduced, linkOf]);
    const linkShown = (closing = false) => (shownPhoto.current === null ? null : (flight.current.linkOf?.(shownPhoto.current, closing) ?? null));
    // The modal's history entry keeps no scroll offset: the browser's would be the series page's under it, and a reload
    // shows the photograph's own page, which starts at its top. That page's own offset is kept again from when it's left.
    // Each entry has its own setting, but a new one starts with the last one's, so the page that follows is put right.
    useEffect(() => {
        const keep = () => {
            window.history.scrollRestoration = 'auto';
        };
        if (mode === 'modal') window.history.scrollRestoration = 'manual';
        else window.addEventListener('pagehide', keep);
        return () => {
            window.removeEventListener('pagehide', keep);
            keep();
        };
    }, [mode]);

    // Before the stage's motion and the open dialog, whose own cleanups put the photograph to rest and close the dialog: it's
    // still where the visitor saw it, part way through a move included.
    useLayoutEffect(
        () => () => {
            const root = rootRef.current ?? null;
            const link = linkShown(true);
            if (root === null || flight.current.reduced) return;
            if (root instanceof HTMLDialogElement) returnTo(root, link);
            else if (shownPhoto.current !== null) returnToPage(root, shownPhoto.current);
        },
        [],
    );

    // The stage's motion, on the root, which outlives every move. Reduced motion drops any slide in flight.
    useLayoutEffect(() => {
        const root = rootRef.current;
        if (root === null) return;
        const motion = new StageMotion(root);
        motionRef.current = motion;
        return () => {
            motion.dispose();
            if (motionRef.current === motion) motionRef.current = null;
        };
    }, []);
    useEffect(() => {
        if (reduced) motionRef.current?.reset();
    }, [reduced]);

    // Escape while zoomed only resets the zoom (#178). The key comes before the dialog's cancel, which it then swallows.
    const zoomedRef = useRef(zoomed);
    const escapeTook = useRef(false);
    const escapeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(
        () => () => {
            if (escapeTimer.current !== null) clearTimeout(escapeTimer.current);
        },
        [],
    );
    /** Whether focus was in the zoomed region when its zoom was asked to reset, read before the reset takes its tabIndex. */
    const zoomFocus = useRef(false);
    const noteZoomFocus = useCallback(() => {
        const stage = rootRef.current?.querySelector(STAGE_SELECTOR);
        zoomFocus.current = zoomedRef.current && stage != null && stage.contains(document.activeElement);
    }, []);
    // Reads the motion setting as it is at the press, so it stays the same function when the setting changes: the open
    // dialog's effect hangs on it (unzoom), and would close the modal and open it again.
    const noteZoomBox = useCallback(() => {
        zoomedFrom.current = flight.current.reduced ? null : zoomStart(rootRef.current?.querySelector(STAGE_SELECTOR) ?? null);
    }, []);
    const unzoom = useCallback(() => {
        noteZoomFocus();
        if (zoomedRef.current) noteZoomBox();
        zoomedRef.current = false;
        setZoomed(false);
    }, [noteZoomFocus, noteZoomBox]);

    // A photograph whose file fails while zoomed has nothing left to enlarge, and Retry shows it fitted, as it opens.
    // Nor is there anything left to look at alone, so what a tap cleared away comes back with the failure.
    const nothingToZoom = chrome !== null && !chrome.hasImage;
    useLayoutEffect(() => {
        if (!nothingToZoom) return;
        noteZoomFocus();
        zoomedRef.current = false;
        setZoomed(false);
        showAround();
    }, [nothingToZoom, noteZoomFocus, showAround]);

    /** Close, while it holds the focus a pointer's open gave it, which nobody asked to see. */
    const givenFocus = useRef<Element | null>(null);
    // The modal: open it once the shell holds the controls (or the unavailable state), so showModal() moves focus inside.
    const ready = chrome !== null || unavailable;
    useLayoutEffect(() => {
        const dialog = rootRef.current;
        if (mode !== 'modal' || !ready || !(dialog instanceof HTMLDialogElement)) return;
        const onCancel = (event: Event) => {
            event.preventDefault();
            if (escapeTook.current || zoomedRef.current) {
                escapeTook.current = false;
                if (zoomedRef.current) unzoom();
                return;
            }
            close();
        };
        dialog.addEventListener('cancel', onCancel);
        dialog.addEventListener('close', close);
        if (!dialog.open) {
            dialog.showModal();
            if (dialog.contains(document.activeElement)) {
                focusAfterPress(document.activeElement as HTMLElement, { preventScroll: true });
                if (pressedByPointer()) givenFocus.current = document.activeElement;
            }
            if (!flight.current.reduced) openFrom(dialog, linkShown());
        }
        return () => {
            dialog.removeEventListener('cancel', onCancel);
            dialog.removeEventListener('close', close);
            if (dialog.open) dialog.close();
        };
    }, [mode, ready, close, unzoom]);

    // Zoom opens on the photograph's middle, where its subject usually is, and high on an upright one, where a portrait's
    // face is. A double-tap runs this too (flushSync), before it measures and scrolls on to the place tapped, so the
    // finger's place still wins.
    useLayoutEffect(() => {
        const stage = zoomed ? rootRef.current?.querySelector<HTMLElement>(`${STAGE_SELECTOR}[data-zoomed]`) : null;
        if (!stage) return;
        // Chromium scrolls no box that clips, as the stage does under two fingers and while the photograph shrinks (zoomGrow).
        stage.style.overflowY = '';
        stage.scrollLeft = (stage.scrollWidth - stage.clientWidth) / 2;
        const photograph = stage.querySelector<HTMLElement>(CURRENT_SELECTOR);
        const upright = photograph !== null && photograph.offsetHeight > photograph.offsetWidth;
        stage.scrollTop = (stage.scrollHeight - stage.clientHeight) * (upright ? UPRIGHT_PLACE : 0.5);
        // With nothing to either side, a sideways drag is a swipe, as it is unzoomed (StoryViewer.module.css).
        stage.toggleAttribute('data-narrow', !pansSideways(rootRef.current));
        return () => stage.removeAttribute('data-narrow');
    }, [zoomed]);

    useZoomPlace(rootRef, zoomed, chrome);

    // The photograph grows into its new size from the one it had. After this task and before the paint, since a double-tap
    // scrolls on to its place once this effect has run.
    useLayoutEffect(() => {
        const from = zoomedFrom.current;
        zoomedFrom.current = null;
        if (from === null) return;
        queueMicrotask(() => {
            const stage = rootRef.current?.querySelector<HTMLElement>(STAGE_SELECTOR);
            if (stage) growFrom(stage, from);
        });
    }, [zoomed]);

    // Its page came before it had shrunk: it goes on on its way out, once it's beside the stage.
    useLayoutEffect(() => {
        const left = leftZoomed.current;
        const stage = rootRef.current?.querySelector<HTMLElement>(STAGE_SELECTOR);
        if (left === null || leaving === null || !stage) return;
        leftZoomed.current = null;
        const elapsed = performance.now() - left.at;
        if (elapsed < DURATION_MS.base) growFrom(stage, left.from, `[data-viewer-peek='${leaving.step === 'next' ? 'previous' : 'next'}']`, elapsed);
    }, [leaving]);

    // When the zoomed region resets with focus in it, its tabIndex goes and focus would drop to the body: put it on Zoom.
    const wasZoomed = useRef(false);
    useLayoutEffect(() => {
        const was = wasZoomed.current;
        wasZoomed.current = zoomed;
        const root = rootRef.current;
        if (!was || zoomed || root === null) return;
        const stage = root.querySelector(STAGE_SELECTOR);
        const active = document.activeElement;
        const fromStage = zoomFocus.current || (stage !== null && active !== null && stage.contains(active));
        zoomFocus.current = false;
        // Still in the region, or already dropped to the body by the browser's focus fixup.
        const dropped = active === null || active === document.body || !active.isConnected || (stage !== null && stage.contains(active));
        if (fromStage && dropped) root.querySelector<HTMLElement>('[data-viewer-zoom]')?.focus({ preventScroll: true });
    }, [zoomed]);

    const stepRef = useRef(step);
    const engage = useCallback(() => {
        if (reduced) return;
        engaged.current = true;
        setTouched(true);
        askForPeeks(chrome);
    }, [reduced, askForPeeks, chrome]);
    useEffect(() => {
        zoomedRef.current = zoomed;
        stepRef.current = step;
        swipeShell.current = {
            zoomed: () => pansSideways(rootRef.current),
            // Zoomed, there's no strip to follow the finger: the move comes at the lift.
            motion: !reduced && !zoomed,
            previous: chrome?.previousHref != null,
            next: chrome?.nextHref != null,
            online: () => !offlineNow(),
            pending: () => pendingRef.current !== null,
            step,
            engage,
        };
    }, [zoomed, step, reduced, chrome, engage]);

    // A photograph from another revision than the last one shown means a publish: drop the pages prefetched before it.
    // So does a peek's 409 that came while a move was on its way. Before the press below, which may start a move.
    useEffect(() => {
        if (chrome === null) return;
        const before = shownRevision.current;
        shownRevision.current = chrome.revisionId;
        if (before !== null && before !== chrome.revisionId) outdated.current = before;
        dropStalePages();
    }, [chrome, dropStalePages]);

    // The press remembered while the last move was on its way runs once its photograph is in, with that one's
    // neighbors. After the effect above, so it runs with this photograph's step.
    useEffect(() => {
        const direction = queued.current;
        if (direction === null || pendingRef.current !== null) return;
        queued.current = null;
        stepRef.current(direction);
    }, [chrome]);

    /**
     * Focus on something the photograph renders, and the zoomed photograph's scroll, kept across a path that remounts
     * the photograph without a move (the revision check's replace): by the element's `data-viewer-*` hook, put back
     * once the photograph reports again, as a move's control is (movedWith).
     */
    const heldFocus = useRef<{ selector: string | null; scroll: { left: number; top: number } | null } | null>(null);
    const keepFocus = useCallback(() => {
        const root = rootRef.current;
        if (root === null) return;
        const active = document.activeElement;
        const hook = active instanceof Element && root.contains(active) ? [...active.attributes].find((attribute) => attribute.name.startsWith('data-viewer-')) : undefined;
        const stage = root.querySelector<HTMLElement>(STAGE_SELECTOR);
        heldFocus.current = {
            selector: hook === undefined ? null : `[${hook.name}="${hook.value.replace(/["\\]/g, '\\$&')}"]`,
            scroll: stage !== null && stage.hasAttribute('data-zoomed') ? { left: stage.scrollLeft, top: stage.scrollTop } : null,
        };
    }, []);
    useLayoutEffect(() => {
        const held = heldFocus.current;
        const root = rootRef.current;
        if (held === null || chrome === null || root === null || unavailable) return;
        const active = document.activeElement;
        if (active !== null && active !== document.body && active.isConnected) return;
        heldFocus.current = null;
        const stage = root.querySelector<HTMLElement>(STAGE_SELECTOR);
        if (held.scroll !== null && stage !== null) {
            stage.scrollLeft = held.scroll.left;
            stage.scrollTop = held.scroll.top;
        }
        if (held.selector !== null) root.querySelector<HTMLElement>(held.selector)?.focus({ preventScroll: true });
    }, [chrome, unavailable]);

    /**
     * The 30 s check said another revision is served (bug 5). Once no move is on its way, the pages prefetched before it
     * go (dropStalePages), and this photograph renders again in the revision served: through a refresh, or, on a page
     * no move has left yet, through a replace to the same URL. A refresh there would re-render the directly loaded
     * route, where a photograph the publish dropped lands on the site's not-found page outside the Viewer; the replace
     * comes back through the intercepted route, as a move does, where it lands on ViewerUnavailable. The arrival in
     * the new revision then drops the prefetched pages as any move into a new revision does.
     */
    const revised = useCallback(
        (revision: string, photo: PeekPhotoState | null) => {
            // Only when the photograph isn't there as the page has it: a publish elsewhere is a refresh, which remounts
            // nothing and keeps focus (#178 review). The replace remounts the photograph, so focus is kept for it.
            const leaves = photo === 'gone' || photo === 'renamed';
            if (leaves && mode === 'page' && !movedOnce.current && pendingRef.current === null) {
                if (revisitedFrom.current === revision) return;
                revisitedFrom.current = revision;
                movedOnce.current = true;
                keepFocus();
                router.replace(`${window.location.pathname}${window.location.search}`, { scroll: false });
                return;
            }
            outdated.current = revision;
            dropStalePages();
        },
        [mode, router, dropStalePages, keepFocus],
    );

    // Every visitor's Viewer asks whether its revision is still served (bug 5): every REVISION_CHECK_MS while the tab is
    // visible, and at once when it's visible again, but never at load (#6). No gates: a keyboard or mouse visitor, who
    // never touches the photograph, fetches no peeks, so this is the only way they learn of a publish. The interval
    // outlives moves and reads the photograph shown when it fires. A 200 says only yes, and is never kept as a peek.
    const visible = useDocumentVisible();
    const chromeRef = useRef(chrome);
    const revisedRef = useRef(revised);
    useEffect(() => {
        chromeRef.current = chrome;
        revisedRef.current = revised;
    }, [chrome, revised]);
    const wasHidden = useRef(false);
    const checking = useRef(false);
    useEffect(() => {
        if (!visible) {
            wasHidden.current = true;
            return;
        }
        if (unavailable) return;
        let live = true;
        const check = () => {
            const state = chromeRef.current;
            // One check at a time: a slow answer skips the next tick rather than piling up behind it.
            if (state === null || unavailableRef.current || checking.current) return;
            checking.current = true;
            void fetchPeek(catalogApiHref, state.seriesSlug, state.photoId, state.revisionId)
                .then((answer) => {
                    if (live && isRevised(answer)) revisedRef.current(state.revisionId, answer.revised);
                })
                .finally(() => {
                    checking.current = false;
                });
        };
        if (wasHidden.current) check();
        wasHidden.current = false;
        const timer = setInterval(check, REVISION_CHECK_MS);
        return () => {
            live = false;
            clearInterval(timer);
        };
    }, [visible, unavailable, catalogApiHref]);

    // One photograph's file ahead, the way the visitor is going, so the next comes sharp and not as its blur: once they
    // have moved, or are on an arrow, and only when the photograph here is in and the Viewer idle. Never on a first load
    // (#6), saving data (#174), offline or zoomed. A finger's photographs come beside the stage, files and all (9a).
    const aheadId = (headed === 'next' ? chrome?.nextPhotoId : headed === 'previous' ? chrome?.previousPhotoId : null) ?? null;
    const aheadKey = revisionId === null || aheadId === null || touched || zoomed || unavailable || savesData() ? null : peekKey(revisionId, aheadId);
    /** The one whose turn has come, by peekKey. */
    const [aheadNow, setAheadNow] = useState<string | null>(null);
    useEffect(() => {
        if (aheadKey === null || aheadId === null) return;
        const image = rootRef.current?.querySelector<HTMLImageElement>(`${CURRENT_SELECTOR} img`);
        let cancel = () => {};
        const wait = () => {
            cancel = whenIdle(() => {
                if (chromeRef.current === null) return;
                askForPeek(chromeRef.current, aheadId);
                setAheadNow(aheadKey);
            });
        };
        if (!image || image.complete) wait();
        else image.addEventListener('load', wait, { once: true });
        return () => {
            image?.removeEventListener('load', wait);
            cancel();
        };
    }, [aheadKey, aheadId, askForPeek]);
    /** Off the page, where the file it picks is the one the photograph will ask for (the same markup and sizes), and it stops with its turn. */
    const [offPage] = useState(() => (typeof document === 'undefined' ? null : document.createElement('div')));

    // Back online, the notice goes and the move it named is made, the last one asked for. One cut off on its way goes on
    // by itself (pageRequests). Neither while the visitor is zoomed in, perhaps long after the press: once the zoom ends.
    const online = useOnline();
    useEffect(() => {
        if (!online || offline === null || zoomed) return;
        setOffline(null);
        if (pendingRef.current === null) step(offline);
    }, [online, offline, zoomed, step]);
    // The page of one cut off is held with it: it comes by itself as soon as the connection is back.
    useEffect(() => {
        const state = chromeRef.current;
        const target = state && pending && targetOf(state, pending.move);
        if (zoomed && state && target) return holdPage(photoHref(state.seriesSlug, target));
    }, [zoomed, pending, photoHref]);

    // The connection went while a move was on its way: its page waits for it (pageRequests), and meanwhile the photograph
    // that is here stands in its place with its own number, and the notice says why.
    useEffect(() => {
        if (online || pending === null) return;
        queued.current = null;
        motionRef.current?.reset();
        sayOffline(pending.move);
    }, [online, pending, sayOffline]);

    // Or the connection says nothing and the page doesn't come: the controls answer again. If it does come, it shows.
    useEffect(() => {
        if (!online || pending === null || (zoomed && offline !== null)) return;
        const timer = setTimeout(() => {
            pendingRef.current = null;
            queued.current = null;
            setPending(null);
            motionRef.current?.reset();
            setLate(pending.move);
            announce(lateText(pending.move));
        }, MOVE_WAIT_MS);
        return () => clearTimeout(timer);
    }, [online, pending, zoomed, offline, announce]);

    // ViewerUnavailable in place of a photograph (#178): nothing is on its way any more, the controls for a photograph
    // that isn't there go, focus moves to its heading (after showModal() in the modal), and the region says what happened.
    const reportUnavailable = useCallback((showing: boolean) => {
        unavailableRef.current = showing;
        setUnavailable(showing);
    }, []);
    useEffect(() => {
        if (!unavailable) return;
        // Reached by a move in the modal: the series page under it is from before the publish, so Back would land on
        // it as it was. A refresh brings it up to date, and the unavailable state stays (#178 review).
        if (mode === 'modal' && pendingRef.current !== null) router.refresh();
        pendingRef.current = null;
        setPending(null);
        queued.current = null;
        movedWith.current = null;
        motionRef.current?.reset();
        unzoom();
        setOffline(null);
        setLate(null);
        rootRef.current?.querySelector<HTMLElement>('[data-viewer-unavailable-heading]')?.focus({ preventScroll: true });
        announce(UNAVAILABLE_ANNOUNCEMENT, { settle: true });
    }, [unavailable, announce, unzoom, mode, router]);

    // A photograph rendered under a former slug of its series (a rename mid-visit, through the intercepted route) moves
    // the address to its canonical URL, in place: nothing is fetched or remounted (#178 review).
    useEffect(() => {
        if (chrome === null || unavailable || typeof window === 'undefined') return;
        const canonical = new URL(photoHref(chrome.seriesSlug, chrome.photoId), window.location.href);
        const here = window.location.pathname;
        if (canonical.pathname === here || !isViewerPath(here)) return;
        // Only this photograph under another slug: never an address a navigation in flight has already moved on to.
        if (here.replace(/\/$/, '').split('/').pop() !== chrome.photoId) return;
        window.history.replaceState(window.history.state, '', `${canonical.pathname}${window.location.search}${window.location.hash}`);
    }, [chrome, unavailable, photoHref]);

    /** Where the last arrow press is taking the zoomed photograph, so quick presses add up while it still glides there. */
    const panning = useRef<{ left: number; top: number; until: number } | null>(null);
    // A wheel, a drag, a change of zoom or another photograph ends the glide, so the next arrow starts from where the photograph is.
    useEffect(() => {
        const root = rootRef.current;
        const stop = () => {
            panning.current = null;
        };
        stop();
        root?.addEventListener('wheel', stop, { capture: true, passive: true });
        root?.addEventListener('pointerdown', stop, true);
        return () => {
            root?.removeEventListener('wheel', stop, true);
            root?.removeEventListener('pointerdown', stop, true);
        };
    }, [zoomed, chrome?.photoId]);
    /**
     * An arrow while zoomed moves the photograph (panForKey), wherever focus is but on the photograph itself, which
     * scrolls natively, and in the reading area, where Up and Down are the page's. True once it has moved it: at an
     * edge the key is left alone, so Up and Down go on to the page, as they do from the photograph.
     */
    const panZoomed = useCallback(
        (event: KeyboardEvent): boolean => {
            const pan = panForKey(event);
            const stage = rootRef.current?.querySelector<HTMLElement>(`${STAGE_SELECTOR}[data-zoomed]`);
            if (pan === null || !stage) return false;
            const active = document.activeElement;
            if (active !== null && (stage.contains(active) || active.closest('[data-viewer-reading]') !== null)) return false;
            const from = panning.current !== null && event.timeStamp < panning.current.until ? panning.current : { left: stage.scrollLeft, top: stage.scrollTop };
            const within = (value: number, range: number) => Math.min(Math.max(value, 0), Math.max(range, 0));
            const left = within(from.left + pan.x * PAN_STEP, stage.scrollWidth - stage.clientWidth);
            const top = within(from.top + pan.y * PAN_STEP, stage.scrollHeight - stage.clientHeight);
            if (left === from.left && top === from.top) return false;
            panning.current = { left, top, until: event.timeStamp + PAN_SETTLE_MS };
            stage.scrollTo({ left, top, behavior: reduced ? 'auto' : 'smooth' });
            return true;
        },
        [reduced],
    );

    // Keys come from the document in both modes, so they still work when focus falls to the body under the open
    // modal (Tab past the end, or a tap on the photograph in WebKit). In the modal, a key aimed anywhere but the
    // body or the dialog is someone else's; the inert page behind it can't hold focus anyway.
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (mode === 'modal') {
                const root = rootRef.current;
                const target = event.target;
                const inside = root !== null && target instanceof Node && root.contains(target);
                if (!inside && target !== document.body) return;
                // Opened with a pointer, then one of the Viewer's keys: the browser would draw Close's ring at that key and keep it for the
                // whole series. Focus goes to the dialog itself, and the next Tab lands on Close, ring and all.
                if (root !== null && givenFocus.current !== null && (event.key === 'Tab' || panForKey(event) !== null || endForKey(event) !== null || zoomForKey(event) !== null)) {
                    if (event.key !== 'Tab' && givenFocus.current === document.activeElement) {
                        root.tabIndex = -1;
                        root.focus({ preventScroll: true });
                    }
                    givenFocus.current = null;
                }
            }
            if (event.key === 'Escape') {
                // A fresh Escape: whatever the last one took, this one decides afresh.
                escapeTook.current = false;
                if (event.isComposing || event.defaultPrevented) return;
                if (!zoomedRef.current) {
                    if (mode === 'page') pressClose(rootRef.current, event);
                    return;
                }
                event.preventDefault();
                escapeTook.current = true;
                // Its cancel, if the browser sends one, comes with the key; after that the next cancel is the visitor's.
                if (escapeTimer.current !== null) clearTimeout(escapeTimer.current);
                escapeTimer.current = setTimeout(() => {
                    escapeTimer.current = null;
                    escapeTook.current = false;
                }, 0);
                unzoom();
                return;
            }
            const zoom = zoomForKey(event);
            if (zoom !== null) {
                event.preventDefault();
                if (zoom !== zoomedRef.current) doubleTapRef.current();
                return;
            }
            if (zoomedRef.current) {
                // Home and End scroll the zoomed photograph, or the page.
                if (endForKey(event) !== null) return;
                if (panZoomed(event)) event.preventDefault();
                // With nothing to either side, Left and Right move on, as they do unzoomed.
                if (event.defaultPrevented || pansSideways(rootRef.current)) return;
            }
            const move = stepForKey(event, false) ?? endForKey(event);
            if (move === null) return;
            // Read down the page, Home and End are its own.
            if (wayOf(move) !== move && ((mode === 'modal' ? rootRef.current : document.scrollingElement)?.scrollTop ?? 0) > 1) return;
            event.preventDefault();
            stepRef.current(move);
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [mode, unzoom, panZoomed]);

    // A double-tap on the photograph is Zoom, and does nothing where Zoom does nothing (no usable set, or a file that failed), so it can't leave
    // the shell zoomed with nothing on screen to show it, which would stop the swipe.
    const hasImage = chrome?.hasImage ?? false;
    const toggleZoom = useCallback(() => {
        noteZoomFocus();
        noteZoomBox();
        setZoomed((value) => !value);
    }, [noteZoomFocus, noteZoomBox]);
    const doubleTapRef = useRef<() => void>(() => undefined);
    useEffect(() => {
        doubleTapRef.current = hasImage ? toggleZoom : () => undefined;
    }, [hasImage, toggleZoom]);
    const tapRef = useRef<() => void>(() => undefined);
    useEffect(() => {
        tapRef.current = hasImage ? () => setBare((value) => !value) : () => undefined;
    }, [hasImage]);
    useDoubleTap(rootRef, { toggleRef: doubleTapRef, tapRef, photoId: chrome?.photoId ?? null });
    // What a tap cleared away comes back with the next tap, a move (step), a key, a mouse, or a scroll of the page. Never on
    // a timer. It takes no touch meanwhile, so a tap where Close was only brings it back; a screen reader still presses it.
    useEffect(() => {
        const root = rootRef.current;
        if (!bare || root === null) return;
        const onStage = (event: Event) => event.target instanceof Element && event.target.closest(STAGE_SELECTOR) !== null;
        const unlessOnStage = (event: Event) => {
            if (!onStage(event)) showAround();
        };
        const onPointer = (event: PointerEvent) => {
            if (event.pointerType === 'mouse') showAround();
        };
        document.addEventListener('keydown', showAround, true);
        document.addEventListener('scroll', unlessOnStage, true);
        root.addEventListener('click', unlessOnStage);
        root.addEventListener('pointermove', onPointer);
        return () => {
            document.removeEventListener('keydown', showAround, true);
            document.removeEventListener('scroll', unlessOnStage, true);
            root.removeEventListener('click', unlessOnStage);
            root.removeEventListener('pointermove', onPointer);
        };
    }, [bare, showAround]);
    // A mouse's double-click is the same Zoom, and it drags the zoomed photograph.
    useMousePan(rootRef, doubleTapRef);

    // Two fingers spreading on the photograph are Zoom as well.
    const pinchShell = useRef<PinchShell>({ ready: () => false, motion: false, toggle: () => undefined });
    useEffect(() => {
        pinchShell.current = { ready: () => hasImage && !unavailableRef.current && pendingRef.current === null, motion: !reduced, toggle: toggleZoom };
    }, [hasImage, reduced, toggleZoom]);
    usePinchZoom(rootRef, pinchShell);

    // On a phone, pulling the photograph down closes the modal too. The page keeps the browser's own pull to reload.
    const pullShell = useRef<PullShell>({ ready: () => false, motion: false, close });
    useEffect(() => {
        pullShell.current = {
            ready: () => !zoomedRef.current && !unavailableRef.current && pendingRef.current === null && !closing.current && !isPinched(window.visualViewport?.scale),
            motion: !reduced,
            close,
        };
    }, [reduced, close]);
    usePullClose(rootRef, pullShell, mode === 'modal');

    const actions = useMemo<ViewerChromeActions>(() => ({ step: (direction) => step(direction), toward: setHeaded, close }), [step, close]);
    const busy = pending !== null;
    // What's beside the stage: every peek once a finger has been on the photograph, else only the one sliding out.
    const besideStage = useMemo<ReadonlyMap<string, ViewerPeek>>(() => {
        if (reduced) return NO_PEEKS;
        if (touched) return peeks;
        const peek = leaving === null ? undefined : peeks.get(leaving.key);
        return leaving === null || peek === undefined ? NO_PEEKS : new Map([[leaving.key, peek]]);
    }, [reduced, touched, peeks, leaving]);
    /** The photograph left before the last one, while it is still on its way out. */
    const farther = useMemo(() => {
        const key = leaving?.far ? leaving.key : leaving?.before;
        const peek = key == null ? undefined : peeks.get(key);
        return leaving === null || peek === undefined ? null : { side: leaving.step === 'next' ? ('previous' as const) : ('next' as const), peek, near: leaving.far };
    }, [peeks, leaving]);
    const context = useMemo<ViewerShellContext>(
        () => ({
            mode,
            claimed: chrome !== null,
            zoomed,
            headingId,
            report,
            technicalOpen,
            setTechnicalOpen,
            peeks: besideStage,
            farther,
            busy,
            reportUnavailable,
            close,
        }),
        [mode, chrome, zoomed, headingId, report, technicalOpen, besideStage, farther, busy, reportUnavailable, close],
    );
    // The counter, the accents and the arrows' ends show a move once it's decided, before its photograph arrives, the
    // accent from every peek the shell has, beside the stage or not. Under reduced motion nothing slides, so they
    // change when it arrives, as before 9a.
    const shown = useMemo<ViewerChromeState | null>(() => {
        if (chrome === null || pending === null || offline !== null || reduced || pending.from !== chrome.photoId) return chrome;
        const to = targetOf(chrome, pending.move);
        const peek = to === null ? undefined : peeks.get(peekKey(chrome.revisionId, to));
        const position = pending.move === 'first' ? 1 : pending.move === 'last' ? chrome.total : chrome.position + (pending.direction === 'next' ? 1 : -1);
        // The arrows read only whether an href is there, and a press now is remembered (step), so the arriving
        // photograph's place says which ends to show: its own neighbors' hrefs come with its page.
        const toward = pending.direction === 'next' ? chrome.nextHref : chrome.previousHref;
        return {
            ...chrome,
            position,
            accent: peek === undefined ? chrome.accent : peek.accent,
            previousHref: position > 1 ? toward : null,
            nextHref: position < chrome.total ? toward : null,
        };
    }, [chrome, pending, offline, peeks, reduced]);
    /** The notice's direction: back online it's no longer so, though the move may still wait for the zoom to end. */
    const offlineNote = online ? null : offline;
    const surface = (shown?.accent ? { '--cc-accent': shown.accent } : undefined) as CSSProperties | undefined;

    const ahead = online && aheadKey !== null && aheadKey === aheadNow ? peeks.get(aheadKey)?.image : null;
    const body = (
        <ViewerContext.Provider value={context}>
            {shown !== null && !unavailable && (
                <ViewerChrome state={shown} mode={mode} headingId={headingId} zoomed={zoomed} onZoom={toggleZoom} actions={actions} />
            )}
            {children}
            {ahead && offPage && createPortal(<ResponsivePhoto key={aheadKey} asset={ahead} alt="" sizes={fitSizes(ahead.width, ahead.height)} loading="eager" fetchPriority="low" />, offPage)}
            {/* By the controls (#178): the stage's foot, between Previous and Next. Named in the region too. */}
            {(offlineNote ?? late) !== null && !unavailable && (
                <p className={styles.offline} data-viewer-offline="" data-faded={offlineNote !== null && offlineFaded ? '' : undefined}>
                    {offlineNote !== null ? offlineText(offlineNote) : late !== null && lateText(late)}
                </p>
            )}
            {/* The same place says a press met an end, for the eye: the region has said it. */}
            {end !== null && shown !== null && !unavailable && (
                <p className={styles.offline} data-viewer-end="" aria-hidden="true">
                    {boundaryText(end, shown.seriesTitle)}
                </p>
            )}
            {/* The leaving photograph's words, over the new ones for the 70 ms of their fade out (StageMotion.wordsIn). Empty otherwise. */}
            <div className={styles.leaving} data-viewer-leaving="" aria-hidden="true" />
            <p className="sr-only" role="status" aria-live="polite" data-viewer-announcer="">
                {message}
            </p>
        </ViewerContext.Provider>
    );

    if (mode === 'modal') {
        return (
            <dialog
                ref={(node) => {
                    rootRef.current = node;
                }}
                data-surface="viewer"
                data-viewer-mode="modal"
                data-pinched={pinched ? '' : undefined}
                data-bare={bare ?? undefined}
                aria-labelledby={headingId}
                className={styles.viewer}
                style={surface}
            >
                {body}
            </dialog>
        );
    }
    return (
        <main
            ref={(node) => {
                rootRef.current = node;
            }}
            data-surface="viewer"
            data-viewer-mode="page"
            data-pinched={pinched ? '' : undefined}
            data-bare={bare ?? undefined}
            className={styles.viewer}
            style={surface}
        >
            {body}
        </main>
    );
}
