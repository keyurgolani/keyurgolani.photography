import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublishedViewerPhoto } from '@/lib/catalog/projections/viewer';
import PageAnnouncer from '@/components/site/PageAnnouncer';
import { recordPageAnnouncer } from '@/test/helpers/pageAnnounced';
import StoryViewer from '@/components/viewer/StoryViewer';
import ViewerShell from '@/components/viewer/ViewerShell';
import { RESTORE_WAIT_MS, SERIES_TITLE_ID } from '../returnPosition';
import SeriesReturn from '../SeriesReturn';

// #256: a photograph's own page (the Viewer loaded directly) closes with a link to the series, `?photo=<id>`. The series
// page reached from that Close puts focus where the modal's Close does: on the photograph's entry, and PageAnnouncer says
// the page (#266), or on the series heading when the entry isn't there, which says the page's name itself. A series page
// reached any other way moves nothing new. These run the real ViewerShell.

const navigation = vi.hoisted(() => ({ pathname: '/work/fixture/photo/x', replace: vi.fn(), back: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), forward: vi.fn() }));
vi.mock('next/navigation', () => ({
    usePathname: () => navigation.pathname,
    useRouter: () => navigation,
    useParams: () => ({ slug: 'fixture' }),
}));
vi.mock('next/link', () => ({
    useLinkStatus: () => ({ pending: false }),
    default: ({ href, replace, prefetch, children, ...rest }: { href: string; replace?: boolean; prefetch?: boolean | null; children: ReactNode }) => (
        <a href={href} data-replace={String(Boolean(replace))} data-prefetch={String(prefetch)} {...rest}>
            {children}
        </a>
    ),
}));

beforeAll(() => {
    // A click on a link would try to navigate jsdom.
    document.addEventListener('click', (event) => event.preventDefault());
});

beforeEach(() => {
    vi.clearAllMocks();
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
    Element.prototype.scrollIntoView = vi.fn();
    vi.spyOn(performance, 'getEntriesByType').mockImplementation((type: string) => (type === 'navigation' ? [{ type: 'navigate' } as unknown as PerformanceEntry] : []));
    window.history.replaceState({ __NA: true }, '', '/work/fixture/photo/x');
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
});

const id = (n: number) => `ph_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const photoHref = (n: number) => `/work/fixture/photo/${id(n)}`;
const closeHref = (n: number) => `/work/fixture?photo=${id(n)}`;
const PROPS = { path: '/work/fixture', slug: 'fixture', revisionId: 'rev_a', total: 3, firstPosition: 1 };

function model(n: number): PublishedViewerPhoto {
    return {
        catalogRevision: `rev_${'a'.repeat(64)}`,
        series: { id: 'ser_fixture', slug: 'fixture', title: 'Fixture series', accent: '#a0b0c0' },
        photo: { id: id(n), title: null, description: null, caption: null, alt: '', descriptionPending: false, namedByPlace: false, image: null, shareImage: null, accent: null, technical: {} },
        position: n,
        total: 3,
        previousPhotoId: n > 1 ? id(n - 1) : null,
        nextPhotoId: n < 3 ? id(n + 1) : null,
        ends: [id(1), id(3)],
    };
}

/** The Viewer as a page: the photograph's own page, loaded directly. */
function viewerPage(n: number) {
    const viewer = model(n);
    return (
        <ViewerShell mode="page">
            <StoryViewer
                key={viewer.photo.id}
                viewer={viewer}
                closeHref={closeHref(n)}
                previousHref={viewer.previousPhotoId === null ? null : photoHref(n - 1)}
                nextHref={viewer.nextPhotoId === null ? null : photoHref(n + 1)}
                pendingCopy={null}
            />
        </ViewerShell>
    );
}

/** The series page as the server renders it for `?photo=`: its entries, and the photograph the server found, or null. */
function seriesPage(entries: number[], focusPhotoId: string | null) {
    return (
        <main>
            <h1 id={SERIES_TITLE_ID}>Fixture series</h1>
            <ol>
                {entries.map((n) => (
                    <li key={n}>
                        <a id={`photo-${id(n)}`} href={photoHref(n)}>
                            Photograph {n}
                        </a>
                    </li>
                ))}
            </ol>
            <a id="all-work" href="/work">
                All bodies of work
            </a>
            <SeriesReturn {...PROPS} focusPhotoId={focusPhotoId} />
        </main>
    );
}

/** The root layout as far as this goes: the page, then PageAnnouncer after it. */
function App({ page }: { page: ReactNode }) {
    return (
        <>
            {page}
            <PageAnnouncer />
        </>
    );
}

const heading = () => document.getElementById(SERIES_TITLE_ID);
/** Lets a MutationObserver's records arrive. */
const settle = () => act(async () => await Promise.resolve());

/** A navigation: the URL Next writes, then the router's commit of the new tree. */
function navigate(view: ReturnType<typeof render>, url: string, page: ReactNode) {
    window.history.pushState({ __NA: true }, '', url);
    navigation.pathname = new URL(url, window.location.href).pathname;
    view.rerender(<App page={page} />);
}

/** The Viewer loaded directly on photograph 1, then a move to photograph 2. */
async function onViewerAfterMove() {
    navigation.pathname = '/work/fixture/photo/1';
    const view = render(<App page={viewerPage(1)} />);
    await settle();
    navigate(view, photoHref(2), viewerPage(2));
    await settle();
    return view;
}

const close = () => fireEvent.click(screen.getByRole('link', { name: 'Close' }));

describe('the series page reached from a photograph\'s own page\'s Close (#256)', () => {
    it('lands on the photograph\'s entry, as the modal\'s Close does, and the page is said once', async () => {
        const view = await onViewerAfterMove();
        const read = recordPageAnnouncer();
        close();
        navigate(view, closeHref(2), seriesPage([1, 2, 3], id(2)));
        const said = await read();
        expect(document.activeElement).toBe(document.getElementById(`photo-${id(2)}`));
        expect(said).toEqual(['Fixture series']);
    });

    it('lands on the heading when the photograph is no longer on the page: the name is said once, by the heading', async () => {
        const view = await onViewerAfterMove();
        const read = recordPageAnnouncer();
        close();
        // A publish dropped photograph 2 while its page was open: the server's series page doesn't hold it.
        navigate(view, closeHref(2), seriesPage([1, 3], null));
        const said = await read();
        expect(document.activeElement).toBe(heading());
        expect(said).toEqual([]);
    });

    it('lets the next page change be heard after that landing', async () => {
        const view = await onViewerAfterMove();
        close();
        navigate(view, closeHref(2), seriesPage([1, 3], null));
        await settle();
        const read = recordPageAnnouncer();
        navigate(view, '/work', <h1 key="work">Work</h1>);
        const said = await read();
        expect(said).toEqual(['Work']);
    });

    it('lands once: Back to that entry and Forward again moves nothing the second time', async () => {
        const view = await onViewerAfterMove();
        close();
        navigate(view, closeHref(2), seriesPage([1, 3], null));
        await settle();
        expect(document.activeElement).toBe(heading());
        const entry = window.history.state as object;
        navigate(view, '/work', <h1 key="work">Work</h1>);
        await settle();
        // Back to the series entry: the same history state, and the page mounts again.
        window.history.replaceState(entry, '', closeHref(2));
        navigation.pathname = '/work/fixture';
        view.rerender(<App page={seriesPage([1, 3], null)} />);
        await settle();
        expect(document.activeElement).toBe(document.body);
    });
});

describe('a series page reached any other way moves nothing new (#256)', () => {
    it('the same ?photo= for a photograph that isn\'t there, from a link that isn\'t the Viewer\'s Close', async () => {
        const view = await onViewerAfterMove();
        // Browser Back, or any link to that URL: no Close was pressed.
        navigate(view, closeHref(2), seriesPage([1, 3], null));
        await settle();
        expect(document.activeElement).toBe(document.body);
    });

    it('a plain series visit, with no ?photo=', async () => {
        navigation.pathname = '/work';
        const view = render(<App page={<h1 key="work">Work</h1>} />);
        await settle();
        navigate(view, '/work/fixture', seriesPage([1, 2, 3], null));
        await settle();
        expect(document.activeElement).toBe(document.body);
    });

    it('a Close whose landing never came, before a later visit to the same URL', async () => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'performance'] });
        const view = await onViewerAfterMove();
        close();
        // The Close's own navigation went elsewhere, and the series page came much later, from another link.
        navigate(view, '/about', <main>About</main>);
        await settle();
        act(() => {
            vi.advanceTimersByTime(RESTORE_WAIT_MS + 1);
        });
        navigate(view, closeHref(2), seriesPage([1, 3], null));
        await settle();
        expect(document.activeElement).toBe(document.body);
    });

    it('a Close for another photograph than the one ?photo= names', async () => {
        const view = await onViewerAfterMove();
        close();
        navigate(view, closeHref(3), seriesPage([1, 2], null));
        await settle();
        expect(document.activeElement).toBe(document.body);
    });

    it('a Close to another series', async () => {
        const view = await onViewerAfterMove();
        close();
        navigation.pathname = '/work/other';
        window.history.pushState({ __NA: true }, '', `/work/other?photo=${id(2)}`);
        view.rerender(<App page={<main><h1 id={SERIES_TITLE_ID}>Other</h1><SeriesReturn {...PROPS} path="/work/other" slug="other" focusPhotoId={null} /></main>} />);
        await settle();
        expect(document.activeElement).toBe(document.body);
    });
});
