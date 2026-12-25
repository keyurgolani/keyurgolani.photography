import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import PageAnnouncer from '@/components/site/PageAnnouncer';
import { recordPageAnnouncer } from '@/test/helpers/pageAnnounced';
import ViewerHost from '../ViewerHost';

// #255: Back to the series from the modal, when the photograph that opened it is gone (a publish dropped it, #178),
// focuses the series heading, which says the page's name, so PageAnnouncer mustn't say it too. A Close that focuses the
// photograph's entry is a page change like any other, and the Viewer's opening and moves are its own (#247).

const navigation = vi.hoisted(() => ({ pathname: '/work/fixture', children: [] as string[], modal: ['(__SLOT__)', '__DEFAULT__'] as string[] }));
vi.mock('next/navigation', () => ({
    usePathname: () => navigation.pathname,
    useSelectedLayoutSegments: (key = 'children') => (key === 'modal' ? navigation.modal : navigation.children),
}));
vi.mock('../viewerShellLoader', () => {
    const Shell = ({ mode, children }: { mode: string; children: ReactNode }) => (
        <dialog open data-viewer-mode={mode} data-surface="viewer">
            {children}
        </dialog>
    );
    const settled = { status: 'fulfilled', value: Shell, then: (resolve: (value: typeof Shell) => void) => (resolve(Shell), settled) };
    return { loadViewerShell: () => settled, preloadViewerShell: () => undefined, viewerShellLoaded: () => true, cancelViewerShellLoad: () => undefined };
});

beforeAll(() => {
    // A click on a link would try to navigate jsdom.
    document.addEventListener('click', (event) => event.preventDefault());
});

beforeEach(() => {
    Object.assign(navigation, { pathname: '/work/fixture', children: [], modal: ['(__SLOT__)', '__DEFAULT__'] });
});

afterEach(() => {
    document.body.innerHTML = '';
});

// Keyed, as the sequence's entries are, so the entry for a goes with its photograph rather than becoming b's.
const SERIES = (
    <article>
        <h1 id="series-title">Fixture series</h1>
        <a key="a" id="photo-a" href="/work/fixture/photo/a">
            Entry a
        </a>
        <a key="b" id="photo-b" href="/work/fixture/photo/b">
            Entry b
        </a>
    </article>
);
/** The series rendered again under the modal without the photograph that opened it (a publish dropped it). */
const WITHOUT_A = (
    <article>
        <h1 id="series-title">Fixture series</h1>
        <a key="b" id="photo-b" href="/work/fixture/photo/b">
            Entry b
        </a>
    </article>
);

/** The root layout as far as this goes: the series' ViewerHost, then PageAnnouncer after it. */
function App({ page, modal }: { page: ReactNode; modal: ReactNode }) {
    return (
        <>
            <ViewerHost modal={modal}>{page}</ViewerHost>
            <PageAnnouncer />
        </>
    );
}

const settle = () => act(async () => await Promise.resolve());

/** The series page, then entry a opened in the modal. */
async function openA() {
    const view = render(<App page={SERIES} modal={null} />);
    const read = recordPageAnnouncer();
    fireEvent.click(screen.getByText('Entry a'));
    Object.assign(navigation, { pathname: '/work/fixture/photo/a', modal: ['(__SLOT__)', '(.)photo', 'a'] });
    view.rerender(<App page={SERIES} modal={<p>Photo a</p>} />);
    await settle();
    return { view, read };
}

/** The modal closes (Close, Escape, Back, or Back to the series). */
function close(view: ReturnType<typeof render>, page: ReactNode) {
    Object.assign(navigation, { pathname: '/work/fixture', modal: ['(__SLOT__)', '__DEFAULT__'] });
    view.rerender(<App page={page} modal={null} />);
}

describe('ViewerHost and PageAnnouncer (#255, #266)', () => {
    it('Back to the series onto the heading, when the photograph is gone: the heading alone says the name, and the next page is said', async () => {
        const { view, read } = await openA();
        // A publish dropped photograph a: the revision check's refresh shows ViewerUnavailable over the series without it.
        view.rerender(<App page={WITHOUT_A} modal={<p>This photograph is no longer here</p>} />);
        close(view, WITHOUT_A);
        expect(await read()).toEqual([]);
        expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'Fixture series' }));
        Object.assign(navigation, { pathname: '/about' });
        view.rerender(<App page={<h1 key="about">About</h1>} modal={null} />);
        expect(await read()).toEqual(['About']);
    });

    it('the open and a move are the Viewer\'s, and a Close that focuses the photograph\'s entry says the series once', async () => {
        const { view, read } = await openA();
        Object.assign(navigation, { pathname: '/work/fixture/photo/b', modal: ['(__SLOT__)', '(.)photo', 'b'] });
        view.rerender(<App page={SERIES} modal={<p>Photo b</p>} />);
        expect(await read()).toEqual([]);
        close(view, SERIES);
        expect(document.activeElement).toBe(screen.getByText('Entry b'));
        expect(await read()).toEqual(['Fixture series']);
    });
});
