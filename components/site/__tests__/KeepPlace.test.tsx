import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import KeepPlace, { PLACE_KEY } from '../KeepPlace';

const Page = () => (
    <>
        <a href="/">Home</a>
        <a href="/work/a">A</a>
        <a href="/work/b">B</a>
        <a href="/work/a/photo/ph_1">Photograph</a>
        <a href="#work-title">Back to top</a>
        <KeepPlace />
    </>
);
/** jsdom can't follow a link, so nothing follows one here. */
const click = (name: string, init?: MouseEventInit) => {
    const link = screen.getByRole('link', { name });
    link.addEventListener('click', (event) => event.preventDefault(), { once: true });
    fireEvent.click(link, init);
};
const place = () => (window.history.state as Record<string, unknown>)[PLACE_KEY];

describe('KeepPlace', () => {
    beforeEach(() => window.history.replaceState({ next: 'router keys' }, ''));

    it("notes the link that opens the next page in this one's entry, beside Next's own keys", () => {
        render(<Page />);
        click('B');
        expect(window.history.state).toEqual({ next: 'router keys', [PLACE_KEY]: { at: 2, href: '/work/b' } });
    });

    it('on the way back focuses that link without scrolling, once', () => {
        const page = render(<Page />);
        click('B');
        page.unmount();
        const focus = vi.spyOn(HTMLElement.prototype, 'focus');
        const back = render(<Page />);
        expect(screen.getByRole('link', { name: 'B' })).toHaveFocus();
        expect(focus).toHaveBeenCalledWith({ preventScroll: true });
        focus.mockRestore();
        expect(window.history.state).toEqual({ next: 'router keys' });
        back.unmount();
        render(<Page />);
        expect(document.body).toHaveFocus();
    });

    it.each([
        ['a key', 0, true],
        ['a pointer', 1, false],
    ])("focuses the series' entry an All work link names, after a press by %s", (_, detail, focusVisible) => {
        const page = render(<Page />);
        click('B', { detail });
        page.unmount();
        window.history.replaceState({}, '', '/work#series-harbor');
        const focus = vi.spyOn(HTMLElement.prototype, 'focus');
        const Work = () => (
            <>
                <a href="/">KG</a>
                <ul>
                    <li id="series-harbor">
                        <a href="/work/harbor">Harbor</a>
                    </li>
                </ul>
                <KeepPlace />
            </>
        );
        const work = render(<Work />);
        expect(screen.getByRole('link', { name: 'Harbor' })).toHaveFocus();
        expect(focus).toHaveBeenCalledWith({ preventScroll: true, focusVisible });
        focus.mockRestore();
        // A load of the same address isn't an arrival by that link.
        work.unmount();
        render(<Work />);
        expect(document.body).toHaveFocus();
        window.history.replaceState({}, '', '/');
    });

    it('notes nothing for a photograph, a jump on the page, or a link opened in a new tab', () => {
        render(<Page />);
        click('Photograph');
        click('Back to top');
        click('B', { ctrlKey: true });
        expect(place()).toBeUndefined();
    });

    it('moves nothing when something has focus already, or the link is another one now', () => {
        window.history.replaceState({ [PLACE_KEY]: { at: 2, href: '/work/gone' } }, '');
        const gone = render(<Page />);
        expect(document.body).toHaveFocus();
        gone.unmount();
        const field = document.body.appendChild(document.createElement('input'));
        field.focus();
        window.history.replaceState({ [PLACE_KEY]: { at: 2, href: '/work/b' } }, '');
        render(<Page />);
        expect(field).toHaveFocus();
        field.remove();
    });
});
