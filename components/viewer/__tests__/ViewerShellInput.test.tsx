import fs from 'node:fs';
import path from 'node:path';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIVE_HOLD_MS } from '@/components/liveMessage';
import type { PublishedViewerPhoto, ViewerImage } from '@/lib/catalog/projections/viewer';
import { VARIANT_FORMATS, VARIANT_WIDTHS } from '@/lib/identity/variants';
import { mediaUrl } from '@/lib/media/url';
import { setPrefersReducedMotion } from '@/test/matchMedia';
import StoryViewer from '../StoryViewer';
import { watchPresses } from '../pressFocus';
import ViewerShell, { MOVE_WAIT_MS, OFFLINE_NOTICE_MS } from '../ViewerShell';
import * as pageRequests from '@/components/site/pageRequests';
import { lateText, offlineText } from '../viewerLabels';
import ViewerUnavailable from '../ViewerUnavailable';
import type { ViewerMode } from '../viewerContext';

// #178: the Viewer's input. The repeated end message (bug 3), the mouse swipe (bug 4), the revision check for
// stale neighbours (bug 5), the keys, the swipe's edges and resets, Escape while zoomed, the move's busy stage and its
// queue under reduced motion, the offline move, the unavailable photograph, the announcements' settle, and saveData.

const router = vi.hoisted(() => ({ replace: vi.fn(), back: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), forward: vi.fn() }));
const params = vi.hoisted(() => ({ value: { slug: 'fixture', photoId: '' } as Record<string, string> }));
vi.mock('next/navigation', () => ({ useRouter: () => router, useParams: () => params.value }));
vi.mock('next/link', () => ({
    useLinkStatus: () => ({ pending: false }),
    default: ({ href, replace, prefetch, children, ...rest }: { href: string; replace?: boolean; prefetch?: boolean | null; children: ReactNode }) => (
        <a href={href} data-replace={String(Boolean(replace))} data-prefetch={String(prefetch)} {...rest}>
            {children}
        </a>
    ),
}));

const showModal = vi.fn(function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
    this.querySelector<HTMLElement>('button, a[href]')?.focus();
});
const closeDialog = vi.fn(function (this: HTMLDialogElement) {
    if (!this.hasAttribute('open')) return;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
});
const setPointerCapture = vi.fn();
const fetchMock = vi.fn();
const REVISION = `rev_${'a'.repeat(64)}`;
const REVISED = `rev_${'b'.repeat(64)}`;

beforeAll(() => {
    Object.assign(HTMLDialogElement.prototype, { showModal, close: closeDialog });
    Object.assign(HTMLElement.prototype, { setPointerCapture });
});
afterAll(() => {
    delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture;
});

beforeEach(() => {
    vi.clearAllMocks();
    fetchMock.mockImplementation(async (url: string) => {
        const photoId = /photos\/([^/?]+)/.exec(url)?.[1] ?? '';
        return new Response(JSON.stringify({ revisionId: REVISION, photoId, image: null, accent: null }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    params.value = { slug: 'fixture', photoId: id(3) };
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
});

const id = (n: number) => `ph_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const photoHref = (n: number) => `/work/fixture/photo/${id(n)}`;

function imageOf(n: number): ViewerImage {
    const ref = { photoId: id(n), assetRevision: `sha256-${'3'.repeat(64)}`, profileId: 'p_0123456789abcdef' };
    const variants = {} as ViewerImage['variants'];
    for (const width of VARIANT_WIDTHS) {
        variants[width] = {} as (typeof variants)[typeof width];
        for (const format of VARIANT_FORMATS) variants[width][format] = { url: mediaUrl(ref, width, format), width: Number(width.slice(1)) };
    }
    return { width: 2400, height: 1600, assetRevision: ref.assetRevision, variants };
}

/** Photo n of 3, described, so a move's announcement can carry the description. */
function model(n: number, { withImage = false, revision = REVISION, technical = false } = {}): PublishedViewerPhoto {
    return {
        catalogRevision: revision,
        series: { id: 'ser_fixture', slug: 'fixture', title: 'Fixture series', accent: '#a0b0c0' },
        photo: {
            id: id(n),
            title: `Fixture title ${n}`,
            description: `A described photograph, number ${n}.`,
            caption: null,
            alt: `A described photograph, number ${n}.`,
            descriptionPending: false,
            namedByPlace: false,
            image: withImage ? imageOf(n) : null,
            shareImage: null,
            accent: null,
            technical: technical ? { Make: 'Fixture Make' } : {},
        },
        position: n,
        total: 3,
        previousPhotoId: n > 1 ? id(n - 1) : null,
        nextPhotoId: n < 3 ? id(n + 1) : null,
        ends: [id(1), id(3)],
    };
}

type PhotoOptions = { withImage?: boolean; revision?: string; technical?: boolean; mount?: string };
function photo(n: number, options: PhotoOptions = {}) {
    const viewer = model(n, options);
    return (
        <StoryViewer
            key={`${options.mount ?? ''}${viewer.catalogRevision}/${viewer.photo.id}`}
            viewer={viewer}
            closeHref="/work/fixture"
            previousHref={viewer.previousPhotoId === null ? null : photoHref(n - 1)}
            nextHref={viewer.nextPhotoId === null ? null : photoHref(n + 1)}
            pendingCopy={null}
        />
    );
}

function renderShell(mode: ViewerMode, n: number, options: PhotoOptions = {}) {
    const view = render(<ViewerShell mode={mode}>{photo(n, options)}</ViewerShell>);
    return {
        ...view,
        move: (to: number, moved: PhotoOptions = options) => view.rerender(<ViewerShell mode={mode}>{photo(to, moved)}</ViewerShell>),
        show: (child: ReactNode) => view.rerender(<ViewerShell mode={mode}>{child}</ViewerShell>),
    };
}

const root = () => document.querySelector<HTMLElement>('[data-surface="viewer"]') as HTMLElement;
const announcer = () => document.querySelector('[data-viewer-announcer]') as HTMLElement;
const step = (name: 'Previous photograph' | 'Next photograph') => screen.getByRole('button', { name });
const stage = () => document.querySelector<HTMLElement>('[data-viewer-stage]') as HTMLElement;
const zoom = () => screen.getByRole('button', { name: 'Zoom' });
const advance = (ms: number) =>
    act(() => {
        vi.advanceTimersByTime(ms);
    });
/** Lets fetches resolve and their state land, under fake timers too. */
const flush = () =>
    act(async () => {
        for (let i = 0; i < 5; i++) await Promise.resolve();
    });

/**
 * Every time the live region's text became `text`, on the region itself: a text node added holding it, or a text
 * node's data changed to it. A screen reader speaks a polite region when it changes, so this counts what it hears.
 */
function listen(node: HTMLElement) {
    const heard: string[] = [];
    const observer = new MutationObserver((records) => take(records));
    const take = (records: MutationRecord[]) => {
        for (const record of records) {
            if (record.type === 'characterData') heard.push((record.target as Text).data);
            for (const added of record.addedNodes) heard.push(added.textContent ?? '');
        }
    };
    observer.observe(node, { childList: true, characterData: true, subtree: true });
    return {
        landings(text: string) {
            take(observer.takeRecords());
            return heard.filter((value) => value === text).length;
        },
        heard() {
            take(observer.takeRecords());
            return heard.filter((value) => value !== '');
        },
        stop: () => observer.disconnect(),
    };
}

function pointer(target: EventTarget, type: string, { x = 200, y = 300, pointerType = 'touch' }: { x?: number; y?: number; pointerType?: string } = {}) {
    const event = new PointerEvent(type, { pointerId: 1, clientX: x, clientY: y, pointerType, isPrimary: true, bubbles: true, cancelable: true });
    act(() => {
        target.dispatchEvent(event);
    });
}

/** A drag on the stage from `x`, `dx` across, by `pointerType`. */
function drag(dx: number, { x = 200, pointerType = 'touch' }: { x?: number; pointerType?: string } = {}) {
    pointer(stage(), 'pointerdown', { x, pointerType });
    pointer(stage(), 'pointermove', { x: x + dx / 2, pointerType });
    pointer(stage(), 'pointerup', { x: x + dx, pointerType });
}

describe('Home, End, plus, minus and nought', () => {
    const press = (mode: ViewerMode, key: string, more = {}) => fireEvent.keyDown(mode === 'modal' ? root() : document.body, { key, ...more });

    it.each(['page', 'modal'] as const)('in the %s, End goes to the last photograph and Home to the first, and at an end they say so', (mode) => {
        const { move } = renderShell(mode, 1);
        expect(press(mode, 'End')).toBe(false);
        expect(router.replace).toHaveBeenLastCalledWith(photoHref(3), { scroll: false });
        move(3);
        router.replace.mockClear();
        press(mode, 'End');
        expect(router.replace).not.toHaveBeenCalled();
        expect(announcer()).toHaveTextContent('Last photograph in Fixture series.');
        press(mode, 'Home');
        expect(router.replace).toHaveBeenLastCalledWith(photoHref(1), { scroll: false });
    });

    it.each(['page', 'modal'] as const)('in the %s, read down the page, Home and End are the page’s own', (mode) => {
        renderShell(mode, 2);
        const scroller = mode === 'modal' ? root() : document.documentElement;
        Object.defineProperty(document, 'scrollingElement', { configurable: true, value: document.documentElement });
        scroller.scrollTop = 40;
        expect(press(mode, 'Home')).toBe(true);
        scroller.scrollTop = 0;
        expect(press(mode, 'Home')).toBe(false);
        expect(router.replace).toHaveBeenCalledOnce();
        Reflect.deleteProperty(document, 'scrollingElement');
    });

    it('asked for offline, names the photograph it goes to', () => {
        renderShell('page', 1);
        const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        press('page', 'End');
        expect(announcer()).toHaveTextContent('You’re offline. The last photograph will load once you’re back online.');
        onLine.mockRestore();
    });

    it('zooms with + and =, and ends the zoom with - and 0, once each, and leaves Home and End to the zoomed photograph', () => {
        renderShell('page', 2, { withImage: true });
        press('page', '-');
        expect(stage()).not.toHaveAttribute('data-zoomed');
        for (const [zoomIn, zoomOut] of [['+', '-'], ['=', '0']]) {
            press('page', zoomIn);
            press('page', zoomIn);
            expect(stage()).toHaveAttribute('data-zoomed');
            expect(press('page', 'End')).toBe(true);
            press('page', zoomOut);
            expect(stage()).not.toHaveAttribute('data-zoomed');
        }
        expect(press('page', '+', { ctrlKey: true })).toBe(true);
        expect(stage()).not.toHaveAttribute('data-zoomed');
        expect(router.replace).not.toHaveBeenCalled();
    });
});

describe('bug 3: every press at an end is announced', () => {
    it.each(['page', 'modal'] as const)('in the %s, two presses at the last photograph land the end message twice, on the same node', (mode) => {
        vi.useFakeTimers();
        renderShell(mode, 3);
        const region = announcer();
        const ears = listen(region);
        fireEvent.click(step('Next photograph'));
        fireEvent.keyDown(mode === 'modal' ? root() : document.body, { key: 'ArrowRight' });
        advance(1000);
        expect(ears.landings('Last photograph in Fixture series.')).toBe(2);
        expect(announcer()).toBe(region);
        expect(region).toHaveTextContent('Last photograph in Fixture series.');
        expect(router.replace).not.toHaveBeenCalled();
        ears.stop();
    });

    it.each(['page', 'modal'] as const)('in the %s, three presses at the first photograph land it three times', (mode) => {
        vi.useFakeTimers();
        renderShell(mode, 1);
        const ears = listen(announcer());
        for (let i = 0; i < 3; i++) {
            fireEvent.click(step('Previous photograph'));
            advance(400);
        }
        expect(ears.landings('First photograph in Fixture series.')).toBe(3);
        ears.stop();
    });

    it('sets a first end message at once, as before, and only a repeat waits for the region to clear', () => {
        vi.useFakeTimers();
        renderShell('page', 3);
        fireEvent.click(step('Next photograph'));
        expect(announcer()).toHaveTextContent('Last photograph in Fixture series.');
        fireEvent.click(step('Next photograph'));
        // Cleared first, so the second landing is a change the screen reader hears.
        expect(announcer()).toHaveTextContent('');
        advance(150);
        expect(announcer()).toHaveTextContent('Last photograph in Fixture series.');
    });

    it('drops a repeat waiting to land when a move starts inside the gap: the region ends on the move\'s words', () => {
        vi.useFakeTimers();
        const { move } = renderShell('page', 3);
        const ears = listen(announcer());
        fireEvent.click(step('Next photograph'));
        fireEvent.click(step('Next photograph'));
        fireEvent.click(step('Previous photograph'));
        expect(router.replace).toHaveBeenCalledExactlyOnceWith(photoHref(2), { scroll: false });
        move(2);
        advance(1000);
        expect(ears.landings('Last photograph in Fixture series.')).toBe(1);
        expect(announcer().textContent).toMatch(/^Photograph 2 of 3\b/);
        ears.stop();
    });
});

describe('a press at an end shows the words too', () => {
    const notice = () => document.querySelector('[data-viewer-end]');

    it('by the controls for a moment, for the eye alone, a repeat keeping them longer', () => {
        vi.useFakeTimers();
        renderShell('page', 3);
        fireEvent.click(step('Next photograph'));
        expect(notice()).toHaveTextContent('Last photograph in Fixture series.');
        expect(notice()).toHaveAttribute('aria-hidden', 'true');
        advance(2000);
        fireEvent.click(step('Next photograph'));
        advance(2000);
        expect(notice()).not.toBeNull();
        advance(600);
        expect(notice()).toBeNull();
    });

    it('and they go at once when a move starts', () => {
        renderShell('page', 3);
        fireEvent.click(step('Next photograph'));
        fireEvent.click(step('Previous photograph'));
        expect(notice()).toBeNull();
    });
});

describe('a move after reading on', () => {
    /** The page as scrolled by `by`: the stage's top is that far under the bar's foot, at 60. */
    const scrolled = (by: number) => {
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
            if (this.matches('header')) return new DOMRect(0, 0, 390, 60);
            return new DOMRect(0, 60 - by, 390, 600);
        });
        return vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    };

    it('goes back up to the photograph that arrives when its top would be under the bar', () => {
        const { move } = renderShell('page', 1);
        const scrollTo = scrolled(120);
        fireEvent.click(step('Next photograph'));
        move(2);
        expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 0, behavior: 'smooth' });
    });

    it('stays where it is at the top, and with the technical details open', () => {
        const top = renderShell('page', 1);
        const scrollTo = scrolled(0);
        fireEvent.click(step('Next photograph'));
        top.move(2);
        top.unmount();
        const open = renderShell('page', 1, { technical: true });
        scrolled(120);
        Object.assign(Element.prototype, { scrollIntoView: vi.fn() });
        fireEvent.click(screen.getByRole('button', { name: 'Camera details' }));
        fireEvent.click(step('Next photograph'));
        open.move(2);
        expect(scrollTo).not.toHaveBeenCalled();
        // The next photograph has no details to compare, so it comes whole, as with none open.
        fireEvent.click(step('Next photograph'));
        open.move(3, { technical: false });
        expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 0, behavior: 'smooth' });
        delete (Element.prototype as Partial<Element>).scrollIntoView;
    });
});

describe('a slow page (StoryViewer.module.css dims the photograph that waits)', () => {
    // The slide has to be seen under way, so the browser's animation is stood in for by one that never ends.
    beforeEach(() => {
        Object.assign(Element.prototype, { animate: () => ({ currentTime: 0, onfinish: null, cancel: vi.fn(), effect: null }) });
    });
    afterEach(() => {
        delete (Element.prototype as Partial<Element>).animate;
    });

    it('the photograph leaves as dim as it waited, and one that never waited leaves as it was', () => {
        vi.useFakeTimers();
        const { move } = renderShell('page', 1);
        fireEvent.click(step('Next photograph'));
        advance(2000);
        expect(root()).not.toHaveAttribute('data-waited');
        move(2);
        expect(root()).toHaveAttribute('data-waited');
        fireEvent.click(step('Next photograph'));
        advance(100);
        move(3);
        expect(root()).not.toHaveAttribute('data-waited');
    });
});

describe('pulling the photograph down', () => {
    const current = () => document.querySelector<HTMLElement>('[data-viewer-current]') as HTMLElement;
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x: number, y: number, more: object[] = []) => {
        const finger = { identifier: 1, clientX: x, clientY: y, target: stage() };
        return fireEvent[type](stage(), { touches: type === 'touchEnd' ? [] : [finger, ...more], changedTouches: [finger] });
    };
    /** Down the way `points` go from 200, 300. Each move says whether the browser may still scroll with it. */
    const pull = (points: [number, number][]) => {
        touch('touchStart', 200, 300);
        return points.map(([x, y]) => touch('touchMove', x, y));
    };

    it('takes the photograph along, closes the modal past 120 px, once, and leaves the scroll to nobody', () => {
        renderShell('modal', 2, { withImage: true });
        expect(pull([[200, 306], [203, 312], [210, 440]])).toEqual([false, false, false]);
        expect(current().style.transform).toBe('translate(7px, 128px)');
        expect(Number(document.querySelector('header')?.style.opacity)).toBeLessThan(0.5);
        touch('touchEnd', 210, 440);
        expect(router.back).toHaveBeenCalledOnce();
        // It stays there, for the closing movement to start from.
        expect(current().style.transform).toBe('translate(7px, 128px)');
        fireEvent(window, new Event('blur'));
        expect(current().style.transform).toBe('translate(7px, 128px)');
    });

    it('goes back when let go sooner, or when a second finger lands', () => {
        const nowhere = () => {
            expect(router.back).not.toHaveBeenCalled();
            expect(current().style.transform).toBe('');
            expect(document.querySelector('header')?.style.opacity).toBe('');
            expect(stage().style.overflowY).toBe('');
        };
        vi.spyOn(Event.prototype, 'timeStamp', 'get').mockImplementation(() => performance.now());
        renderShell('modal', 2, { withImage: true });
        const now = vi.spyOn(performance, 'now').mockReturnValue(0);
        pull([[200, 312]]);
        now.mockReturnValue(500);
        touch('touchMove', 200, 380);
        touch('touchEnd', 200, 380);
        nowhere();
        pull([[200, 312], [200, 460]]);
        touch('touchStart', 200, 460, [{ identifier: 2, clientX: 100, clientY: 100, target: stage() }]);
        nowhere();
    });

    it('leaves a drag up or across alone, one on a page, and one with the modal scrolled or zoomed', () => {
        const view = renderShell('modal', 2, { withImage: true });
        expect(pull([[200, 280], [200, 500]])).toEqual([true, true]);
        touch('touchEnd', 200, 500);
        expect(pull([[230, 305], [230, 500]])).toEqual([true, true]);
        touch('touchEnd', 230, 500);
        root().scrollTop = 40;
        expect(pull([[200, 500]])).toEqual([true]);
        touch('touchEnd', 200, 500);
        root().scrollTop = 0;
        fireEvent.click(zoom());
        expect(pull([[200, 500]])).toEqual([true]);
        touch('touchEnd', 200, 500);
        view.unmount();
        renderShell('page', 2, { withImage: true });
        expect(pull([[200, 500]])).toEqual([true]);
        touch('touchEnd', 200, 500);
        expect(router.back).not.toHaveBeenCalled();
    });

    it('leaves a drag on a button, or on words that scroll inside the photograph\'s box, to them', () => {
        renderShell('modal', 2, { withImage: true });
        const words = current().appendChild(document.createElement('div'));
        const line = words.appendChild(document.createElement('p'));
        const button = current().appendChild(document.createElement('button'));
        const dragOn = (target: Element) => {
            const at = (y: number) => ({ touches: [{ identifier: 1, clientX: 200, clientY: y, target }], changedTouches: [{ identifier: 1, clientX: 200, clientY: y, target }] });
            fireEvent.touchStart(target, at(300));
            const free = fireEvent.touchMove(target, at(460));
            fireEvent.touchEnd(target, { ...at(460), touches: [] });
            return free;
        };
        words.style.overflowY = 'auto';
        vi.spyOn(words, 'clientHeight', 'get').mockReturnValue(200);
        const height = vi.spyOn(words, 'scrollHeight', 'get').mockReturnValue(320);
        expect(dragOn(line)).toBe(true);
        expect(dragOn(button)).toBe(true);
        expect(router.back).not.toHaveBeenCalled();
        // Words that fit have nothing to scroll, so there the pull is the photograph's.
        height.mockReturnValue(200);
        expect(dragOn(line)).toBe(false);
        expect(router.back).toHaveBeenCalledOnce();
    });

    it('closes under reduced motion too, with the photograph still under the finger', () => {
        setPrefersReducedMotion(true);
        renderShell('modal', 2, { withImage: true });
        pull([[200, 320], [200, 450]]);
        expect(current().style.transform).toBe('');
        touch('touchEnd', 200, 450);
        expect(router.back).toHaveBeenCalledOnce();
        setPrefersReducedMotion(false);
    });
});

describe('one drag, one owner: its first clear direction moves or closes, never both', () => {
    /** One slow finger, as a browser sends it: each pointer event, then its touch event. Along `points`, from 200, 300. */
    const finger = (points: [number, number][]) => {
        let now = 0;
        vi.spyOn(Event.prototype, 'timeStamp', 'get').mockImplementation(() => now);
        const at = ([x, y]: [number, number]) => ({ identifier: 1, clientX: x, clientY: y, target: stage() });
        const last = points[points.length - 1];
        pointer(stage(), 'pointerdown', { x: 200, y: 300 });
        fireEvent.touchStart(stage(), { touches: [at([200, 300])], changedTouches: [at([200, 300])] });
        for (const [x, y] of points) {
            now += 100;
            pointer(stage(), 'pointermove', { x, y });
            fireEvent.touchMove(stage(), { touches: [at([x, y])], changedTouches: [at([x, y])] });
        }
        now += 100;
        pointer(stage(), 'pointerup', { x: last[0], y: last[1] });
        fireEvent.touchEnd(stage(), { touches: [], changedTouches: [at(last)] });
    };
    const current = () => document.querySelector<HTMLElement>('[data-viewer-current]') as HTMLElement;

    it('a pull that drifts sideways settles back', () => {
        renderShell('modal', 2, { withImage: true });
        finger([[200, 315], [200, 330], [120, 360], [60, 385]]);
        expect(router.replace).not.toHaveBeenCalled();
        expect(router.back).not.toHaveBeenCalled();
        expect(current().style.transform).toBe('');
    });

    it('a swipe that drifts down never closes, though its first moves came in one', () => {
        renderShell('modal', 2, { withImage: true });
        // The browser hands over a frame's moves together: across first, then further down than across.
        const coalesced = [[212, 302], [214, 320]].map(([x, y]) => ({ clientX: x, clientY: y, timeStamp: 0 }));
        const event = new Event('pointermove', { bubbles: true });
        Object.assign(event, { pointerId: 1, clientX: 214, clientY: 320, isPrimary: true, pointerType: 'touch', getCoalescedEvents: () => coalesced });
        const at = (x: number, y: number) => ({ identifier: 1, clientX: x, clientY: y, target: stage() });
        pointer(stage(), 'pointerdown', { x: 200, y: 300 });
        fireEvent.touchStart(stage(), { touches: [at(200, 300)] });
        fireEvent(stage(), event);
        expect(root()).toHaveAttribute('data-gesture', 'swiping');
        fireEvent.touchMove(stage(), { touches: [at(214, 320)] });
        fireEvent.touchMove(stage(), { touches: [at(214, 450)] });
        fireEvent.touchEnd(stage(), { touches: [], changedTouches: [at(214, 450)] });
        expect(router.back).not.toHaveBeenCalled();
        expect(current().style.transform).toBe('');
    });
});

describe('two fingers on the photograph', () => {
    const image = () => screen.getByRole('img');
    const zoomed = () => stage().hasAttribute('data-zoomed');
    /** Two fingers either side of 200, 300, landing `from` px apart, then as far apart as each of `to`. Each move says whether the browser may still take it. */
    const pinch = (from: number, to: number[], { second = stage(), cancelable = true }: { second?: Element; cancelable?: boolean } = {}) => {
        const touches = (gap: number) => [
            { identifier: 1, clientX: 200 - gap / 2, clientY: 300, target: stage() },
            { identifier: 2, clientX: 200 + gap / 2, clientY: 300, target: second },
        ];
        fireEvent.touchStart(stage(), { touches: touches(from).slice(0, 1) });
        fireEvent.touchStart(stage(), { touches: touches(from) });
        return to.map((gap) => fireEvent.touchMove(stage(), { touches: touches(gap), cancelable }));
    };
    const lift = () => fireEvent.touchEnd(stage(), { touches: [{ identifier: 1, clientX: 100, clientY: 300, target: stage() }] });

    it('spread, take it along and zoom in when they lift; closed, they zoom out', () => {
        renderShell('page', 2, { withImage: true });
        expect(pinch(100, [110, 150])).toEqual([false, false]);
        expect(image().style.transform).toBe('translate(0px, 0px) scale(1.5)');
        expect(stage().style.overflowY).toBe('clip');
        expect(zoomed()).toBe(false);
        lift();
        expect(zoomed()).toBe(true);
        expect(image().style.transform).toBe('');
        expect(pinch(200, [190, 120])).toEqual([false, false]);
        expect(image().style.transform).toBe('translate(0px, 0px) scale(0.6)');
        lift();
        expect(zoomed()).toBe(false);
        expect(router.replace).not.toHaveBeenCalled();
    });

    it('take it as far as Zoom will: twice, and on an upright phone until it fills the height, four times at most', () => {
        renderShell('page', 2, { withImage: true });
        vi.spyOn(stage(), 'clientHeight', 'get').mockReturnValue(600);
        const spread = (height: number) => {
            vi.spyOn(image().closest('figure')!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 390, height));
            pinch(100, [900]);
            const { transform } = image().style;
            fireEvent.touchCancel(stage());
            return transform;
        };
        expect(spread(200)).toMatch(/scale\(2\)$/);
        stage().style.setProperty('--viewer-phone-stage', '600px');
        expect([spread(200), spread(100), spread(500)]).toEqual([3, 4, 2].map((times) => expect.stringMatching(`scale\\(${times}\\)$`)));
    });

    it('let it go back when they spread too little, or a third lands', () => {
        renderShell('page', 2, { withImage: true });
        const back = () => {
            expect(zoomed()).toBe(false);
            expect(image().style.transform).toBe('');
            expect(stage().style.overflowY).toBe('');
        };
        pinch(100, [110]);
        lift();
        back();
        pinch(100, [180]);
        fireEvent.touchStart(stage(), { touches: [1, 2, 3].map((identifier) => ({ identifier, clientX: 100, clientY: 300, target: stage() })) });
        lift();
        back();
    });

    it('are the browser\'s off the photograph, on the zoomed one spreading, once it has them, and with nothing to zoom', () => {
        const view = renderShell('page', 2, { withImage: true });
        expect(pinch(100, [200], { second: root() })).toEqual([true]);
        lift();
        pinch(100, [200], { cancelable: false });
        lift();
        expect(zoomed()).toBe(false);
        fireEvent.click(zoom());
        expect(pinch(100, [200, 50])).toEqual([true, true]);
        lift();
        expect(zoomed()).toBe(true);
        view.unmount();
        renderShell('page', 2);
        expect(pinch(100, [200])).toEqual([true]);
    });

    it('zoom under reduced motion too, with nothing following them', () => {
        setPrefersReducedMotion(true);
        renderShell('page', 2, { withImage: true });
        pinch(100, [150]);
        expect(image().style.transform).toBe('');
        lift();
        expect(zoomed()).toBe(true);
    });
});

describe('one tap on the photograph', () => {
    const tap = (target: Element = stage()) => {
        pointer(target, 'pointerdown');
        pointer(target, 'pointerup');
    };
    const bare = () => root().getAttribute('data-bare') === 'true';

    beforeEach(() => vi.useFakeTimers());

    it('clears the rest away once no second tap can come, and the next tap brings it back', () => {
        renderShell('modal', 2, { withImage: true });
        tap();
        advance(200);
        expect(bare()).toBe(false);
        advance(150);
        expect(bare()).toBe(true);
        expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
        tap();
        advance(350);
        expect(bare()).toBe(false);
    });

    it('is not a double-tap, a swipe, a mouse, or a tap on a photograph that isn\'t there', () => {
        const view = renderShell('page', 2, { withImage: true });
        tap();
        tap();
        advance(1000);
        expect(zoom()).toHaveAttribute('aria-pressed', 'true');
        expect(bare()).toBe(false);
        pointer(stage(), 'pointerdown', { pointerType: 'mouse' });
        pointer(stage(), 'pointerup', { pointerType: 'mouse' });
        advance(1000);
        expect(bare()).toBe(false);
        view.unmount();
        renderShell('page', 2);
        tap();
        advance(1000);
        expect(bare()).toBe(false);
    });

    const fail = () => fireEvent.error(screen.getByRole('img'));

    it('is the button\'s own on Try again, which leaves the controls where they are when the photograph arrives', () => {
        renderShell('page', 2, { withImage: true });
        fail();
        const retry = screen.getByRole('button', { name: 'Try again' });
        tap(retry);
        fireEvent.click(retry);
        expect(screen.getByRole('img')).toBeInTheDocument();
        advance(1000);
        expect(bare()).toBe(false);
    });

    it('never leaves a photograph that fails without its controls', () => {
        renderShell('page', 2, { withImage: true });
        tap();
        advance(350);
        expect(bare()).toBe(true);
        fail();
        expect(bare()).toBe(false);
        tap();
        advance(1000);
        expect(bare()).toBe(false);
    });

    it.each([
        ['a key', () => fireEvent.keyDown(document.body, { key: 'Tab' })],
        ['a tap beside the photograph', () => fireEvent.click(root())],
        ['a move', () => drag(-150)],
        ['the page scrolling', () => fireEvent.scroll(document)],
    ])('brings the rest back with %s', (_, act) => {
        renderShell('page', 2, { withImage: true });
        tap();
        advance(350);
        expect(bare()).toBe(true);
        act();
        expect(bare()).toBe(false);
    });
});

describe('announcements settle (#178)', () => {
    it('gives a move\'s position, title and description 250 ms after the photograph arrives', () => {
        vi.useFakeTimers();
        const { move } = renderShell('page', 1);
        fireEvent.keyDown(document.body, { key: 'ArrowRight' });
        move(2);
        expect(announcer()).toHaveTextContent('');
        advance(249);
        expect(announcer()).toHaveTextContent('');
        advance(1);
        expect(announcer().textContent).toBe('Photograph 2 of 3. Fixture title 2. A described photograph, number 2.');
    });

    it('gives one message for rapid presses: the photograph the visitor stops on', () => {
        vi.useFakeTimers();
        const { move } = renderShell('page', 1);
        const ears = listen(announcer());
        fireEvent.keyDown(document.body, { key: 'ArrowRight' });
        move(2);
        advance(100);
        fireEvent.keyDown(document.body, { key: 'ArrowRight' });
        move(3);
        advance(1000);
        expect(ears.heard()).toEqual(['Photograph 3 of 3. Fixture title 3. A described photograph, number 3.']);
        ears.stop();
    });

    it('says a photograph couldn\'t be loaded, after the move\'s words, whether its file fails before they land or after', () => {
        vi.useFakeTimers();
        const { move } = renderShell('page', 1, { withImage: true });
        const fail = () => fireEvent.error(stage().querySelector('[data-viewer-current] img') as HTMLElement);
        const words = 'Photograph 2 of 3. Fixture title 2. A described photograph, number 2.';
        fireEvent.keyDown(document.body, { key: 'ArrowRight' });
        move(2);
        advance(100);
        fail();
        advance(249);
        expect(announcer()).toHaveTextContent('');
        advance(1);
        expect(announcer().textContent).toBe(`${words} This photograph didn’t load.`);
        // A Retry that fails too is said again, alone.
        advance(LIVE_HOLD_MS);
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
        fail();
        expect(announcer().textContent).toBe('This photograph didn’t load.');
    });
});

describe('bug 4 and the swipe\'s rules: touch and pen only, the edges, the resets, data-gesture', () => {
    it('never moves on a mouse drag on the stage; touch and pen still do', () => {
        renderShell('page', 2);
        drag(-150, { pointerType: 'mouse' });
        expect(router.replace).not.toHaveBeenCalled();
        drag(-150, { pointerType: 'pen' });
        expect(router.replace).toHaveBeenCalledExactlyOnceWith(photoHref(3), { scroll: false });
    });

    it('moves on a touch swipe, and a mouse press engages nothing: no peek is asked for', async () => {
        renderShell('page', 2);
        pointer(stage(), 'pointerdown', { pointerType: 'mouse' });
        pointer(stage(), 'pointerup', { pointerType: 'mouse' });
        await flush();
        expect(fetchMock).not.toHaveBeenCalled();
        drag(150, { pointerType: 'touch' });
        expect(router.replace).toHaveBeenCalledExactlyOnceWith(photoHref(1), { scroll: false });
    });

    it('moves on a swipe across the words or the ground between the arrows, and asks for no neighbour before it is one', async () => {
        renderShell('page', 2);
        const swipeFrom = (target: Element, dx: number) => {
            pointer(target, 'pointerdown');
            pointer(target, 'pointermove', { x: 200 + dx / 2 });
            pointer(target, 'pointerup', { x: 200 + dx });
        };
        const words = document.querySelector('[data-viewer-reading] p, [data-viewer-reading] h2') as Element;
        pointer(words, 'pointerdown');
        pointer(words, 'pointermove', { y: 200 });
        pointer(words, 'pointerup', { y: 150 });
        await flush();
        expect(fetchMock).not.toHaveBeenCalled();
        swipeFrom(step('Next photograph'), -150);
        expect(router.replace).not.toHaveBeenCalled();
        swipeFrom(words, -150);
        await flush();
        expect(router.replace).toHaveBeenCalledExactlyOnceWith(photoHref(3), { scroll: false });
        expect(fetchMock).toHaveBeenCalled();
    });

    it('and on one between the arrows', () => {
        renderShell('modal', 2);
        pointer(root(), 'pointerdown');
        pointer(root(), 'pointerup', { x: 350 });
        expect(router.replace).toHaveBeenCalledExactlyOnceWith(photoHref(1), { scroll: false });
    });

    it('ignores a swipe that starts within 24 px of either edge of the window, where the browser\'s back gesture lives', () => {
        renderShell('page', 2);
        const width = window.innerWidth;
        drag(150, { x: 10 });
        drag(-150, { x: width - 10 });
        drag(150, { x: 23 });
        expect(router.replace).not.toHaveBeenCalled();
        drag(150, { x: 30 });
        expect(router.replace).toHaveBeenCalledExactlyOnceWith(photoHref(1), { scroll: false });
    });

    it.each([
        ['the window losing focus', () => window.dispatchEvent(new Event('blur'))],
        ['the tab being hidden', () => document.dispatchEvent(new Event('visibilitychange'))],
        ['a context menu', () => stage().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))],
    ])('drops a gesture in flight on %s: its lift never moves', (_, interrupt) => {
        renderShell('page', 2);
        pointer(stage(), 'pointerdown');
        pointer(stage(), 'pointermove', { x: 120 });
        act(() => {
            interrupt();
        });
        expect(root()).toHaveAttribute('data-gesture', 'idle');
        pointer(stage(), 'pointerup', { x: 40 });
        expect(router.replace).not.toHaveBeenCalled();
    });

    it('shows the gesture\'s state on the root as data-gesture', () => {
        renderShell('page', 2);
        expect(root()).toHaveAttribute('data-gesture', 'idle');
        pointer(stage(), 'pointerdown');
        expect(root()).toHaveAttribute('data-gesture', 'pressed');
        pointer(stage(), 'pointermove', { x: 170 });
        expect(root()).toHaveAttribute('data-gesture', 'swiping');
        // Short of a swipe, so nothing is on its way and the next finger can start one.
        pointer(stage(), 'pointerup', { x: 185 });
        expect(root()).toHaveAttribute('data-gesture', 'idle');
        pointer(stage(), 'pointerdown');
        pointer(stage(), 'pointermove', { x: 200, y: 340 });
        expect(root()).toHaveAttribute('data-gesture', 'scrolling');
        pointer(stage(), 'pointercancel');
        expect(root()).toHaveAttribute('data-gesture', 'idle');
        // A mouse holds no gesture.
        pointer(stage(), 'pointerdown', { pointerType: 'mouse' });
        expect(root()).toHaveAttribute('data-gesture', 'idle');
    });
});

describe('keys (#178)', () => {
    it.each(['page', 'modal'] as const)('in the %s, ignores an auto-repeated arrow, one an input method is composing, and one already taken', (mode) => {
        renderShell(mode, 2);
        const target = mode === 'modal' ? root() : document.body;
        fireEvent.keyDown(target, { key: 'ArrowRight', repeat: true });
        fireEvent.keyDown(target, { key: 'ArrowRight', isComposing: true });
        const taken = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
        taken.preventDefault();
        target.dispatchEvent(taken);
        expect(router.replace).not.toHaveBeenCalled();
        fireEvent.keyDown(target, { key: 'ArrowRight' });
        expect(router.replace).toHaveBeenCalledExactlyOnceWith(photoHref(3), { scroll: false });
    });

    it('holding an arrow down moves once: the auto-repeats after the first press do nothing', () => {
        const { move } = renderShell('page', 1);
        fireEvent.keyDown(document.body, { key: 'ArrowRight' });
        for (let i = 0; i < 5; i++) fireEvent.keyDown(document.body, { key: 'ArrowRight', repeat: true });
        move(2);
        expect(router.replace).toHaveBeenCalledExactlyOnceWith(photoHref(2), { scroll: false });
    });
});

describe('arrows after a pointer opened the modal', () => {
    const closeButton = () => screen.getByRole('button', { name: 'Close' });
    let stop: () => void;
    beforeEach(() => {
        stop = watchPresses();
    });
    afterEach(() => stop());

    it('leave no ring on Close, which nobody chose: focus goes to the dialog, once, and the move is made', () => {
        fireEvent.pointerDown(document.body);
        renderShell('modal', 1);
        expect(document.activeElement).toBe(closeButton());
        fireEvent.keyDown(closeButton(), { key: 'ArrowRight' });
        expect(document.activeElement).toBe(root());
        expect(router.replace).toHaveBeenCalledExactlyOnceWith(photoHref(2), { scroll: false });
        closeButton().focus();
        fireEvent.keyDown(closeButton(), { key: 'ArrowRight' });
        expect(document.activeElement, 'chosen since').toBe(closeButton());
    });

    it('leave focus on Close when a key opened it, or once Tab has been pressed', () => {
        fireEvent.keyDown(document.body, { key: 'Enter' });
        const opened = renderShell('modal', 1);
        fireEvent.keyDown(closeButton(), { key: 'ArrowRight' });
        expect(document.activeElement).toBe(closeButton());
        opened.unmount();
        fireEvent.pointerDown(document.body);
        renderShell('modal', 1);
        fireEvent.keyDown(closeButton(), { key: 'Tab' });
        fireEvent.keyDown(closeButton(), { key: 'ArrowRight' });
        expect(document.activeElement).toBe(closeButton());
    });
});

describe('the device\'s motion setting changing with the modal open', () => {
    it('leaves it open, either way', () => {
        renderShell('modal', 2, { withImage: true });
        for (const reduced of [true, false]) act(() => setPrefersReducedMotion(reduced));
        expect(showModal).toHaveBeenCalledOnce();
        expect(closeDialog).not.toHaveBeenCalled();
        expect(router.back).not.toHaveBeenCalled();
    });
});

describe('Zoom opens on the middle of the photograph', () => {
    it('centers the zoomed region both ways, each time it zooms in', () => {
        // jsdom lays nothing out, so the region's sizes are set here.
        for (const [name, size] of [['scrollWidth', 1920], ['clientWidth', 1200], ['scrollHeight', 1320], ['clientHeight', 680]] as const) {
            vi.spyOn(HTMLElement.prototype, name, 'get').mockReturnValue(size);
        }
        renderShell('page', 2, { withImage: true });
        for (let time = 0; time < 2; time++) {
            fireEvent.click(zoom());
            expect([stage().scrollLeft, stage().scrollTop]).toEqual([360, 320]);
            stage().scrollLeft = 0;
            stage().scrollTop = 0;
            fireEvent.click(zoom());
            expect([stage().scrollLeft, stage().scrollTop], 'zooming out scrolls nothing').toEqual([0, 0]);
        }
    });

    it('takes off the clip two fingers or a shrink left on the stage first, since Chromium scrolls no box that clips', () => {
        for (const [name, size] of [['scrollWidth', 1920], ['clientWidth', 1200], ['scrollHeight', 1320], ['clientHeight', 680]] as const) {
            vi.spyOn(HTMLElement.prototype, name, 'get').mockReturnValue(size);
        }
        renderShell('page', 2, { withImage: true });
        let top = 0;
        Object.defineProperty(stage(), 'scrollTop', { configurable: true, get: () => top, set: (to: number) => (stage().style.overflowY === 'clip' ? undefined : (top = to)) });
        stage().style.overflowY = 'clip';
        fireEvent.click(zoom());
        expect(top).toBe(320);
    });

    it('opens an upright photograph higher, where a portrait\'s face is, still centered across', () => {
        for (const [name, size] of [['scrollWidth', 1240], ['clientWidth', 1200], ['scrollHeight', 1680], ['clientHeight', 680], ['offsetWidth', 1080], ['offsetHeight', 1620]] as const) {
            vi.spyOn(HTMLElement.prototype, name, 'get').mockReturnValue(size);
        }
        renderShell('page', 2, { withImage: true });
        fireEvent.click(zoom());
        expect([stage().scrollLeft, stage().scrollTop]).toEqual([20, 220]);
    });
});

describe('a zoomed stage that changes size, as when a phone turns', () => {
    /** The stage and the photograph as laid out, which jsdom doesn't do: each scroll clamps to its range and moves the photograph. */
    let [wide, tall, photograph] = [390, 600, [780, 520]];
    let resized: () => void = () => undefined;
    const range = () => ({ left: Math.max(0, photograph[0] - wide), top: Math.max(0, photograph[1] - tall) });

    it('keeps the place in the middle there, and turning back finds it again, though an edge stopped it short', () => {
        vi.stubGlobal('ResizeObserver', class {
            constructor(callback: () => void) {
                resized = callback;
            }
            observe() {}
            disconnect() {}
        });
        vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => wide);
        vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => tall);
        vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(() => Math.max(wide, photograph[0]));
        vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => photograph[0]);
        const at = { left: 0, top: 0 };
        vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
            if (!this.matches('figure')) return new DOMRect(0, 0, wide, tall);
            return new DOMRect(Math.max(0, (wide - photograph[0]) / 2) - at.left, Math.max(0, (tall - photograph[1]) / 2) - at.top, photograph[0], photograph[1]);
        });
        renderShell('page', 2, { withImage: true });
        for (const [name, side] of [['scrollLeft', 'left'], ['scrollTop', 'top']] as const) {
            Object.defineProperty(stage(), name, { get: () => at[side], set: (value: number) => (at[side] = Math.min(Math.max(value, 0), range()[side])) });
        }
        fireEvent.click(zoom());
        stage().scrollLeft = 390;
        fireEvent.scroll(stage());
        const turn = (to: [number, number], size: number[]) => {
            [wide, tall] = to;
            photograph = size;
            // The browser clamps the scroll first, and says so.
            stage().scrollLeft += 0;
            fireEvent.scroll(stage());
            act(() => resized());
            fireEvent.scroll(stage());
        };
        turn([700, 300], [900, 600]);
        // Three quarters across is 675 of 900, and the photograph's edge stops it at 200.
        expect(at).toEqual({ left: 200, top: 150 });
        turn([390, 600], [780, 520]);
        expect(at).toEqual({ left: 390, top: 0 });
        turn([800, 300], [700, 467]);
        expect(stage()).toHaveAttribute('data-narrow');
    });
});

describe('Zoom grows the photograph into its new size', () => {
    const animate = vi.fn<(...args: unknown[]) => { cancel: () => void; onfinish: (() => void) | null }>(() => ({ cancel: vi.fn(), onfinish: null }));
    const boxes = () =>
        vi.spyOn(HTMLImageElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLImageElement) {
            return this.closest('[data-zoomed]') === null ? new DOMRect(300, 100, 600, 400) : new DOMRect(0, -100, 1200, 800);
        });
    beforeEach(() => {
        animate.mockClear();
        Object.assign(HTMLImageElement.prototype, { animate, getAnimations: () => [] });
        boxes();
    });
    afterEach(() => {
        Reflect.deleteProperty(HTMLImageElement.prototype, 'animate');
        Reflect.deleteProperty(HTMLImageElement.prototype, 'getAnimations');
    });
    const from = () => (animate.mock.calls.at(-1)?.[0] as Keyframe[])[0].transform;

    it('from where it was, both ways, and the stage holds it in while it shrinks', async () => {
        renderShell('page', 2, { withImage: true });
        fireEvent.click(zoom());
        await act(async () => undefined);
        expect(from()).toBe('translate(300px, 200px) scale(0.5, 0.5)');
        expect(stage().style.overflowY).toBe('');
        fireEvent.click(zoom());
        await act(async () => undefined);
        expect(from()).toBe('translate(-300px, -200px) scale(2, 2)');
        expect(stage().style.overflowY).toBe('clip');
        animate.mock.results.at(-1)?.value.onfinish?.();
        expect(stage().style.overflowY).toBe('');
    });

    it('takes the mat along, as thick as it was to start with, and the box keeps its own back while it does', async () => {
        const box = vi.fn(() => ({ cancel: vi.fn(), onfinish: null }));
        Object.assign(HTMLElement.prototype, { animate: box });
        const computed = window.getComputedStyle.bind(window);
        vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
            const style = computed(element, pseudo);
            const mat = element.matches('figure') && element.closest('[data-zoomed]') === null ? 'rgb(255, 255, 255) 0px 0px 0px 14px' : 'none';
            return new Proxy(style, { get: (target, name) => (name === 'boxShadow' ? mat : Reflect.get(target, name, target)) });
        });
        renderShell('page', 2, { withImage: true });
        fireEvent.click(zoom());
        await act(async () => undefined);
        const mats = () => (animate.mock.calls.at(-1)?.[0] as Keyframe[]).map(({ boxShadow }) => boxShadow);
        // It fades at its own size: from nothing, Safari's engine would show it only once the photograph is in (fs-1).
        expect(mats()).toEqual(['rgb(255, 255, 255) 0px 0px 0px 28px', 'transparent 0px 0px 0px 28px']);
        expect(box).not.toHaveBeenCalled();
        fireEvent.click(zoom());
        await act(async () => undefined);
        expect(mats()).toEqual(['transparent 0px 0px 0px 14px', 'rgb(255, 255, 255) 0px 0px 0px 14px']);
        expect(box.mock.contexts).toEqual([document.querySelector('figure')]);
        Reflect.deleteProperty(HTMLElement.prototype, 'animate');
    });

    it('shrinks when a move leaves it zoomed, and goes on shrinking as it slides out', async () => {
        // The strip slides too, so the photograph left is beside the stage while it does.
        Object.assign(HTMLElement.prototype, { animate: () => ({ cancel: vi.fn(), onfinish: null }) });
        const { move } = renderShell('page', 1, { withImage: true });
        fireEvent.click(zoom());
        await act(async () => undefined);
        animate.mockClear();
        fireEvent.keyDown(document.body, { key: 'ArrowRight' });
        await act(async () => undefined);
        expect(from()).toBe('translate(-300px, -200px) scale(2, 2)');
        animate.mockClear();
        move(2, { withImage: true });
        expect(animate.mock.contexts).toEqual([document.querySelector('[data-viewer-peek="previous"] img')]);
        expect(from()).toBe('translate(-300px, -200px) scale(2, 2)');
        // The one before last, and any left unzoomed, slide out as they are.
        animate.mockClear();
        fireEvent.keyDown(document.body, { key: 'ArrowRight' });
        move(3, { withImage: true });
        expect(animate).not.toHaveBeenCalled();
        Reflect.deleteProperty(HTMLElement.prototype, 'animate');
    });

    it('changes size at once under reduced motion', async () => {
        setPrefersReducedMotion(true);
        renderShell('page', 2, { withImage: true });
        fireEvent.click(zoom());
        await act(async () => undefined);
        expect(stage()).toHaveAttribute('data-zoomed', 'true');
        expect(animate).not.toHaveBeenCalled();
    });
});

describe('arrow keys while zoomed, with focus outside the photograph', () => {
    const scrollTo = vi.fn();
    beforeEach(() => {
        scrollTo.mockClear();
        Object.assign(Element.prototype, { scrollTo });
        // jsdom lays nothing out, so the region's sizes are set here: 720 px to pan across, 0 down.
        for (const [name, size] of [['scrollWidth', 1920], ['clientWidth', 1200], ['scrollHeight', 680], ['clientHeight', 680]] as const) {
            vi.spyOn(HTMLElement.prototype, name, 'get').mockReturnValue(size);
        }
    });
    afterEach(() => {
        delete (Element.prototype as Partial<Element>).scrollTo;
    });

    it('move the photograph, quick presses adding up, never the Viewer, and focus stays on Zoom', () => {
        renderShell('page', 2, { withImage: true, technical: true });
        zoom().focus();
        fireEvent.click(zoom());
        // Zoom opened on the middle, 360 of the 720. fireEvent returns false when the key was taken.
        expect(fireEvent.keyDown(zoom(), { key: 'ArrowRight' })).toBe(false);
        expect(fireEvent.keyDown(zoom(), { key: 'ArrowRight' })).toBe(false);
        expect(scrollTo.mock.calls.map(([to]) => [to.left, to.top])).toEqual([[480, 0], [600, 0]]);
        expect(document.activeElement).toBe(zoom());
        expect(router.replace).not.toHaveBeenCalled();
        // Nothing to move down to: the key is the page's.
        expect(fireEvent.keyDown(zoom(), { key: 'ArrowDown' })).toBe(true);
        expect(scrollTo).toHaveBeenCalledTimes(2);
    });

    it('move the Viewer when the photograph has nothing to either side, wherever focus is, and Up and Down never do', () => {
        vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(1200);
        renderShell('page', 2, { withImage: true });
        fireEvent.click(zoom());
        stage().focus();
        expect(fireEvent.keyDown(stage(), { key: 'ArrowDown' })).toBe(true);
        expect(router.replace).not.toHaveBeenCalled();
        expect(fireEvent.keyDown(stage(), { key: 'ArrowRight' })).toBe(false);
        expect(router.replace).toHaveBeenCalledExactlyOnceWith(photoHref(3), { scroll: false });
        expect(zoom()).toHaveAttribute('aria-pressed', 'false');
    });

    it('are left to the photograph once it has focus, and to the page from the reading area', () => {
        renderShell('page', 2, { withImage: true, technical: true });
        fireEvent.click(zoom());
        for (const place of [stage(), screen.getByRole('button', { name: 'Camera details' })]) {
            place.focus();
            expect(fireEvent.keyDown(place, { key: 'ArrowRight' })).toBe(true);
        }
        expect(scrollTo).not.toHaveBeenCalled();
    });

    it('jump under reduced motion', () => {
        setPrefersReducedMotion(true);
        renderShell('page', 2, { withImage: true });
        fireEvent.click(zoom());
        fireEvent.keyDown(document.body, { key: 'ArrowRight' });
        expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ left: 480, top: 0, behavior: 'auto' });
    });
});

describe('a mouse on the photograph: double-click zooms, a drag moves the zoomed one', () => {
    const picture = () => screen.getByRole('img');
    const mouse = (type: string, x: number, y: number, init: PointerEventInit = {}) =>
        act(() => {
            picture().dispatchEvent(new PointerEvent(type, { pointerId: 1, clientX: x, clientY: y, pointerType: 'mouse', button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, cancelable: true, ...init }));
        });

    it('toggles Zoom on a mouse double-click, never on one a browser makes from two taps', () => {
        renderShell('page', 2, { withImage: true });
        mouse('pointerdown', 200, 300, { pointerType: 'touch' });
        act(() => void fireEvent.doubleClick(picture()));
        expect(stage()).not.toHaveAttribute('data-zoomed');
        mouse('pointerdown', 200, 300);
        act(() => void fireEvent.doubleClick(picture()));
        expect(stage()).toHaveAttribute('data-zoomed', 'true');
        act(() => void fireEvent.doubleClick(picture()));
        expect(stage()).not.toHaveAttribute('data-zoomed');
    });

    it('moves the zoomed photograph with the drag, past a 4 px slop, and stops at the lift', () => {
        renderShell('page', 2, { withImage: true });
        fireEvent.click(zoom());
        Object.assign(stage(), { scrollLeft: 300, scrollTop: 200 });
        mouse('pointerdown', 500, 400);
        mouse('pointermove', 498, 399);
        expect(stage().scrollLeft).toBe(300);
        mouse('pointermove', 400, 350);
        expect([stage().scrollLeft, stage().scrollTop]).toEqual([400, 250]);
        expect(setPointerCapture).toHaveBeenCalledOnce();
        mouse('pointerup', 400, 350);
        mouse('pointermove', 300, 300);
        expect([stage().scrollLeft, stage().scrollTop]).toEqual([400, 250]);
        expect(router.replace).not.toHaveBeenCalled();
    });

    it('leaves touch, the other buttons and an unzoomed photograph alone', () => {
        renderShell('page', 2, { withImage: true });
        mouse('pointerdown', 500, 400);
        mouse('pointermove', 300, 400);
        mouse('pointerup', 300, 400);
        expect(stage().scrollLeft).toBe(0);
        fireEvent.click(zoom());
        for (const init of [{ pointerType: 'touch' }, { button: 2, buttons: 2 }]) {
            mouse('pointerdown', 500, 400, init);
            mouse('pointermove', 300, 400, init);
            mouse('pointerup', 300, 400, init);
        }
        expect(stage().scrollLeft).toBe(0);
    });

    it('opens no menu on the photograph and lets nobody drag it out, and leaves both alone everywhere else', () => {
        renderShell('page', 2, { withImage: true });
        // fireEvent says false for one that was prevented.
        for (const event of [fireEvent.contextMenu, fireEvent.dragStart]) {
            expect(event(picture())).toBe(false);
            for (const other of [stage(), step('Next photograph'), document.querySelector('[data-viewer-reading]')!, document.querySelector('header')!]) expect(event(other)).toBe(true);
        }
    });
});

describe('the arrows\' hints', () => {
    it('are for the eye: the arrow keeps the one name', () => {
        renderShell('page', 2);
        expect(step('Previous photograph').querySelector('[aria-hidden="true"]:not(svg)')).toHaveTextContent('Previous');
        expect(step('Next photograph').querySelector('[aria-hidden="true"]:not(svg)')).toHaveTextContent('Next');
        expect(step('Next photograph')).not.toHaveAttribute('title');
    });

    it('go while zoomed, when the photograph runs under the arrows', () => {
        renderShell('page', 2, { withImage: true });
        fireEvent.click(zoom());
        expect(step('Next photograph').querySelector('[aria-hidden="true"]:not(svg)')).toBeNull();
        fireEvent.click(zoom());
        expect(step('Next photograph').querySelector('[aria-hidden="true"]:not(svg)')).toHaveTextContent('Next');
    });

    it('show for a resting mouse alone: never on focus, a press or at an end', () => {
        const css = fs.readFileSync(path.join(process.cwd(), 'components/viewer/StoryViewer.module.css'), 'utf8');
        expect(css).toMatch(/\.hint \{[^}]*display: none;/);
        expect(css).toMatch(/@media \(hover: hover\) and \(pointer: fine\) \{\s*\.step:not\(\[aria-disabled='true'\], :active, :focus\):hover \.hint \{\s*display: block;/);
        expect(css.match(/\.hint \{\s*display: block/g)).toHaveLength(1);
    });
});

describe('Escape while zoomed (#178)', () => {
    it('in the modal, only resets the zoom, and focus moves from the zoomed region to Zoom; the next Escape closes', () => {
        renderShell('modal', 2, { withImage: true });
        fireEvent.click(zoom());
        expect(stage()).toHaveAttribute('data-zoomed', 'true');
        stage().focus();
        expect(document.activeElement).toBe(stage());
        fireEvent.keyDown(stage(), { key: 'Escape' });
        const cancel = new Event('cancel', { cancelable: true });
        root().dispatchEvent(cancel);
        expect(cancel.defaultPrevented).toBe(true);
        expect(router.back).not.toHaveBeenCalled();
        expect(stage()).not.toHaveAttribute('data-zoomed');
        expect(document.activeElement).toBe(zoom());
        fireEvent.keyDown(zoom(), { key: 'Escape' });
        root().dispatchEvent(new Event('cancel', { cancelable: true }));
        expect(router.back).toHaveBeenCalledOnce();
    });

    it('in the modal, a cancel alone while zoomed resets the zoom and never closes', () => {
        renderShell('modal', 2, { withImage: true });
        fireEvent.click(zoom());
        act(() => {
            root().dispatchEvent(new Event('cancel', { cancelable: true }));
        });
        expect(router.back).not.toHaveBeenCalled();
        expect(stage()).not.toHaveAttribute('data-zoomed');
    });

    it('on a page, Escape resets the zoom and puts focus on Zoom, and doesn\'t leave', () => {
        renderShell('page', 2, { withImage: true });
        fireEvent.click(zoom());
        stage().focus();
        fireEvent.keyDown(stage(), { key: 'Escape' });
        expect(stage()).not.toHaveAttribute('data-zoomed');
        expect(document.activeElement).toBe(zoom());
        expect(router.back).not.toHaveBeenCalled();
        expect(router.replace).not.toHaveBeenCalled();
    });

    it('moves focus to Zoom whenever the zoomed region it was in resets, by Zoom or by a double-tap', () => {
        renderShell('page', 2, { withImage: true });
        fireEvent.click(zoom());
        stage().focus();
        act(() => {
            zoom().click();
        });
        expect(document.activeElement).toBe(zoom());
    });
});

describe('a move is busy, one at a time (#178)', () => {
    it('marks the stage aria-busy from the press to the photograph\'s arrival', () => {
        const { move } = renderShell('page', 1);
        expect(stage()).not.toHaveAttribute('aria-busy');
        fireEvent.keyDown(document.body, { key: 'ArrowRight' });
        expect(stage()).toHaveAttribute('aria-busy', 'true');
        move(2);
        expect(stage()).not.toHaveAttribute('aria-busy');
    });

    it('under reduced motion too: one move runs, and the latest press waits and runs once it lands', () => {
        setPrefersReducedMotion(true);
        const { move } = renderShell('page', 1);
        fireEvent.keyDown(document.body, { key: 'ArrowRight' });
        expect(stage()).toHaveAttribute('aria-busy', 'true');
        fireEvent.keyDown(document.body, { key: 'ArrowRight' });
        fireEvent.click(step('Next photograph'));
        expect(router.replace).toHaveBeenCalledExactlyOnceWith(photoHref(2), { scroll: false });
        move(2);
        expect(router.replace).toHaveBeenCalledTimes(2);
        expect(router.replace).toHaveBeenLastCalledWith(photoHref(3), { scroll: false });
        // Nothing slides under reduced motion: the counter still changes only when the photograph arrives.
        expect(document.querySelector('header p > span[aria-hidden="true"]')?.textContent).toBe('2 / 3');
    });
});

describe('offline (#178)', () => {
    let online = true;
    beforeEach(() => {
        online = true;
        vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
    });

    it.each(['page', 'modal'] as const)('in the %s, a move offline says so by the controls, announces it, and doesn\'t navigate', (mode) => {
        renderShell(mode, 2);
        online = false;
        act(() => {
            window.dispatchEvent(new Event('offline'));
        });
        fireEvent.click(step('Next photograph'));
        expect(router.replace).not.toHaveBeenCalled();
        const notice = document.querySelector('[data-viewer-offline]');
        expect(notice).toHaveTextContent("You’re offline. The next photograph will load once you’re back online.");
        expect(notice?.parentElement).toBe(root());
        expect(announcer()).toHaveTextContent("You’re offline. The next photograph will load once you’re back online.");
        fireEvent.keyDown(mode === 'modal' ? root() : document.body, { key: 'ArrowLeft' });
        expect(router.replace).not.toHaveBeenCalled();
        expect(document.querySelector('[data-viewer-offline]')).toHaveTextContent("You’re offline. The previous photograph will load once you’re back online.");
        // Back online, the notice goes, and the last move asked for is made, once.
        online = true;
        act(() => {
            window.dispatchEvent(new Event('online'));
        });
        expect(document.querySelector('[data-viewer-offline]')).toBeNull();
        expect(router.replace).toHaveBeenCalledExactlyOnceWith(photoHref(1), { scroll: false });
    });

    it('a connection lost and back with nothing asked for moves nothing', () => {
        renderShell('page', 2);
        go(false);
        go(true);
        expect(router.replace).not.toHaveBeenCalled();
    });

    it('a swipe offline says the same, and the photograph stays', () => {
        renderShell('page', 2);
        online = false;
        drag(-150);
        expect(router.replace).not.toHaveBeenCalled();
        expect(document.querySelector('[data-viewer-offline]')).toHaveTextContent("You’re offline. The next photograph will load once you’re back online.");
    });

    const place = () => document.querySelector('header p')?.textContent;
    const go = (connected: boolean) => {
        online = connected;
        act(() => {
            window.dispatchEvent(new Event(connected ? 'online' : 'offline'));
        });
    };

    it.each(['page', 'modal'] as const)('in the %s, a connection lost while a move is on its way says so, keeps the photograph and its number, and the move goes on when it returns', (mode) => {
        const view = renderShell(mode, 2);
        const here = place();
        fireEvent.click(step('Next photograph'));
        expect(place()).not.toBe(here);
        go(false);
        expect(place()).toBe(here);
        expect(document.querySelector('[data-viewer-offline]')).toHaveTextContent(offlineText('next'));
        expect(announcer()).toHaveTextContent(offlineText('next'));
        // Its page still waits (pageRequests), so a press asks for nothing more.
        fireEvent.click(step('Next photograph'));
        go(true);
        expect(document.querySelector('[data-viewer-offline]')).toBeNull();
        view.move(3);
        expect(router.replace).toHaveBeenCalledTimes(1);
        fireEvent.click(step('Previous photograph'));
        expect(router.replace).toHaveBeenLastCalledWith(photoHref(2), { scroll: false });
    });

    it('a move asked for offline waits for the zoom to end, whenever the connection returns', () => {
        renderShell('page', 2, { withImage: true });
        go(false);
        fireEvent.click(step('Next photograph'));
        fireEvent.click(zoom());
        go(true);
        expect(router.replace).not.toHaveBeenCalled();
        expect(zoom()).toHaveAttribute('aria-pressed', 'true');
        expect(document.querySelector('[data-viewer-offline]'), 'no longer offline').toBeNull();
        fireEvent.click(zoom());
        expect(router.replace).toHaveBeenCalledExactlyOnceWith(photoHref(3), { scroll: false });
    });

    it('and a press meanwhile is the move made', () => {
        renderShell('page', 2, { withImage: true });
        go(false);
        fireEvent.click(step('Previous photograph'));
        fireEvent.click(zoom());
        go(true);
        fireEvent.click(step('Next photograph'));
        expect(router.replace).toHaveBeenCalledExactlyOnceWith(photoHref(3), { scroll: false });
        expect(zoom()).toHaveAttribute('aria-pressed', 'false');
    });

    it('a move cut off on its way is held while the visitor is zoomed in, with no word that it is late', () => {
        vi.useFakeTimers();
        const release = vi.fn();
        const hold = vi.spyOn(pageRequests, 'holdPage').mockReturnValue(release);
        const view = renderShell('page', 2, { withImage: true });
        fireEvent.click(step('Next photograph'));
        go(false);
        fireEvent.click(zoom());
        expect(hold).toHaveBeenCalledExactlyOnceWith(photoHref(3));
        go(true);
        advance(MOVE_WAIT_MS * 2);
        expect(document.querySelector('[data-viewer-offline]')).toBeNull();
        expect(release).not.toHaveBeenCalled();
        // A press there ends the zoom, which lets the same move go on, and asks for no other.
        fireEvent.click(step('Next photograph'));
        expect(zoom()).toHaveAttribute('aria-pressed', 'false');
        expect(release).toHaveBeenCalledOnce();
        view.move(3);
        expect(router.replace).toHaveBeenCalledTimes(1);
    });

    it('gives the controls back when a move never comes, so a press asks again', () => {
        vi.useFakeTimers();
        renderShell('page', 2);
        const here = place();
        fireEvent.click(step('Next photograph'));
        advance(MOVE_WAIT_MS - 1);
        expect(document.querySelector('[data-viewer-offline]')).toBeNull();
        advance(1);
        expect(place()).toBe(here);
        expect(document.querySelector('[data-viewer-offline]')).toHaveTextContent(lateText('next'));
        // In the words of the buttons (RETRY_LABEL).
        expect(lateText('next')).toBe('The next photograph is taking a long time. Try again.');
        fireEvent.click(step('Next photograph'));
        expect(document.querySelector('[data-viewer-offline]')).toBeNull();
        expect(router.replace).toHaveBeenCalledTimes(2);
    });

    it('the notice fades after a few seconds, stays for a screen reader, and returns on the next press', () => {
        vi.useFakeTimers();
        renderShell('page', 2);
        go(false);
        const notice = () => document.querySelector('[data-viewer-offline]')!;
        fireEvent.click(step('Next photograph'));
        advance(OFFLINE_NOTICE_MS - 1);
        expect(notice()).not.toHaveAttribute('data-faded');
        advance(1);
        expect(notice()).toHaveAttribute('data-faded');
        expect(notice()).toHaveTextContent(offlineText('next'));
        expect(notice()).not.toHaveAttribute('aria-hidden');
        // The same press again: its whole time again.
        fireEvent.click(step('Next photograph'));
        expect(notice()).not.toHaveAttribute('data-faded');
        advance(OFFLINE_NOTICE_MS - 1);
        fireEvent.click(step('Next photograph'));
        advance(OFFLINE_NOTICE_MS - 1);
        expect(notice()).not.toHaveAttribute('data-faded');
        advance(1);
        expect(notice()).toHaveAttribute('data-faded');
    });

    it('an end offline is still the end', () => {
        renderShell('page', 3);
        online = false;
        fireEvent.click(step('Next photograph'));
        expect(announcer()).toHaveTextContent('Last photograph in Fixture series.');
        expect(document.querySelector('[data-viewer-offline]')).toBeNull();
    });
});

describe('bug 5: the revision check, for every visitor', () => {
    let hidden = false;
    beforeEach(() => {
        hidden = false;
        vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (hidden ? 'hidden' : 'visible'));
        window.history.replaceState(null, '', photoHref(2));
    });
    const checks = () => fetchMock.mock.calls.map(([url]) => String(url));
    // The served revision is REVISED: a check in the one before gets the 409, one in REVISED a 200.
    // The 409 says whether the photograph shown is still there (#178 review): kept, under a renamed series, or gone.
    const revised409 = (photo?: 'kept' | 'renamed' | 'gone') =>
        fetchMock.mockImplementation(async (url: string) =>
            String(url).includes(REVISION)
                ? new Response(JSON.stringify({ reason: 'revision-changed', ...(photo && { photo }) }), { status: 409 })
                : new Response(JSON.stringify({ revisionId: REVISED, photoId: '', image: null, accent: null }), { status: 200 }),
        );
    const setHidden = (value: boolean) =>
        act(() => {
            hidden = value;
            document.dispatchEvent(new Event('visibilitychange'));
        });

    it.each([false, true])('asks nothing on a load, then once every 30 s for the photograph shown, in its revision (reduced motion %s)', async (reduced) => {
        setPrefersReducedMotion(reduced);
        vi.useFakeTimers();
        renderShell('page', 2);
        advance(29_999);
        await flush();
        expect(fetchMock).not.toHaveBeenCalled();
        advance(1);
        await flush();
        expect(checks()).toEqual([`/api/catalog/series/fixture/photos/${id(2)}?revision=${REVISION}`]);
        advance(30_000);
        await flush();
        expect(fetchMock).toHaveBeenCalledTimes(2);
        // A 200 is only a yes: nothing is dropped, and it's never kept as a peek.
        expect(router.refresh).not.toHaveBeenCalled();
        expect(router.replace).not.toHaveBeenCalled();
        expect(document.querySelectorAll('[data-viewer-peek]')).toHaveLength(0);
    });

    it('keeps one interval across moves, and asks for the photograph shown then', async () => {
        vi.useFakeTimers();
        const { move } = renderShell('modal', 1);
        advance(20_000);
        fireEvent.click(step('Next photograph'));
        move(2);
        // Since the move, the next photograph is asked for too, for its file (see below). The check is the shown one's.
        advance(1000);
        await flush();
        fetchMock.mockClear();
        advance(9000);
        await flush();
        expect(checks()).toEqual([`/api/catalog/series/fixture/photos/${id(2)}?revision=${REVISION}`]);
    });

    it('in the modal, a 409 drops the prefetched pages with one refresh, and the neighbours are prefetched again in the new revision', async () => {
        vi.useFakeTimers();
        const { move } = renderShell('modal', 2);
        advance(1000);
        const before = router.prefetch.mock.calls.length;
        expect(before).toBe(2);
        revised409();
        advance(30_000);
        await flush();
        expect(router.refresh).toHaveBeenCalledOnce();
        // The refresh lands: the same photograph in the revision served.
        move(2, { revision: REVISED });
        advance(1000);
        expect(router.prefetch.mock.calls.length).toBe(before + 2);
        advance(30_000);
        await flush();
        expect(router.refresh).toHaveBeenCalledOnce();
    });

    it('on a page no move has left, a 409 for a photograph that\'s gone asks for the page again where it lands in the Viewer', async () => {
        vi.useFakeTimers();
        const { move } = renderShell('page', 2);
        revised409('gone');
        advance(30_000);
        await flush();
        // A refresh of a directly loaded page would land a dropped photograph on the site's not-found page, outside
        // the Viewer. A replace to the same URL comes back through the intercepted route, like a move.
        expect(router.replace).toHaveBeenCalledExactlyOnceWith(`${photoHref(2)}`, { scroll: false });
        expect(router.refresh).not.toHaveBeenCalled();
        // It lands in the revision served, which drops the prefetched pages once.
        move(2, { revision: REVISED });
        await flush();
        expect(router.refresh).toHaveBeenCalledOnce();
    });

    it.each([['kept'], ['an answer that doesn\'t say']] as const)('on a page no move has left, a 409 for a photograph %s refreshes: nothing remounts', async (said) => {
        vi.useFakeTimers();
        renderShell('page', 2);
        revised409(said === 'kept' ? 'kept' : undefined);
        advance(30_000);
        await flush();
        expect(router.refresh).toHaveBeenCalledOnce();
        expect(router.replace).not.toHaveBeenCalled();
    });

    it('on a page no move has left, a 409 under a renamed series asks for the page again, and focus and the zoomed scroll come back on the remounted photograph', async () => {
        vi.useFakeTimers();
        const { move } = renderShell('page', 2, { technical: true });
        const toggle = () => screen.getByRole('button', { name: 'Camera details' });
        toggle().focus();
        revised409('renamed');
        advance(30_000);
        await flush();
        expect(router.replace).toHaveBeenCalledExactlyOnceWith(photoHref(2), { scroll: false });
        // It comes back through the other slot, a new photograph element: the old toggle is gone with focus on it.
        const before = toggle();
        move(2, { technical: true, revision: REVISED, mount: 'slot/' });
        expect(before.isConnected).toBe(false);
        expect(document.activeElement).toBe(toggle());
    });

    it('on a page after a move, a 409 refreshes', async () => {
        vi.useFakeTimers();
        const { move } = renderShell('page', 1);
        fireEvent.click(step('Next photograph'));
        move(2);
        router.replace.mockClear();
        revised409();
        advance(30_000);
        await flush();
        expect(router.refresh).toHaveBeenCalledOnce();
        expect(router.replace).not.toHaveBeenCalled();
    });

    it('asks nothing while the tab is hidden, and asks at once when it\'s visible again', async () => {
        vi.useFakeTimers();
        renderShell('page', 2);
        advance(10_000);
        setHidden(true);
        advance(120_000);
        await flush();
        expect(fetchMock).not.toHaveBeenCalled();
        setHidden(false);
        await flush();
        expect(fetchMock).toHaveBeenCalledOnce();
        advance(29_999);
        await flush();
        expect(fetchMock).toHaveBeenCalledOnce();
        advance(1);
        await flush();
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('waits for a move on its way before it acts on a 409', async () => {
        vi.useFakeTimers();
        let answer: (response: Response) => void = () => undefined;
        fetchMock.mockImplementation(() => new Promise<Response>((resolve) => (answer = resolve)));
        const { move } = renderShell('modal', 2);
        advance(30_000);
        fireEvent.click(step('Next photograph'));
        answer(new Response('{}', { status: 409 }));
        await flush();
        expect(router.refresh).not.toHaveBeenCalled();
        move(3);
        await flush();
        expect(router.refresh).toHaveBeenCalledOnce();
    });

    it('leaves no timer and no listener after close, and ignores an answer that comes after it', async () => {
        vi.useFakeTimers();
        let answer: (response: Response) => void = () => undefined;
        fetchMock.mockImplementation(() => new Promise<Response>((resolve) => (answer = resolve)));
        const added = vi.spyOn(document, 'addEventListener');
        const removed = vi.spyOn(document, 'removeEventListener');
        const windowAdded = vi.spyOn(window, 'addEventListener');
        const windowRemoved = vi.spyOn(window, 'removeEventListener');
        const { unmount } = renderShell('modal', 3);
        fireEvent.click(step('Next photograph'));
        fireEvent.click(step('Next photograph'));
        advance(30_000);
        unmount();
        answer(new Response('{}', { status: 409 }));
        await flush();
        expect(router.refresh).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
        const count = (spy: typeof added, type: string) => spy.mock.calls.filter(([name]) => name === type).length;
        for (const type of ['keydown', 'visibilitychange']) expect(count(removed, type), type).toBe(count(added, type));
        for (const type of ['blur', 'online', 'offline']) expect(count(windowRemoved, type), type).toBe(count(windowAdded, type));
    });
});

describe('saveData (#174)', () => {
    afterEach(() => {
        delete (navigator as { connection?: unknown }).connection;
    });

    it('skips the idle neighbour prefetch when the visitor asks to save data', () => {
        Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } });
        vi.useFakeTimers();
        const { move } = renderShell('page', 2);
        advance(5000);
        move(3);
        advance(5000);
        expect(router.prefetch).not.toHaveBeenCalled();
    });

    it('prefetches as before when saveData is off or unknown', () => {
        Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: false } });
        vi.useFakeTimers();
        renderShell('page', 2);
        advance(5000);
        expect(router.prefetch).toHaveBeenCalledTimes(2);
    });
});

describe('the next photograph\'s file, ahead of the press', () => {
    /** The photographs loading off the page: each one's ID, the sizes it asks at, and whether it still loads. */
    let made: HTMLElement[] = [];
    const ahead = () =>
        made
            .filter((element) => !element.isConnected && element.querySelector('img[src]') !== null)
            .map((element) => /ph_[0-9a-f-]+/.exec(element.querySelector('img')!.src)![0]);
    const idle = async () => {
        advance(2000);
        await flush();
    };
    /** jsdom loads nothing, so the photograph shown is in once this says so. */
    const loaded = () => fireEvent.load(document.querySelector('[data-viewer-current] img')!);
    beforeEach(() => {
        vi.useFakeTimers();
        made = [];
        const create = document.createElement.bind(document);
        vi.spyOn(document, 'createElement').mockImplementation(((tag: string, options?: ElementCreationOptions) => {
            const element = create(tag, options);
            if (tag === 'picture') made.push(element);
            return element;
        }) as typeof document.createElement);
        vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(false);
        fetchMock.mockImplementation(async (url: string) => {
            const photoId = /photos\/([^/?]+)/.exec(url)![1];
            return new Response(JSON.stringify({ revisionId: REVISION, photoId, image: imageOf(Number(photoId.slice(-1))), accent: null }), { status: 200 });
        });
    });
    afterEach(() => {
        delete (navigator as { connection?: unknown }).connection;
    });

    it('is asked for after a move, one, the way it went, once the photograph here is in, at the sizes it will show at', async () => {
        const { move } = renderShell('page', 1, { withImage: true });
        loaded();
        await idle();
        expect(fetchMock).not.toHaveBeenCalled();
        fireEvent.click(step('Next photograph'));
        move(2);
        await idle();
        expect(ahead()).toEqual([]);
        loaded();
        await idle();
        expect(ahead()).toEqual([id(3)]);
        const sizes = (root: ParentNode) => [...root.querySelectorAll('source')].map((source) => [source.media, source.type, source.sizes]);
        expect(sizes(made.find((element) => !element.isConnected)!)).toEqual(sizes(document.querySelector('[data-viewer-current]')!));
        expect(document.querySelectorAll('main picture')).toHaveLength(1);
        // Zoomed, nothing loads but the photograph's own larger file.
        fireEvent.click(zoom());
        expect(ahead()).toEqual([id(2)]);
    });

    it('is asked for by a pointer on an arrow, and by focus on one, before any move, and the other way stops it', async () => {
        renderShell('page', 2, { withImage: true });
        loaded();
        fireEvent.pointerEnter(step('Next photograph'));
        await idle();
        // Not in yet here, so it waits for the photograph shown.
        expect(ahead()).toEqual([]);
        loaded();
        await idle();
        expect(ahead()).toEqual([id(3)]);
        act(() => step('Previous photograph').focus());
        expect(ahead()).toEqual([]);
        loaded();
        await idle();
        expect(ahead()).toEqual([id(1)]);
    });

    it('is never asked for by a visitor who saves data', async () => {
        Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } });
        const { move } = renderShell('page', 1, { withImage: true });
        fireEvent.pointerEnter(step('Next photograph'));
        fireEvent.click(step('Next photograph'));
        move(2);
        loaded();
        await idle();
        expect(ahead()).toEqual([]);
        expect(fetchMock).not.toHaveBeenCalled();
    });
});

describe('a photograph unpublished or moved mid-visit (#178)', () => {
    const heading = () => screen.getByRole('heading', { level: 1, name: 'This photograph is no longer here' });

    it('on a page, a move that lands on it shows ViewerUnavailable: announced, focus on its heading, and a link back to the series', () => {
        vi.useFakeTimers();
        const { show } = renderShell('page', 2);
        const next = step('Next photograph');
        next.focus();
        fireEvent.click(next);
        show(<ViewerUnavailable />);
        expect(document.activeElement).toBe(heading());
        // No moves from a photograph that isn't there: the controls for it go.
        expect(screen.queryByRole('button', { name: 'Next photograph' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Zoom' })).toBeNull();
        expect(stage()).toBeNull();
        expect(screen.getByRole('link', { name: 'Back to the series' })).toHaveAttribute('href', '/work/fixture');
        expect(document.querySelector('[data-viewer-unavailable]')?.closest('[data-surface="viewer"]')).toBe(root());
        advance(1000);
        expect(announcer()).toHaveTextContent('This photograph is no longer here. It was unpublished or moved after this page loaded.');
    });

    it('in the modal, it names the dialog, and the way back is one Back to the series under it', () => {
        const { show } = renderShell('modal', 2);
        fireEvent.click(step('Next photograph'));
        show(<ViewerUnavailable />);
        expect(document.activeElement).toBe(heading());
        expect(root()).toHaveAttribute('aria-labelledby', heading().id);
        fireEvent.click(screen.getByRole('button', { name: 'Back to the series' }));
        expect(router.back).toHaveBeenCalledOnce();
    });

    it('opens the modal for it even when no photograph came first, so a stale entry still says what happened', () => {
        render(
            <ViewerShell mode="modal">
                <ViewerUnavailable />
            </ViewerShell>,
        );
        expect(showModal).toHaveBeenCalledOnce();
        expect(root()).toHaveAttribute('open');
        expect(document.activeElement).toBe(heading());
    });

    it('makes no check and no prefetch while it shows, and a photograph after it is a Viewer again', async () => {
        vi.useFakeTimers();
        const { show, move } = renderShell('modal', 2);
        show(<ViewerUnavailable />);
        router.prefetch.mockClear();
        advance(60_000);
        await flush();
        expect(fetchMock).not.toHaveBeenCalled();
        expect(router.prefetch).not.toHaveBeenCalled();
        move(1);
        expect(step('Next photograph')).toBeInTheDocument();
    });
});

describe('a renamed series, the end said alone before a move\'s message settles, Escape and Zoom focus, one check at a time, ViewerUnavailable\'s refresh, a neighbour prefetched again (#178)', () => {
    beforeEach(() => {
        vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => 'visible');
    });

    it('moves the address to the canonical URL when a photograph renders under a former slug of its series, and nothing remounts', () => {
        window.history.replaceState(null, '', `/work/fixture-old/photo/${id(2)}?from=mail`);
        const replaced = vi.spyOn(window.history, 'replaceState');
        renderShell('modal', 2);
        expect(window.location.pathname).toBe(photoHref(2));
        expect(window.location.search).toBe('?from=mail');
        expect(replaced).toHaveBeenCalledOnce();
        expect(router.replace).not.toHaveBeenCalled();
        // Already canonical: nothing to move.
        replaced.mockClear();
        document.body.innerHTML = '';
        renderShell('page', 3);
        window.history.replaceState(null, '', photoHref(3));
        replaced.mockClear();
        renderShell('page', 3);
        expect(replaced).not.toHaveBeenCalled();
    });

    it.each([
        ['page', 'ArrowRight', 3, 'Last photograph in Fixture series.'],
        ['modal', 'ArrowRight', 3, 'Last photograph in Fixture series.'],
        ['page', 'ArrowLeft', 1, 'First photograph in Fixture series.'],
        ['modal', 'ArrowLeft', 1, 'First photograph in Fixture series.'],
    ] as const)('in the %s, %s at the end before the move\'s message settles says the end alone, and the photograph is never announced after it', (mode, key, to, end) => {
        vi.useFakeTimers();
        const { move } = renderShell(mode, 2);
        const ears = listen(announcer());
        fireEvent.keyDown(document.body, { key });
        move(to);
        advance(100);
        fireEvent.keyDown(document.body, { key });
        advance(1000);
        expect(ears.heard()).toEqual([end]);
        expect(announcer()).toHaveTextContent(end);
        ears.stop();
    });

    it('forgets an Escape the zoom took once its key is done, so a later cancel on its own closes the modal', () => {
        vi.useFakeTimers();
        renderShell('modal', 2, { withImage: true });
        fireEvent.click(zoom());
        // The browser may send no cancel after a key the page took.
        fireEvent.keyDown(stage(), { key: 'Escape' });
        expect(stage()).not.toHaveAttribute('data-zoomed');
        advance(1);
        act(() => {
            root().dispatchEvent(new Event('cancel', { cancelable: true }));
        });
        expect(router.back).toHaveBeenCalledOnce();
    });

    it('puts focus on Zoom when the zoomed region it was in resets, even once the browser has moved it to the body', () => {
        renderShell('page', 2, { withImage: true });
        fireEvent.click(zoom());
        const region = stage();
        region.focus();
        // A browser's focus fixup: the region drops focus to the body the moment its tabindex goes.
        const removeAttribute = region.removeAttribute.bind(region);
        region.removeAttribute = (name: string) => {
            removeAttribute(name);
            if (name.toLowerCase() === 'tabindex') region.blur();
        };
        fireEvent.click(zoom());
        expect(document.activeElement).toBe(zoom());
    });

    it('never overlaps two revision checks: a check still waiting skips the next', async () => {
        vi.useFakeTimers();
        let answer: (response: Response) => void = () => undefined;
        fetchMock.mockImplementation(() => new Promise<Response>((resolve) => (answer = resolve)));
        renderShell('page', 2);
        advance(30_000);
        advance(30_000);
        await flush();
        expect(fetchMock).toHaveBeenCalledOnce();
        answer(new Response(JSON.stringify({ revisionId: REVISION, photoId: id(2), image: null, accent: null }), { status: 200 }));
        await flush();
        advance(30_000);
        await flush();
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('in the modal, a move that lands on ViewerUnavailable refreshes once, so Back lands on the series as it is now', () => {
        const { show } = renderShell('modal', 2);
        fireEvent.click(step('Next photograph'));
        show(<ViewerUnavailable />);
        expect(router.refresh).toHaveBeenCalledOnce();
    });

    it('on a page, a move that lands on ViewerUnavailable doesn\'t refresh: the link back loads the series afresh', () => {
        const { show } = renderShell('page', 2);
        fireEvent.click(step('Next photograph'));
        show(<ViewerUnavailable />);
        expect(router.refresh).not.toHaveBeenCalled();
    });

    it('prefetches a neighbour again when Next invalidates its prefetched page, and not after close', () => {
        vi.useFakeTimers();
        const { unmount } = renderShell('page', 2);
        advance(1000);
        expect(router.prefetch).toHaveBeenCalledTimes(2);
        const [href, options] = router.prefetch.mock.calls[0] as [string, { kind: string; onInvalidate?: () => void }];
        expect(options).toEqual({ kind: 'full', onInvalidate: expect.any(Function) });
        act(() => options.onInvalidate?.());
        advance(1000);
        expect(router.prefetch).toHaveBeenCalledTimes(3);
        expect(router.prefetch).toHaveBeenLastCalledWith(href, expect.objectContaining({ kind: 'full' }));
        unmount();
        act(() => options.onInvalidate?.());
        advance(1000);
        expect(router.prefetch).toHaveBeenCalledTimes(3);
    });
});

describe('#246: the status is empty again once its message has been heard', () => {
    const MOVED = 'Photograph 2 of 3. Fixture title 2. A described photograph, number 2.';
    const END = 'Last photograph in Fixture series.';

    it.each(['page', 'modal'] as const)('in the %s, a move\'s message stays at least a second after it lands, then the status is empty', (mode) => {
        vi.useFakeTimers();
        const { move } = renderShell(mode, 1);
        fireEvent.click(step('Next photograph'));
        move(2);
        advance(250);
        expect(announcer().textContent).toBe(MOVED);
        advance(1000);
        expect(announcer().textContent).toBe(MOVED);
        advance(9000);
        expect(announcer().textContent).toBe('');
    });

    it('empties the status LIVE_HOLD_MS after a move\'s message lands, the hold Home\'s carousel keeps too', () => {
        vi.useFakeTimers();
        const { move } = renderShell('page', 1);
        fireEvent.click(step('Next photograph'));
        move(2);
        advance(250 + LIVE_HOLD_MS - 1);
        expect(announcer().textContent).toBe(MOVED);
        advance(1);
        expect(announcer().textContent).toBe('');
    });

    it('says an end at once, keeps it at least a second, then empties the status', () => {
        vi.useFakeTimers();
        renderShell('page', 3);
        fireEvent.click(step('Next photograph'));
        expect(announcer().textContent).toBe(END);
        advance(1000);
        expect(announcer().textContent).toBe(END);
        advance(9000);
        expect(announcer().textContent).toBe('');
    });

    it('still says a repeat that comes while the clear is pending, and holds it from its own landing', () => {
        vi.useFakeTimers();
        renderShell('page', 3);
        const region = announcer();
        const ears = listen(region);
        fireEvent.click(step('Next photograph'));
        advance(500);
        fireEvent.click(step('Next photograph'));
        // Cleared first and set REPEAT_GAP_MS later, as before, so the second landing is a change a screen reader hears.
        expect(region.textContent).toBe('');
        advance(100);
        expect(ears.landings(END)).toBe(2);
        // The first message's clear doesn't take the second one early.
        advance(1000);
        expect(region.textContent).toBe(END);
        advance(9000);
        expect(region.textContent).toBe('');
        expect(announcer()).toBe(region);
        ears.stop();
    });

    it('says a repeat that comes after the clear at once', () => {
        vi.useFakeTimers();
        renderShell('page', 3);
        const ears = listen(announcer());
        fireEvent.click(step('Next photograph'));
        advance(10_000);
        expect(announcer().textContent).toBe('');
        fireEvent.click(step('Next photograph'));
        expect(announcer().textContent).toBe(END);
        expect(ears.landings(END)).toBe(2);
        ears.stop();
    });

    it('empties the status after an offline move\'s message, and the notice by the controls stays', () => {
        vi.useFakeTimers();
        vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => false);
        renderShell('page', 2);
        fireEvent.click(step('Next photograph'));
        const offline = "You’re offline. The next photograph will load once you’re back online.";
        expect(announcer().textContent).toBe(offline);
        advance(1000);
        expect(announcer().textContent).toBe(offline);
        advance(9000);
        expect(announcer().textContent).toBe('');
        expect(document.querySelector('[data-viewer-offline]')).toHaveTextContent(offline);
    });

    it('empties the status after the unavailable announcement, and the heading stays', () => {
        vi.useFakeTimers();
        const { show } = renderShell('page', 2);
        fireEvent.click(step('Next photograph'));
        show(<ViewerUnavailable />);
        advance(250);
        expect(announcer().textContent).toBe('This photograph is no longer here. It was unpublished or moved after this page loaded.');
        advance(10_000);
        expect(announcer().textContent).toBe('');
        expect(screen.getByRole('heading', { name: 'This photograph is no longer here' })).toBeInTheDocument();
    });
});
