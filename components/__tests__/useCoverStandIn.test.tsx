import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { arriveInFrame, useCoverStandIn } from '../useCoverStandIn';

/** A cover as either page has it. `src` names its file, `data-in` says whether it has arrived. */
function Cover({ name, src, arrived }: { name?: string; src: string; arrived: boolean }) {
    const image = useCoverStandIn(name);
    return <img ref={image} alt="cover" data-src={src} data-in={arrived || undefined} style={{ objectFit: 'cover' }} />;
}

describe('a press while a cover travels', () => {
    it('ends the travel for a link, so its page comes at once, and for nothing else', () => {
        const skipTransition = vi.fn();
        Object.assign(document, { activeViewTransition: { skipTransition } });
        render(<><Cover name="cover-p" src="/media/a/w800.avif" arrived /><Cover name="cover-q" src="/media/b/w800.avif" arrived /><a href="#about">About</a><button>Theme</button></>);
        screen.getByRole('button').click();
        expect(skipTransition).not.toHaveBeenCalled();
        screen.getByRole('link').click();
        expect(skipTransition).toHaveBeenCalledOnce();
        // At rest, or in a browser that doesn't say what is running, a press is a press.
        Object.assign(document, { activeViewTransition: null });
        expect(() => screen.getByRole('link').click()).not.toThrow();
        Reflect.deleteProperty(document, 'activeViewTransition');
    });
});

describe('useCoverStandIn', () => {
    const own = (is: boolean) => (is ? 640 : 0);
    const browser = () => {
        vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockImplementation(function (this: HTMLImageElement) { return 'in' in this.dataset; });
        vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockImplementation(function (this: HTMLImageElement) { return own('in' in this.dataset); });
        vi.spyOn(HTMLImageElement.prototype, 'currentSrc', 'get').mockImplementation(function (this: HTMLImageElement) { return this.dataset.src ?? ''; });
    };
    const behind = () => screen.getByAltText('cover').style.backgroundImage;
    afterEach(() => vi.restoreAllMocks());

    it("shows the last page's file, cropped as the cover is, until its own is in", () => {
        browser();
        render(<Cover name="cover-a" src="/media/a/w800.avif" arrived />).unmount();
        const next = render(<Cover name="cover-a" src="/media/a/w1920.avif" arrived={false} />);
        expect(behind()).toContain('/media/a/w800.avif');
        expect(screen.getByAltText('cover').style.backgroundSize).toBe('cover');
        next.unmount();
        // Its own never came, so the one that did is still the one to show.
        render(<Cover name="cover-a" src="/media/a/w1920.avif" arrived={false} />);
        expect(behind()).toContain('/media/a/w800.avif');
    });

    it('leaves alone a cover whose file is in, another series, and one with no shared name', () => {
        browser();
        render(<Cover name="cover-b" src="/media/b/w800.avif" arrived />).unmount();
        const first = render(<Cover name="cover-b" src="/media/b/w1920.avif" arrived />);
        expect(behind()).toBe('');
        first.unmount();
        const second = render(<Cover name="cover-c" src="/media/c/w1920.avif" arrived={false} />);
        expect(behind()).toBe('');
        second.unmount();
        render(<Cover src="/media/b/w1920.avif" arrived={false} />);
        expect(behind()).toBe('');
    });
});

describe('arriveInFrame', () => {
    const animate = vi.fn();
    /** A frame as each page has it, with a surround or none. */
    const page = (name: string, boxShadow: string) =>
        render(<div data-photo="cover" data-testid={name} style={{ boxShadow }} ref={(frame) => void (frame && Object.assign(frame, { animate }))}><Cover name={name} src="/media/a/w800.avif" arrived /></div>);
    const pace = (value: string) => document.documentElement.style.setProperty('--motion-slow', value);
    afterEach(() => {
        animate.mockClear();
        document.documentElement.removeAttribute('style');
    });

    it("brings the frame's surround in over the last third of the travel, whichever way the build writes its length", () => {
        page('cover-f', '0 0 0 12px red');
        for (const value of ['600ms', '.6s']) {
            pace(value);
            arriveInFrame('cover-f');
        }
        const bare = { backgroundColor: 'transparent', boxShadow: 'none', outlineColor: 'transparent' };
        expect(animate.mock.calls).toEqual([[[bare, { ...bare, offset: 2 / 3 }], 600], [[bare, { ...bare, offset: 2 / 3 }], 600]]);
    });

    it("clears the box where the theme has no surround too, so no flat patch marks the cover's place", () => {
        page('cover-h', 'none');
        pace('600ms');
        arriveInFrame('cover-h');
        expect(animate).toHaveBeenCalledOnce();
    });

    it('fades a cover to the strength its place has only once it is there', () => {
        page('cover-i', 'none');
        screen.getByTestId('cover-i').style.opacity = '0.9';
        pace('600ms');
        arriveInFrame('cover-i');
        expect(animate).toHaveBeenLastCalledWith([{ opacity: 1 }, { opacity: 1, offset: 600 / 900 }, {}], 900);
    });

    it('does nothing under reduced motion, whose durations are 0, or for a cover that has left the page', () => {
        const { unmount } = page('cover-g', '0 0 0 12px red');
        pace('0ms');
        arriveInFrame('cover-g');
        pace('600ms');
        unmount();
        arriveInFrame('cover-g');
        arriveInFrame(null);
        expect(animate).not.toHaveBeenCalled();
    });
});
