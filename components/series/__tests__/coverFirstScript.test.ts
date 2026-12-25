import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COVER_FIRST_SCRIPT } from '../coverFirstScript';

const pictures = () => [...document.querySelectorAll<HTMLElement>('li picture')];
const hidden = () => pictures().map((picture) => picture.hidden);
const cover = () => document.querySelector('#series-cover img') as HTMLImageElement;

/** A series page's parts, the first photograph on the first screen and the others under it, and the script run as the page runs it. */
function open({ complete = false }: { complete?: boolean } = {}) {
    document.body.innerHTML = `<a id="series-cover"><picture><img></picture></a>
        <section aria-labelledby="series-sequence"><ol>${'<li><span data-photo="contain"><picture><img loading="lazy"></picture></span></li>'.repeat(3)}</ol></section>`;
    Object.defineProperty(cover(), 'complete', { value: complete });
    pictures().forEach((picture, n) => (picture.parentElement!.getBoundingClientRect = () => new DOMRect(0, n * window.innerHeight, 300, 200)));
    // The third frame is a screen under the second, whose top is right at the fold.
    new Function(COVER_FIRST_SCRIPT)();
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
});

describe('the cover first', () => {
    it('holds the photographs under the first screen, and no other', () => {
        open();
        expect(hidden()).toEqual([false, false, true]);
        expect(cover().closest('picture')!.hidden).toBe(false);
    });

    it.each([
        ['the cover is in', () => cover().dispatchEvent(new Event('load'))],
        ['the cover failed', () => cover().dispatchEvent(new Event('error'))],
        ['the visitor scrolls', () => window.dispatchEvent(new Event('scroll'))],
        ['4 seconds pass', () => vi.advanceTimersByTime(4000)],
    ])('shows them once %s', (_, happens) => {
        open();
        happens();
        expect(hidden()).toEqual([false, false, false]);
    });

    it('holds none with the cover already there, or with no cover', () => {
        open({ complete: true });
        expect(hidden()).toEqual([false, false, false]);
        document.body.innerHTML = '<section aria-labelledby="series-sequence"><ol><li><span><picture></picture></span></li></ol></section>';
        expect(() => new Function(COVER_FIRST_SCRIPT)()).not.toThrow();
        expect(hidden()).toEqual([false]);
    });
});
