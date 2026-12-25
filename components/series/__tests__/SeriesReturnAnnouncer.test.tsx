import { act, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PageAnnouncer from '@/components/site/PageAnnouncer';
import { landing } from '@/components/site/pageLanding';
import { recordPageAnnouncer } from '@/test/helpers/pageAnnounced';
import { RESTORE_WAIT_MS, RETURN_KEY, SERIES_TITLE_ID } from '../returnPosition';
import { SERIES_PAGES_KEY, SERIES_RESTORED_EVENT } from '../seriesContinuation';
import SeriesReturn from '../SeriesReturn';

// #255, SeriesReturn's two falls to the series heading after a page change: the return that lands on the server's
// answer for ?photo= without its photograph (landReturn), and the return to a page that is already that answer (the
// missing photograph's return). The heading says the page's name, so PageAnnouncer waits for the landing and mustn't
// say it too (#266). A return that lands on its photograph is said, once.

const navigation = vi.hoisted(() => ({ pathname: '/work/harbor', replace: (() => undefined) as (href: string, options?: unknown) => void }));
vi.mock('next/navigation', () => ({ usePathname: () => navigation.pathname, useRouter: () => ({ replace: (href: string, options?: unknown) => navigation.replace(href, options) }) }));

const A = 'ph_00000000-0000-4000-8000-000000000001';
/** A photograph that left the revision: no entry for it on any page. */
const LEFT = 'ph_00000000-0000-4000-8000-000000000009';
const NEXT_KEYS = { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: { tree: ['', {}], renderedSearch: '' } };
const PROPS = { path: '/work/harbor', slug: 'harbor', revisionId: 'rev_a', total: 3, firstPosition: 1, focusPhotoId: null as string | null };

const PAGE = `
    <main>
        <h1 id="${SERIES_TITLE_ID}">Harbor</h1>
        <section aria-labelledby="series-sequence">
            <h2 id="series-sequence">Photographs</h2>
            <ol><li><a id="photo-${A}" href="/work/harbor/photo/${A}">1</a></li></ol>
        </section>
    </main>`;

beforeEach(() => {
    vi.useFakeTimers();
    landing.path = null;
    navigation.pathname = '/work/harbor';
    navigation.replace = () => undefined;
    document.body.innerHTML = PAGE;
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
    Element.prototype.scrollIntoView = vi.fn();
    vi.spyOn(performance, 'getEntriesByType').mockImplementation((type: string) => (type === 'navigation' ? [{ type: 'navigate' } as unknown as PerformanceEntry] : []));
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
});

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
/** Past the next look PageAnnouncer takes at a page that isn't settled. */
const look = () => act(() => vi.advanceTimersByTime(100));
const stored = (record: object, extra: object = {}) => ({ ...NEXT_KEYS, ...extra, [RETURN_KEY]: record });
const RECORD = { photoId: LEFT, opener: 'entry', scrollY: 640 };
const EXTENT = { [SERIES_PAGES_KEY]: { revisionId: 'rev_a', slug: 'harbor', first: 1, loaded: 3 } };
const restored = () => act(() => void document.querySelector('section')?.dispatchEvent(new Event(SERIES_RESTORED_EVENT, { bubbles: true })));

/** From the Viewer's page (after a reload on it), Back to the series: the history entry's URL and state, then its page. */
function back(search: string, state: object) {
    navigation.pathname = `/work/harbor/photo/${LEFT}`;
    const view = render(<App page={<p>Viewer</p>} />);
    const read = recordPageAnnouncer();
    window.history.replaceState(state, '', `/work/harbor${search}`);
    navigation.pathname = '/work/harbor';
    view.rerender(<App page={<SeriesReturn {...PROPS} />} />);
    return { view, read };
}

describe('the missing photograph\'s return: Back to a page that is the server\'s answer for its ?photo=', () => {
    it('lands on the heading in the Back\'s own commit, which alone says the name', async () => {
        const { read } = back(`?photo=${LEFT}`, stored(RECORD));
        look();
        expect(document.activeElement).toBe(heading());
        expect(await read()).toEqual([]);
    });

    it('lands on the heading after #6\'s restored pages end without it: nothing is said while it waits, nor then', async () => {
        const { read } = back(`?photo=${LEFT}`, stored(RECORD, EXTENT));
        look();
        expect(document.activeElement).toBe(document.body);
        restored();
        look();
        expect(document.activeElement).toBe(heading());
        expect(await read()).toEqual([]);
    });
});

describe('landReturn: a return that asked the server for its photograph\'s page', () => {
    /** Back to the series, which can't bring the photograph back, so it asks the server with ?photo=. */
    function backAndAsk(extra: object = {}) {
        const replace = vi.fn();
        navigation.replace = replace;
        const { view, read } = back('', stored(RECORD, extra));
        if (SERIES_PAGES_KEY in extra) restored();
        look();
        expect(replace).toHaveBeenCalledWith(`/work/harbor?photo=${LEFT}`, { scroll: false });
        expect(document.activeElement).toBe(document.body);
        return { view, read };
    }

    /** Next answers in place: the URL first (its insertion effect), then the answer's tree, in one commit. */
    function answer(view: ReturnType<typeof render>) {
        window.history.replaceState({ ...NEXT_KEYS }, '', `/work/harbor?photo=${LEFT}`);
        view.rerender(<App page={<SeriesReturn {...PROPS} />} />);
        look();
    }

    for (const [from, extra] of [['at once', {}], ['once the saved pages end without it', EXTENT]] as const) {
        it(`asked ${from}, lands on the heading when the answer doesn't hold it, which alone says the name`, async () => {
            const { view, read } = backAndAsk(extra);
            expect(await read()).toEqual([]);
            answer(view);
            expect(document.activeElement).toBe(heading());
            expect(await read()).toEqual([]);
        });
    }

    it('lands on the heading when the answer never comes, RESTORE_WAIT_MS later, which alone says the name', async () => {
        const { read } = backAndAsk();
        act(() => vi.advanceTimersByTime(RESTORE_WAIT_MS));
        look();
        expect(document.activeElement).toBe(heading());
        expect(await read()).toEqual([]);
    });

    it('lands on the photograph\'s entry when the answer holds it, and the page is said once', async () => {
        const { view, read } = backAndAsk();
        const late = document.createElement('a');
        late.id = `photo-${LEFT}`;
        late.href = `/work/harbor/photo/${LEFT}`;
        document.querySelector('ol')?.append(late);
        answer(view);
        expect(document.activeElement).toBe(late);
        expect(await read()).toEqual(['Harbor']);
    });
});
