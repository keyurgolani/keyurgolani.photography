import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openFrom, returnTo, returnToPage } from '../openFrom';

// jsdom lays nothing out and animates nothing, so the boxes and Element.animate stand in here.
interface Call {
    element: Element;
    keyframes: Keyframe[];
    animation: { playState: string; finish: () => void; onfinish: (() => void) | null };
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
            const animation: Call['animation'] = { playState: 'running', onfinish: null, finish: vi.fn(() => animation.onfinish?.()) };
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

    it('fades a photograph with no place on screen where it is', () => {
        returnTo(modal(imageAt(new DOMRect(200, 100, 600, 400))), null);
        expect(callOn(document.body.querySelector('body > [aria-hidden="true"] img'))!.keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }]);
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

    it('shows any other page at once', () => {
        returnToPage(page(), 'ph_a');
        frame();
        expect(layer()).toBeNull();
    });
});
