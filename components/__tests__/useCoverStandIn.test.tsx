import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCoverStandIn } from '../useCoverStandIn';

/** A cover as either page has it. `src` names its file, `data-in` says whether it has arrived. */
function Cover({ name, src, arrived }: { name?: string; src: string; arrived: boolean }) {
    const image = useCoverStandIn(name);
    return <img ref={image} alt="cover" data-src={src} data-in={arrived || undefined} style={{ objectFit: 'cover' }} />;
}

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
