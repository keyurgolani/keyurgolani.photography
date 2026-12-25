import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import KeepPlace, { PLACE_KEY } from '../KeepPlace';

const Page = () => (
    <>
        <a href="/">Home</a>
        <a href="/work/a">A</a>
        <a href="/work/b">B</a>
        <a href="/work/a/photo/ph_1">Photograph</a>
        <a href="#work-title">Top</a>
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
        expect(window.history.state).toEqual({ next: 'router keys', [PLACE_KEY]: { at: 0, href: '/work/b' } });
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
        click('Top');
        click('B', { ctrlKey: true });
        expect(place()).toBeUndefined();
    });

    it('moves nothing when something has focus already, or the link is another one now', () => {
        window.history.replaceState({ [PLACE_KEY]: { at: 0, href: '/work/gone' } }, '');
        const gone = render(<Page />);
        expect(document.body).toHaveFocus();
        gone.unmount();
        const field = document.body.appendChild(document.createElement('input'));
        field.focus();
        window.history.replaceState({ [PLACE_KEY]: { at: 0, href: '/work/b' } }, '');
        render(<Page />);
        expect(field).toHaveFocus();
        field.remove();
    });

    describe('left by Back itself', () => {
        let entry: string;
        const go = (key: string) => {
            entry = key;
            window.dispatchEvent(new PopStateEvent('popstate'));
        };
        beforeEach(() => {
            entry = 'series';
            Object.assign(window, { navigation: { get currentEntry() { return { key: entry }; } } });
        });
        afterEach(() => void Reflect.deleteProperty(window, 'navigation'));

        it('returns the focus on Forward, to the link that had it, once', () => {
            const page = render(<Page />);
            screen.getByRole('link', { name: 'Photograph' }).focus();
            go('work');
            page.unmount();
            render(<Page />).unmount();
            entry = 'series';
            const forward = render(<Page />);
            expect(screen.getByRole('link', { name: 'Photograph' })).toHaveFocus();
            forward.unmount();
            render(<Page />);
            expect(document.body).toHaveFocus();
        });

        it('waits for a link that comes in a moment after the page', async () => {
            const Long = ({ more }: { more: boolean }) => (
                <>
                    {more && <a href="/work/a/photo/ph_40">Photograph 40</a>}
                    <KeepPlace />
                </>
            );
            const page = render(<Long more />);
            screen.getByRole('link').focus();
            go('work');
            page.unmount();
            entry = 'series';
            const forward = render(<Long more={false} />);
            expect(document.body).toHaveFocus();
            forward.rerender(<Long more />);
            await waitFor(() => expect(screen.getByRole('link')).toHaveFocus());
        });

        it('notes nothing with no link focused, nor what the open Viewer over the page holds', () => {
            const Over = () => (
                <>
                    <Page />
                    <dialog open>
                        <a href="/work/next">Next series</a>
                    </dialog>
                </>
            );
            for (const name of [null, 'Next series']) {
                entry = 'series';
                const page = render(<Over />);
                if (name !== null) screen.getByRole('link', { name }).focus();
                go('work');
                page.unmount();
                entry = 'series';
                const forward = render(<Over />);
                expect(document.body).toHaveFocus();
                forward.unmount();
            }
        });
    });

    describe('on Home', () => {
        /** The menu's Work link and the story's go to the same page, and the photograph's comes in with the photograph. */
        const Home = ({ photograph = '/work/a/photo/ph_1' }: { photograph?: string | null }) => (
            <>
                <a href="/work">Work</a>
                {photograph !== null && <a href={photograph}>7 / 12</a>}
                <a href="/work">All bodies of work</a>
                <KeepPlace home />
            </>
        );

        it("returns to the photograph's link once it's there, a moment after the page", async () => {
            const page = render(<Home />);
            click('7 / 12');
            page.unmount();
            const back = render(<Home photograph={null} />);
            expect(document.body).toHaveFocus();
            back.rerender(<Home photograph="/work/a/photo/ph_0" />);
            await Promise.resolve();
            expect(document.body).toHaveFocus();
            back.rerender(<Home />);
            await waitFor(() => expect(screen.getByRole('link', { name: '7 / 12' })).toHaveFocus());
        });

        it('returns to the link that was pressed, not another to the same page', () => {
            const page = render(<Home />);
            click('All bodies of work');
            page.unmount();
            render(<Home photograph={null} />);
            expect(screen.getByRole('link', { name: 'All bodies of work' })).toHaveFocus();
        });

        it('waits no longer than the visitor does nothing', async () => {
            const page = render(<Home />);
            click('7 / 12');
            page.unmount();
            const back = render(<Home photograph={null} />);
            fireEvent.pointerDown(document.body);
            back.rerender(<Home />);
            await new Promise((resolve) => setTimeout(resolve, 20));
            expect(document.body).toHaveFocus();
        });

        it("notes Firefox's press by key, which counts as one click", () => {
            render(<Home />);
            const link = screen.getByRole('link', { name: '7 / 12' });
            link.addEventListener('click', (event) => event.preventDefault(), { once: true });
            fireEvent(link, new PointerEvent('click', { detail: 1, pointerType: '', bubbles: true, cancelable: true }));
            expect(place()).toEqual({ at: 0, href: '/work/a/photo/ph_1' });
        });

        it('notes no press by a pointer, whose focus would hold the slideshow', () => {
            render(<Home />);
            click('7 / 12', { detail: 1 });
            expect(place()).toBeUndefined();
        });
    });
});
