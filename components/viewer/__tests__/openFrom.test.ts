import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openFrom, returnTo, returnToPage } from '../openFrom';

// jsdom lays nothing out and animates nothing, so the boxes and Element.animate stand in here.
interface Call {
    element: Element;
    keyframes: Keyframe[];
    animation: { playState: string; finish: () => void; cancel: () => void; onfinish: (() => void) | null };
}
let calls: Call[] = [];

function imageAt(box: DOMRect, loaded = true): HTMLImageElement {
    const image = document.createElement('img');
    Object.defineProperties(image, { complete: { value: loaded }, naturalWidth: { value: loaded ? 300 : 0 }, naturalHeight: { value: loaded ? 200 : 0 }, currentSrc: { value: 'http://localhost/media/a/w400.avif' } });
    image.getBoundingClientRect = () => box;
    return image;
}

function modal(image: HTMLImageElement): HTMLDialogElement {
    const dialog = document.createElement('dialog');
    dialog.setAttribute('open', '');
    dialog.innerHTML = '<header></header><div data-viewer-stage><figure data-viewer-current></figure></div><section data-viewer-reading></section>';
    const print = dialog.querySelector('figure')!;
    print.getBoundingClientRect = () => new DOMRect(200, 100, 600, 400);
    print.append(image);
    document.body.append(dialog);
    return dialog;
}

function link(box: DOMRect): HTMLAnchorElement {
    const anchor = document.createElement('a');
    anchor.append(imageAt(box));
    document.body.append(anchor);
    return anchor;
}

const callOn = (element: Element | null) => calls.find((call) => call.element === element);

beforeEach(() => {
    calls = [];
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => (run(0), 0));
    Object.assign(Element.prototype, {
        animate(this: Element, keyframes: Keyframe[]) {
            const animation: Call['animation'] = { playState: 'running', onfinish: null, cancel: vi.fn(), finish: vi.fn(() => animation.onfinish?.()) };
            calls.push({ element: this, keyframes, animation });
            return animation;
        },
    });
});
afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(Element.prototype, 'animate');
    document.body.innerHTML = '';
});

describe('the modal opens out of the photograph pressed', () => {
    it('grows it from its place, and holds nothing outside the stage once it lands', () => {
        const dialog = modal(imageAt(new DOMRect(200, 100, 600, 400)));
        openFrom(dialog, link(new DOMRect(20, 300, 300, 200)));
        const stage = dialog.querySelector<HTMLElement>('[data-viewer-stage]')!;
        const flight = callOn(dialog.querySelector('figure'))!;
        expect(flight.keyframes[0].transform).toBe('translate(-180px, 200px) scale(0.5, 0.5)');
        expect(stage.style.overflow).toBe('visible');
        flight.animation.onfinish!();
        expect(stage.style.overflow).toBe('');
    });

    it('shows the series page\'s file until its own arrives', () => {
        const slow = imageAt(new DOMRect(200, 100, 600, 400), false);
        openFrom(modal(slow), link(new DOMRect(20, 300, 300, 200)));
        expect(slow.style.backgroundImage).toContain('w400.avif');
    });

    it('goes on through a press or a key that closes, which takes the photograph back from where it is', () => {
        const dialog = modal(imageAt(new DOMRect(200, 100, 600, 400)));
        dialog.querySelector('header')!.innerHTML = '<button data-viewer-close></button>';
        openFrom(dialog, link(new DOMRect(20, 300, 300, 200)));
        const close = dialog.querySelector('button')!;
        dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        close.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        for (const { animation } of calls) expect(animation.finish).not.toHaveBeenCalled();
        close.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        for (const { animation } of calls) expect(animation.finish).toHaveBeenCalledOnce();
    });

    it('ends at a press, and flies from nowhere when the link is off screen', () => {
        const dialog = modal(imageAt(new DOMRect(200, 100, 600, 400)));
        openFrom(dialog, link(new DOMRect(20, 5000, 300, 200)));
        expect(callOn(dialog.querySelector('figure'))).toBeUndefined();
        dialog.dispatchEvent(new Event('pointerdown'));
        for (const { animation } of calls) expect(animation.finish).toHaveBeenCalledOnce();
    });
});

describe('the modal closes back into its place', () => {
    it('sends a copy there, hidden from assistive technology, and takes it away when it lands', () => {
        const dialog = modal(imageAt(new DOMRect(200, 100, 600, 400)));
        returnTo(dialog, link(new DOMRect(20, 300, 300, 200)));
        const layer = document.body.querySelector<HTMLElement>('body > [aria-hidden="true"]')!;
        const copy = layer.querySelector('img')!;
        expect(callOn(copy)!.keyframes[0].transform).toBe('translate(180px, -200px) scale(2, 2)');
        callOn(copy)!.animation.onfinish!();
        expect(layer.isConnected).toBe(false);
    });

    it('fades the bar and the words from where they were, with no name twice on the page and nothing to press', () => {
        const dialog = modal(imageAt(new DOMRect(200, 100, 600, 400)));
        dialog.className = 'viewer';
        const header = dialog.querySelector('header')!;
        header.innerHTML = '<h1 id="name">Harbor</h1>';
        header.style.opacity = '0.4';
        header.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 56);
        // Read past the foot of the screen, the words have nothing to fade.
        dialog.querySelector<HTMLElement>('[data-viewer-reading]')!.getBoundingClientRect = () => new DOMRect(0, window.innerHeight + 10, 1000, 300);
        returnTo(dialog, link(new DOMRect(20, 300, 300, 200)));
        const around = document.body.querySelector<HTMLElement>('body > [aria-hidden="true"] > .viewer')!;
        expect(around.inert).toBe(true);
        expect(around.children).toHaveLength(1);
        expect((around.firstElementChild as HTMLElement).style.opacity).toBe('0.4');
        expect((around.firstElementChild as HTMLElement).style.width).toBe('1000px');
        expect(document.querySelectorAll('#name')).toHaveLength(1);
        // The next page is named by the first h1 there is, when its title is late.
        expect(document.querySelectorAll('h1')).toHaveLength(1);
        expect(around.textContent).toBe('Harbor');
        expect(callOn(around)!.keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    });

    it('goes in its mat, which ends as the one its place has', () => {
        const dialog = modal(imageAt(new DOMRect(200, 100, 600, 400)));
        dialog.querySelector('figure')!.style.boxShadow = '0px 0px 0px 14px white';
        const anchor = link(new DOMRect(20, 300, 300, 200));
        anchor.querySelector('img')!.style.boxShadow = '0px 0px 0px 5px white';
        returnTo(dialog, anchor);
        const flight = callOn(document.body.querySelector('body > [aria-hidden="true"] img'))!;
        expect(flight.keyframes[0].boxShadow).toContain('7.000px');
        expect(flight.keyframes[1].boxShadow).toContain('5px');
    });

    it('lands at the strength the series page shows it at, and opens from that', () => {
        const anchor = link(new DOMRect(20, 300, 300, 200));
        anchor.style.opacity = '0.9';
        const dialog = modal(imageAt(new DOMRect(200, 100, 600, 400)));
        openFrom(dialog, anchor);
        expect(callOn(dialog.querySelector('figure'))!.keyframes.map(({ opacity }) => opacity)).toEqual([0.9, 1]);
        returnTo(dialog, anchor);
        const copy = callOn(document.body.querySelector('body > [aria-hidden="true"] img'))!;
        expect(copy.keyframes.map(({ opacity }) => opacity)).toEqual([1, 0.9]);
        // Never both at once: its own is hidden until the copy goes.
        const own = calls.filter((call) => call.element === anchor.querySelector('img')).at(-1)!;
        expect(own.animation.cancel).not.toHaveBeenCalled();
        copy.animation.onfinish!();
        expect(own.animation.cancel).toHaveBeenCalledOnce();
    });

    it('waits over a place whose own file is still loading, then goes', () => {
        const anchor = document.createElement('a');
        const slow = imageAt(new DOMRect(20, 300, 300, 200), false);
        anchor.append(slow);
        document.body.append(anchor);
        returnTo(modal(imageAt(new DOMRect(200, 100, 600, 400))), anchor);
        const layer = document.body.querySelector<HTMLElement>('body > [aria-hidden="true"]')!;
        const flight = callOn(layer.querySelector('img'))!;
        expect(flight.keyframes[0].transform).toBe('translate(180px, -200px) scale(2, 2)');
        flight.animation.onfinish!();
        expect(layer.isConnected).toBe(true);
        slow.dispatchEvent(new Event('load'));
        expect(layer.isConnected).toBe(false);
    });

    it('is put in the page afresh when it changes place, so the browser logs no shift', () => {
        const places: string[] = [];
        const append = vi.spyOn(document.body, 'append').mockImplementation(function (this: HTMLElement, ...nodes) {
            for (const node of nodes) {
                if (node instanceof HTMLElement && node.ariaHidden !== null) places.push(node.style.position);
                this.appendChild(node as Node);
            }
        });
        const anchor = link(new DOMRect(20, 300, 300, 200));
        const dialog = modal(imageAt(new DOMRect(200, 100, 600, 400)));
        places.length = 0;
        returnTo(dialog, anchor);
        append.mockRestore();
        expect(places.filter(Boolean)).toEqual(['fixed', 'absolute']);
        expect(document.body.querySelectorAll('body > [aria-hidden="true"]')).toHaveLength(1);
    });

    it('starts cut where the stage cuts it, as when it is zoomed, and opens up on the way', () => {
        const dialog = modal(imageAt(new DOMRect(0, 0, 1200, 800)));
        Object.defineProperty(dialog, 'clientWidth', { value: 1200 });
        dialog.querySelector('[data-viewer-stage]')!.getBoundingClientRect = () => new DOMRect(100, 50, 1000, 600);
        const cuts: string[] = [];
        const steps = [0, 0.5, 1];
        const animate = Element.prototype.animate;
        Element.prototype.animate = function (this: HTMLElement, ...args) {
            return Object.assign(animate.apply(this, args), { effect: { getComputedTiming: () => ({ progress: steps.shift() ?? 1 }) } });
        } as typeof animate;
        vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => {
            const cut = document.body.querySelector<HTMLElement>('body > [aria-hidden="true"] img')?.style.clipPath;
            if (cut && document.body.querySelector<HTMLElement>('body > [aria-hidden="true"]')!.style.position === 'absolute') cuts.push(cut);
            run(0);
            return 0;
        });
        returnTo(dialog, link(new DOMRect(20, 300, 300, 200)));
        const copy = document.body.querySelector<HTMLElement>('body > [aria-hidden="true"] img')!;
        expect(cuts).toEqual(['inset(12.5px 25px 37.5px 25px)', 'inset(6.25px 12.5px 18.75px 12.5px)']);
        expect(copy.style.clipPath).toBe('');
    });

    it('comes in whole from past the edge of the screen, part way through a move, while the one sliding out fades', () => {
        vi.stubGlobal('innerWidth', 1200);
        const dialog = modal(imageAt(new DOMRect(1100, 100, 600, 400)));
        Object.defineProperty(dialog, 'clientWidth', { value: 1200 });
        const stage = dialog.querySelector('[data-viewer-stage]')!;
        stage.getBoundingClientRect = () => new DOMRect(0, 50, 1200, 600);
        stage.insertAdjacentHTML('beforeend', '<div data-viewer-peek="previous"></div><div data-viewer-peek="next"></div>');
        const [before, after] = stage.querySelectorAll('[data-viewer-peek]');
        before.append(imageAt(new DOMRect(-100, 100, 600, 400)));
        after.append(imageAt(new DOMRect(2300, 100, 600, 400)));
        returnTo(dialog, link(new DOMRect(20, 300, 300, 200)));
        const images = [...document.body.querySelectorAll<HTMLElement>('body > [aria-hidden="true"] img')];
        expect(images).toHaveLength(2);
        expect(images[0].style.left).toBe('-100px');
        expect(images[1].style.clipPath).toBe('');
    });

    it('goes with the page once it has its place, so a scroll takes both', () => {
        returnTo(modal(imageAt(new DOMRect(200, 100, 600, 400))), link(new DOMRect(20, 300, 300, 200)));
        expect(document.body.querySelector<HTMLElement>('body > [aria-hidden="true"]')!.style.position).toBe('absolute');
    });

    it('fades a photograph with no place on screen where it is', () => {
        returnTo(modal(imageAt(new DOMRect(200, 100, 600, 400))), null);
        expect(callOn(document.body.querySelector('body > [aria-hidden="true"] img'))!.keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    });

    it('keeps the ring off its empty place until it lands', () => {
        const anchor = link(new DOMRect(20, 300, 300, 200));
        returnTo(modal(imageAt(new DOMRect(200, 100, 600, 400))), anchor);
        expect(anchor).toHaveAttribute('data-landing');
        callOn(document.body.querySelector('body > [aria-hidden="true"] img'))!.animation.onfinish!();
        expect(anchor).not.toHaveAttribute('data-landing');
        // Nowhere to fly to, so nothing to wait for.
        const far = link(new DOMRect(20, 5000, 300, 200));
        returnTo(modal(imageAt(new DOMRect(200, 100, 600, 400))), far);
        expect(far).not.toHaveAttribute('data-landing');
    });
});

describe("the photograph's own page closes into its place on the series page", () => {
    let frames: FrameRequestCallback[] = [];
    const frame = () => frames.splice(0).forEach((run) => run(0));
    beforeEach(() => {
        frames = [];
        vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
    });
    const page = () => {
        const viewer = document.createElement('main');
        viewer.innerHTML = '<div data-viewer-stage><figure data-viewer-current></figure></div>';
        viewer.querySelector('figure')!.append(imageAt(new DOMRect(200, 100, 600, 400)));
        document.body.append(viewer);
        return viewer;
    };
    const layer = () => document.body.querySelector<HTMLElement>('body > [aria-hidden="true"]');

    it('keeps the ground up until the series page has gone to the photograph', () => {
        returnToPage(page(), 'ph_a');
        const entry = link(new DOMRect(20, 300, 300, 200));
        entry.id = 'photo-ph_a';
        entry.href = '/work/harbor/photo/ph_a';
        frame();
        expect(calls).toHaveLength(0);
        entry.focus();
        frame();
        expect(callOn(layer()!.querySelector('img'))!.keyframes[0].transform).toBe('translate(180px, -200px) scale(2, 2)');
    });

    it('goes to its place after 150 ms, however few frames those were, when nothing there takes focus', () => {
        const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
        returnToPage(page(), 'ph_a');
        const entry = link(new DOMRect(20, 300, 300, 200));
        entry.id = 'photo-ph_a';
        entry.href = '/work/harbor/photo/ph_a';
        now.mockReturnValue(1100);
        frame();
        expect(calls).toHaveLength(0);
        now.mockReturnValue(1160);
        frame();
        expect(callOn(layer()!.querySelector('img'))).toBeDefined();
        now.mockRestore();
    });

    it('keeps the ground up until the photographs on screen there are ready to paint, for 250 ms at most', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const arrive = (decode: () => Promise<void>) => {
            calls = [];
            document.body.innerHTML = '';
            returnToPage(page(), 'ph_a');
            const entry = link(new DOMRect(20, 300, 300, 200));
            entry.id = 'photo-ph_a';
            entry.href = '/work/harbor/photo/ph_a';
            const beside = document.createElement('span');
            beside.dataset.photo = 'cover';
            beside.append(Object.assign(imageAt(new DOMRect(20, 520, 300, 200)), { decode }));
            document.body.append(beside);
            entry.focus();
            frame();
        };
        const gone = () => callOn(layer()!.querySelector('img')) !== undefined;
        let ready = () => {};
        arrive(() => new Promise((resolve) => (ready = resolve)));
        await vi.advanceTimersByTimeAsync(100);
        expect(gone()).toBe(false);
        ready();
        await vi.advanceTimersByTimeAsync(0);
        expect(gone()).toBe(true);
        // One that fails holds nothing up, and one that never comes only so long.
        arrive(() => Promise.reject(new Error('broken')));
        await vi.advanceTimersByTimeAsync(1);
        expect(gone()).toBe(true);
        arrive(() => new Promise(() => {}));
        await vi.advanceTimersByTimeAsync(249);
        expect(gone()).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(gone()).toBe(true);
        vi.useRealTimers();
    });

    it('shows any other page at once', () => {
        returnToPage(page(), 'ph_a');
        frame();
        expect(layer()).toBeNull();
    });
});
