import { useLayoutEffect, useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderActionState, SeriesDetail, SeriesOrderView, WorkOrderView } from '@/lib/curation/series-view';

// The sections of one page together, against a stand-in for the server that keeps one record, checks the version each
// form carries and refreshes the page as it answers, so what the owner's own presses do to each other shows here.
// Each answer waits until the test lets it go.

type Answer = Exclude<OrderActionState, { status: 'idle' }>;
type Fields = Record<string, string>;

const server = vi.hoisted(() => ({
    forms: [] as Record<string, string>[],
    waiting: [] as (() => void)[],
    /** What happens to the next presses, first come first: refused with these words, or lost before or after it's written. */
    next: [] as ({ refuse: string } | 'lost' | 'written, then lost')[],
    handle: null as unknown as (fields: Record<string, string>) => unknown,
}));

// Refresh reads the page again in place, through the router, which isn't mounted here.
const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), useRouter: () => router }));

vi.mock('../actions', () => {
    const action = async (_previous: unknown, form: FormData) => {
        const fields: Record<string, string> = Object.fromEntries([...form.entries()].map(([name, value]) => [name, String(value)]));
        server.forms.push(fields);
        await new Promise<void>((resolve) => server.waiting.push(resolve));
        return server.handle(fields);
    };
    return { createSeries: action, saveSeries: action, orderSeries: action, savePhotoWords: action, orderWork: action };
});
vi.mock('@/lib/curation/inbox-watch', () => ({ fetchInboxSummary: async () => ({ kind: 'failed' }) }));

const { default: SequenceEditor } = await import('../SequenceEditor');
const { default: CoverForm } = await import('../CoverForm');
const { default: ChapterEditor } = await import('../ChapterEditor');
const { default: SeriesEditForm } = await import('../SeriesEditForm');
const { default: NewSeriesForm } = await import('../NewSeriesForm');
const { FeaturedForm, WorkOrderEditor } = await import('../WorkOrder');
const { Turns } = await import('../Turns');
const { Line, makeLine, useTurn } = await import('../useTurn');

const P = (n: number) => `ph_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SERIES = 'ser_harbor';
const STALE = 'This series changed since the page loaded, so nothing was written.';

const START: SeriesOrderView = {
    version: 7,
    published: true,
    photos: [1, 2, 3, 4, 5].map((n) => ({ id: P(n), name: `Photo ${n}`, thumbnailUrl: null })),
    cover: { photoId: P(1), focalPoint: { x: 0.4, y: 0.255 }, wide: false },
    openingPhotoId: P(2),
    chapters: [{ id: 'ch_dawn', title: 'Dawn', startPhotoId: P(1) }, { id: 'ch_dusk', title: 'Dusk', startPhotoId: P(4) }],
    addable: [{ id: P(9), name: 'Night ferry', thumbnailUrl: null, heldBy: null }],
};
const WORK: WorkOrderView = (() => {
    const all = ['Harbor', 'Coast', 'Salt roads', 'Ferries'].map((title) => ({ id: `ser_${title.toLowerCase().replace(' ', '-')}`, title, visibility: 'published' as const }));
    return { version: 3, order: all, offWork: [], all, featured: ['ser_harbor'] };
})();

let serial = 0;
let shownOrder: SeriesOrderView;
let shownWork: WorkOrderView;
/** The page as a refresh brings it. */
let refreshed: (order: SeriesOrderView) => void;

beforeEach(() => {
    window.sessionStorage.clear();
    server.forms = [];
    server.waiting = [];
    server.next = [];
    router.refresh.mockClear();
});

// React holds every transition back while one is out, so none is left out for the next test.
afterEach(async () => {
    while (server.waiting.length > 0) await answerNext();
});

const at = <T,>(list: readonly T[], one: T, index: number) => [...list.slice(0, index), one, ...list.slice(index)];

/** One series operation, as lib/curation/series-order.ts does it, near enough for the page. */
function applied(order: SeriesOrderView, fields: Fields): SeriesOrderView {
    const version = order.version + 1;
    const photo = order.photos.find((entry) => entry.id === fields.photoId);
    const rest = order.photos.filter((entry) => entry.id !== fields.photoId);
    const handed = order.chapters.map((chapter) => (chapter.startPhotoId === fields.photoId ? { ...chapter, startPhotoId: order.photos[order.photos.findIndex((entry) => entry.id === fields.photoId) + 1]?.id } : chapter));
    switch (fields.op) {
        case 'move':
            return { ...order, version, photos: at(rest, photo!, Number(fields.position) - 1), chapters: fields.wasChapter ? handed.map((chapter) => (chapter.id === fields.wasChapter ? { ...chapter, startPhotoId: fields.photoId } : chapter)) : handed };
        case 'remove':
            return { ...order, version, photos: rest, chapters: handed, cover: order.cover?.photoId === fields.photoId ? null : order.cover };
        case 'insert':
            return { ...order, version, photos: at(rest, { id: fields.photoId, name: `Photo ${Number(fields.photoId.slice(-3))}`, thumbnailUrl: null }, Number(fields.position) - 1) };
        case 'cover':
            return { ...order, version, cover: { photoId: fields.photoId, focalPoint: null, wide: false } };
        case 'chapter-remove':
            return { ...order, version, chapters: order.chapters.filter((chapter) => chapter.id !== fields.chapterId) };
        case 'chapter-add':
            return { ...order, version, chapters: [...order.chapters, { id: fields.wasChapter ?? 'ch_new', title: fields.title, startPhotoId: fields.startPhotoId }] };
        case 'chapter-move':
            return { ...order, version, chapters: order.chapters.map((chapter) => (chapter.id === fields.chapterId ? { ...chapter, startPhotoId: fields.startPhotoId } : chapter)) };
        case 'opening':
            return { ...order, version, openingPhotoId: fields.photoId === 'none' ? null : fields.photoId };
        default:
            return { ...order, version };
    }
}

function serve<T extends { version: number }>(apply: (now: T, fields: Fields) => T, read: () => T, show: (next: T) => void) {
    server.handle = (fields: Fields): Answer => {
        serial += 1;
        const answer = (status: Answer['status'], message: string): Answer => ({ status, action: fields.op as Answer['action'], message, serial });
        const next = server.next.shift();
        if (next === 'lost') throw new TypeError('Failed to fetch');
        if (next !== undefined && next !== 'written, then lost') return answer('refused', next.refuse);
        if (fields.version !== String(read().version)) return answer('stale', STALE);
        const after = apply(read(), fields);
        if (next === 'written, then lost') throw new TypeError('Failed to fetch');
        show(after);
        return answer('done', `Did ${fields.op ?? 'save'}.`);
    };
}

function SeriesPage() {
    const [order, setOrder] = useState(START);
    shownOrder = order;
    refreshed = setOrder;
    serve(applied, () => shownOrder, setOrder);
    const detail: SeriesDetail = { id: SERIES, version: order.version, title: 'Harbor', slug: 'harbor', statement: 'The harbor.', shortStatement: 'The harbor.', visibility: 'published', photoCount: order.photos.length, carriedOver: false, inWorkOrder: true, hasCover: true };
    const props = { seriesId: SERIES, order, activeRevisionId: null };
    return (
        <Turns>
            <SeriesEditForm detail={detail} activeRevisionId={null} />
            <SequenceEditor {...props} />
            <CoverForm {...props} />
            <ChapterEditor {...props} />
        </Turns>
    );
}

/** A Work order change, as series-order.ts's workChange() makes it. */
function worked(work: WorkOrderView, fields: Fields): WorkOrderView {
    const version = work.version + 1;
    if (fields.op !== 'work-order') return { ...work, version };
    const index = work.order.findIndex((entry) => entry.id === fields.seriesId);
    const one = work.all.find((entry) => entry.id === fields.seriesId)!;
    const rest = work.order.filter((entry) => entry.id !== fields.seriesId);
    if (fields.move === 'off') return { ...work, version, order: rest, offWork: [one] };
    const to = fields.position ? Number(fields.position) - 1 : fields.move === 'up' ? index - 1 : fields.move === 'down' ? index + 1 : rest.length;
    return { ...work, version, order: at(rest, one, to), offWork: [] };
}

function WorkPage() {
    const [work, setWork] = useState(WORK);
    shownWork = work;
    serve(worked, () => shownWork, setWork);
    return (
        <Turns>
            <NewSeriesForm activeRevisionId={null} />
            <WorkOrderEditor work={work} activeRevisionId={null} />
            <FeaturedForm work={work} activeRevisionId={null} />
        </Turns>
    );
}

async function press(name: string | RegExp) {
    await act(async () => {
        fireEvent.click(screen.getByRole('button', { name }));
    });
}
/** Lets the oldest answer go, and whatever was waiting for it be sent. */
async function answerNext() {
    await act(async () => {
        server.waiting.shift()?.();
        await new Promise((resolve) => setTimeout(resolve, 0));
    });
}
const section = (name: string) => within(screen.getByRole('region', { name }));
const sent = () => server.forms.map(({ op, version }) => `${op ?? 'save'}@${version}`);

it('still sends a press made just as the answer before it comes in, before that render\'s effects have run (m-432)', async () => {
    const line = makeLine();
    const go = vi.fn(() => true);
    const idle = { status: 'idle' };
    function Section({ shown }: { shown: string }) {
        const { take } = useTurn(shown, idle, false);
        // Between the page that came in and its effects, where the browser can put a press.
        useLayoutEffect(() => {
            if (shown === '2') take(go);
            // eslint-disable-next-line react-hooks/exhaustive-deps
        }, [shown]);
        return null;
    }
    const page = (shown: string) => (
        <Line.Provider value={line}>
            <Section shown={shown} />
        </Line.Provider>
    );
    const { rerender } = render(page('1'));
    act(() => line.set({ out: 'another section' }));
    rerender(page('2'));
    expect(go).not.toHaveBeenCalled();
    act(() => line.set({ out: null, from: '1' }));
    expect(go).toHaveBeenCalledTimes(1);
    expect(line.read().waiting).toEqual([]);
});

describe('two presses in a row, in two sections of a page (m-432)', () => {
    it('sends the second once the first is answered, with the version after it, so neither is refused', async () => {
        render(<SeriesPage />);
        fireEvent.change(screen.getByLabelText('Cover photograph'), { target: { value: P(3) } });
        await press('Move down: 1. Photo 1');
        await press('Set cover');
        expect(sent()).toEqual(['move@7']);
        // It waits as its own section's do: unavailable, and another press adds nothing.
        expect(screen.getByRole('button', { name: 'Setting…' })).toHaveAttribute('aria-disabled', 'true');
        await press('Setting…');
        await answerNext();
        expect(sent()).toEqual(['move@7', 'cover@8']);
        expect(server.forms[1]).toMatchObject({ photoId: P(3) });
        await answerNext();
        expect(sent()).toHaveLength(2);
        expect(shownOrder.cover?.photoId).toBe(P(3));
        expect(shownOrder.photos.map((photo) => photo.id)).toEqual([P(2), P(1), P(3), P(4), P(5)]);
        expect(screen.queryByText(STALE)).toBeNull();
        expect(screen.getByRole('button', { name: 'Set cover' })).not.toHaveAttribute('aria-disabled');
    });

    it("leaves focus in the section the owner has gone on to when the first is done, but not when it's refused", async () => {
        render(<SeriesPage />);
        await press('Move down: 1. Photo 1');
        const title = screen.getByLabelText('Chapter title');
        title.focus();
        await answerNext();
        expect(title).toHaveFocus();
        server.next = [{ refuse: 'Not that one.' }];
        await press('Move down: 1. Photo 2');
        title.focus();
        await answerNext();
        expect(section('Sequence').getByText('Not that one.').closest('[role="status"]')).toHaveFocus();
    });

    it('takes them in the order they were pressed, a save of the words among them', async () => {
        render(<SeriesPage />);
        await press('Set cover');
        fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Harbor at first light' } });
        await press('Save');
        await press('Remove chapter: Dusk (at 4)');
        await answerNext();
        await answerNext();
        await answerNext();
        expect(sent()).toEqual(['cover@7', 'save@8', 'chapter-remove@9']);
        expect(server.forms[1].title).toBe('Harbor at first light');
    });

    it('sends the second as it was when the first was refused: nothing was written, so its version stands', async () => {
        render(<SeriesPage />);
        server.next = [{ refuse: 'Only one photograph there.' }];
        await press('Remove: 1. Photo 1');
        await press('Set opening photograph');
        await answerNext();
        expect(sent()).toEqual(['remove@7', 'opening@7']);
        await answerNext();
        expect(section('Sequence').getByText('Only one photograph there.')).toBeInTheDocument();
    });

    it('lets the second go when the first gets no answer, and says it was not sent', async () => {
        render(<SeriesPage />);
        server.next = ['written, then lost'];
        await press('Move down: 1. Photo 1');
        await press('Set cover');
        await answerNext();
        expect(sent()).toEqual(['move@7']);
        expect(section('Cover and opening photograph').getByText(/so this one wasn't sent/)).toBeInTheDocument();
        // Free again, and the note goes with the next press.
        await press('Set cover');
        expect(sent()).toEqual(['move@7', 'cover@7']);
        expect(screen.queryByText(/so this one wasn't sent/)).toBeNull();
    });

    it('does the same for Work order and Featured', async () => {
        render(<WorkPage />);
        await press('Move down: 1. Harbor');
        await press('Save featured');
        await answerNext();
        await answerNext();
        expect(sent()).toEqual(['work-order@3', 'featured@4']);
        expect(screen.queryByText(STALE)).toBeNull();
    });
});

describe('answers in two sections (m-384)', () => {
    it('shows a message only where the button was pressed, New series among them (m-419)', async () => {
        render(<WorkPage />);
        const failed = { refuse: "The curator couldn't finish that." };
        server.next = [failed, failed, failed];
        fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Night ferries' } });
        const shows = (name: string) => section(name).queryAllByText(failed.refuse).length;
        await press('Make series');
        await answerNext();
        expect([shows('New series'), shows('Work order')]).toEqual([1, 0]);
        await press('Move down: 1. Harbor');
        await answerNext();
        expect([shows('New series'), shows('Work order')]).toEqual([0, 1]);
        // It waits for nobody, and the title is still there to press again.
        await press('Make series');
        await answerNext();
        expect([shows('New series'), shows('Work order')]).toEqual([1, 0]);
        expect(screen.getByLabelText('Title')).toHaveValue('Night ferries');
    });

    it("clears Save's answer too once another section's change is sent (m-419)", async () => {
        render(<SeriesPage />);
        server.next = [{ refuse: 'Not those words.' }];
        await press('Save');
        await answerNext();
        expect(screen.getByText('Not those words.')).toBeInTheDocument();
        await press('Move down: 1. Photo 1');
        expect(screen.queryByText('Not those words.')).toBeNull();
    });

    it("clears the other sections' answers when a change is sent, so two never contradict each other", async () => {
        render(<SeriesPage />);
        await press('Set cover');
        await answerNext();
        expect(section('Cover and opening photograph').getByText('Did cover.')).toBeInTheDocument();
        await press('Remove: 1. Photo 1');
        expect(screen.queryByText('Did cover.')).toBeNull();
        await answerNext();
        expect(section('Sequence').getByText('Did remove.')).toBeInTheDocument();
        expect(screen.queryByText('Did cover.')).toBeNull();
        // Its own next answer shows as ever.
        await press('Set opening photograph');
        await answerNext();
        expect(section('Cover and opening photograph').getByText('Did opening.')).toBeInTheDocument();
    });

    it('does the same for Work order and Featured', async () => {
        render(<WorkPage />);
        await press('Move down: 1. Harbor');
        await answerNext();
        await press('Save featured');
        await answerNext();
        expect(screen.queryByText('Did work-order.')).toBeNull();
        expect(section('Featured on Home').getByText('Did featured.')).toBeInTheDocument();
    });
});

describe('Put it back after a press that failed (m-417)', () => {
    const back = () => screen.queryByRole('button', { name: 'Put it back' });
    const taken = () => back()?.closest('li');
    const ids = () => shownOrder.photos.map((photo) => Number(photo.id.slice(-3)));

    it('stays for the photograph before when the next Remove gets no answer, and puts that one back as what it was', async () => {
        render(<SeriesPage />);
        await press('Remove: 1. Photo 1');
        await answerNext();
        server.next = ['lost'];
        await press('Remove: 2. Photo 3');
        await answerNext();
        expect(taken()).toHaveTextContent('Did remove.');
        await press('Put it back');
        expect(server.forms.at(-1)).toMatchObject({ op: 'insert', photoId: P(1), position: '1', back: 'yes', wasCover: '0.4,0.255', wasChapter: 'ch_dawn' });
        await answerNext();
        expect(ids()).toEqual([1, 2, 3, 4, 5]);
        expect(back()).toBeNull();
    });

    it('stays when the next Remove is refused, with the refusal said and focused', async () => {
        render(<SeriesPage />);
        await press('Remove: 1. Photo 1');
        await answerNext();
        server.next = [{ refuse: 'It is the only photograph in the chapter Dusk.' }];
        await press('Remove: 3. Photo 4');
        await answerNext();
        expect(taken()).toHaveTextContent('Photo 1 is out of the series.');
        expect(screen.getByText('It is the only photograph in the chapter Dusk.').closest('[role="status"]')).toHaveFocus();
        await press('Put it back');
        await answerNext();
        expect(ids()).toEqual([1, 2, 3, 4, 5]);
    });

    it('stays when it is refused itself, and through any other change, and works when pressed again', async () => {
        render(<SeriesPage />);
        await press('Remove: 2. Photo 2');
        await answerNext();
        server.next = [{ refuse: 'Another change is being written right now.' }];
        await press('Put it back');
        await answerNext();
        expect(screen.getByText('Another change is being written right now.')).toBeInTheDocument();
        expect(taken()).toHaveTextContent('Photo 2 is out of the series.');
        await press('Move down: 1. Photo 1');
        await answerNext();
        await press('Set cover');
        await answerNext();
        expect(back()).toBeInTheDocument();
        await press('Put it back');
        await answerNext();
        expect(ids()).toEqual([3, 2, 1, 4, 5]);
        expect(back()).toBeNull();
        expect(screen.getByRole('button', { name: 'Remove: 2. Photo 2' })).toHaveFocus();
    });

    it("stays when the series changed in another tab, and once Refresh has read it again in place, puts it back with the new version", async () => {
        render(<SeriesPage />);
        await press('Remove: 2. Photo 2');
        await answerNext();
        const other = { ...shownOrder, version: 20 };
        shownOrder = other;
        await press('Put it back');
        await answerNext();
        expect(back()).toBeInTheDocument();
        fireEvent.click(screen.getByRole('link', { name: 'Refresh' }));
        expect(router.refresh).toHaveBeenCalledOnce();
        await act(async () => refreshed(other));
        // The page has caught up, so it no longer says it's behind.
        expect(screen.queryByText(STALE)).toBeNull();
        await press('Put it back');
        await answerNext();
        expect(sent().at(-1)).toBe('insert@20');
        expect(ids()).toEqual([1, 2, 3, 4, 5]);
    });

    it('is offered for one whose Remove was written but not answered, once the page shows it went', async () => {
        render(<SeriesPage />);
        await press('Remove: 2. Photo 2');
        await answerNext();
        server.next = ['written, then lost'];
        await press('Remove: 1. Photo 1');
        const wrote = applied(shownOrder, { op: 'remove', photoId: P(1) });
        await answerNext();
        expect(taken()).toHaveTextContent('Did remove.');
        await act(async () => refreshed(wrote));
        expect(taken()).toHaveTextContent('Photo 1 is out of the series.');
        await press('Put it back');
        expect(server.forms.at(-1)).toMatchObject({ photoId: P(1), position: '1', wasCover: '0.4,0.255' });
        await answerNext();
        // And then the one before it.
        expect(taken()).toHaveTextContent('Photo 2 is out of the series.');
    });

    it('works out what a photograph was as the press goes, so a cover set just before it comes back too', async () => {
        render(<SeriesPage />);
        fireEvent.change(screen.getByLabelText('Cover photograph'), { target: { value: P(3) } });
        await press('Set cover');
        await press('Remove: 3. Photo 3');
        await answerNext();
        await answerNext();
        await press('Put it back');
        expect(server.forms.at(-1)).toMatchObject({ photoId: P(3), wasCover: 'none' });
    });
});

describe('quick presses on Move (m-383)', () => {
    const names = () => within(screen.getByRole('list', { name: 'Photographs in order' })).getAllByRole('listitem').map((row) => row.querySelector('[class*="memberLine"]')?.textContent);
    const down = (id: number) => document.querySelector<HTMLButtonElement>(`[data-photo="${P(id)}"] [data-control="down"]`)!;
    const again = async (button: HTMLButtonElement) => {
        await act(async () => {
            button.focus();
            fireEvent.click(button);
        });
    };

    it('shows the new place at once, and sends the presses made meanwhile as one move to where they add up to', async () => {
        render(<SeriesPage />);
        for (let n = 0; n < 4; n += 1) await again(down(1));
        expect(sent()).toEqual(['move@7']);
        expect(names()).toEqual(['1. Photo 2', '2. Photo 3', '3. Photo 4', '4. Photo 5', '5. Photo 1']);
        await answerNext();
        expect(server.forms.map(({ op, photoId, position, version }) => [op, photoId, position, version])).toEqual([['move', P(1), '2', '7'], ['move', P(1), '5', '8']]);
        expect(names().at(-1)).toBe('5. Photo 1');
        await answerNext();
        expect(sent()).toHaveLength(2);
        expect(shownOrder.photos.map((photo) => photo.id)).toEqual([P(2), P(3), P(4), P(5), P(1)]);
        expect(down(1)).toHaveFocus();
    });

    it('takes a press back again, and sends nothing more when they come to nothing', async () => {
        render(<SeriesPage />);
        await again(down(1));
        await again(down(1));
        await press('Move up: 3. Photo 1');
        await answerNext();
        expect(sent()).toEqual(['move@7']);
        expect(names()[1]).toBe('2. Photo 1');
        // And the line is free.
        await press('Set cover');
        expect(sent()).toHaveLength(2);
    });

    it('adds up a second run on the same photograph from where it is, not from the run before', async () => {
        render(<SeriesPage />);
        await again(down(1));
        await answerNext();
        await again(down(1));
        expect(server.forms.at(-1)).toMatchObject({ position: '3', version: '8' });
    });

    it('puts the row back where it is stored when the move is refused, or gets no answer', async () => {
        render(<SeriesPage />);
        for (const fails of [{ refuse: 'It is the only one.' }, 'lost' as const]) {
            server.next = [fails];
            await again(down(2));
            expect(names()[2]).toBe('3. Photo 2');
            await answerNext();
            expect(names()[1]).toBe('2. Photo 2');
        }
    });

    it('does the same for Work order, by the place among the series it lists', async () => {
        render(<WorkPage />);
        const button = () => document.querySelector<HTMLButtonElement>('[data-series="ser_harbor"] [data-control="down"]')!;
        for (let n = 0; n < 3; n += 1) await again(button());
        await answerNext();
        await answerNext();
        expect(server.forms.map(({ move, position }) => [move, position])).toEqual([['down', undefined], ['to', '4']]);
        expect(shownWork.order.map((entry) => entry.title)).toEqual(['Coast', 'Salt roads', 'Ferries', 'Harbor']);
    });
});

it('keeps the button in view while its photograph moves at once (m-383)', async () => {
    const seen: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
        seen.push(this.getAttribute('aria-label') ?? '');
    };
    try {
        render(<SeriesPage />);
        screen.getByRole('button', { name: 'Move down: 1. Photo 1' }).focus();
        await press('Move down: 1. Photo 1');
        await press('Move down: 2. Photo 1');
        expect(seen).toEqual(['Move down: 2. Photo 1', 'Move down: 3. Photo 1']);
        await answerNext();
        await answerNext();
    } finally {
        delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
});

describe('Move up pressed again and again in one spot (fc-5)', () => {
    const spot = { detail: 1, clientX: 300, clientY: 400 };
    const click = async (name: string, at: object = spot) => {
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name }), at);
        });
    };
    const photos = () => shownOrder.photos.map(({ name }) => name);
    let scrolled: number[] = [];
    beforeEach(() => {
        scrolled = [];
        // Each row is 100 px tall here.
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
            const row = this.closest('li');
            return new DOMRect(0, row?.parentElement ? [...row.parentElement.children].indexOf(row) * 100 : 0, 44, 44);
        });
        vi.spyOn(window, 'scrollBy').mockImplementation(((to: ScrollToOptions) => void scrolled.push(to.top ?? 0)) as typeof window.scrollBy);
    });
    afterEach(() => vi.restoreAllMocks());

    it('scrolls with the row, so the same button stays under the pointer, and never for a key', async () => {
        render(<SeriesPage />);
        await click('Move up: 3. Photo 3');
        expect(scrolled).toEqual([-100]);
        await answerNext();
        expect(scrolled).toEqual([-100]);
        await click('Move down: 1. Photo 1', { detail: 0 });
        expect(scrolled).toEqual([-100]);
        await answerNext();
    });

    it('goes on moving the same photograph where the page could not scroll, not the one that slid under the pointer', async () => {
        render(<SeriesPage />);
        await click('Move up: 3. Photo 3');
        await answerNext();
        expect(photos().slice(0, 3)).toEqual(['Photo 1', 'Photo 3', 'Photo 2']);
        // The same spot, where Photo 2's button is now.
        await click('Move up: 3. Photo 2');
        await answerNext();
        expect(photos().slice(0, 3)).toEqual(['Photo 3', 'Photo 1', 'Photo 2']);
        // Somewhere else, or the other button, is a press on the row it's on.
        await click('Move up: 3. Photo 2', { ...spot, clientY: 460 });
        await answerNext();
        expect(photos().slice(0, 3)).toEqual(['Photo 3', 'Photo 2', 'Photo 1']);
    });

    it('does the same in Work order', async () => {
        render(<WorkPage />);
        const [first, second, third] = shownWork.order.map(({ title }) => title);
        await click(`Move up: 3. ${third}`);
        expect(scrolled).toEqual([-100]);
        await answerNext();
        await click(`Move up: 3. ${second}`);
        await answerNext();
        expect(shownWork.order.map(({ title }) => title).slice(0, 3)).toEqual([third, first, second]);
    });
});

it('holds what a press on a row did, or was refused for, at the screen edge while the list runs past it (m-283)', async () => {
    // The stylesheet keeps `pinned` at the bottom edge; e2e/curation-series sees it there.
    const { unmount } = render(<SeriesPage />);
    server.next = [{ refuse: 'Not that one.' }];
    await press('Move down: 1. Photo 1');
    await answerNext();
    const said = screen.getByText('Not that one.').closest('[role="status"]')!;
    expect(said).toHaveFocus();
    // Straight after the list, in the section that holds both, so it goes no further than the list's end.
    expect(said.closest('[class*="pinned"]')!.previousElementSibling).toBe(screen.getByRole('list', { name: 'Photographs in order' }));
    unmount();
    render(<WorkPage />);
    await press('Move down: 1. Harbor');
    await answerNext();
    expect(screen.getByText('Did work-order.').closest('[class*="pinned"]')).not.toBeNull();
});

describe('a choice whose photograph is taken out of the series (m-433)', () => {
    const cover = () => within(screen.getByRole('form', { name: 'Cover' }));

    it('goes back to the stored cover and its own focal point, never to the first photograph with the other one\'s', async () => {
        render(<SeriesPage />);
        fireEvent.change(cover().getByLabelText('Cover photograph'), { target: { value: P(3) } });
        fireEvent.click(cover().getByRole('radio', { name: 'At the point below' }));
        fireEvent.change(cover().getByLabelText('Across, %'), { target: { value: '12' } });
        await press('Remove: 3. Photo 3');
        await answerNext();
        expect(cover().getByLabelText('Cover photograph')).toHaveValue(P(1));
        expect(cover().getByLabelText('Across, %')).toHaveValue(40);
        await press('Set cover');
        expect(server.forms.at(-1)).toMatchObject({ op: 'cover', photoId: P(1), focal: 'set', focalX: '40', focalY: '25.5' });
    });

    it('is there again once the photograph is put back', async () => {
        render(<SeriesPage />);
        fireEvent.change(cover().getByLabelText('Cover photograph'), { target: { value: P(3) } });
        fireEvent.click(cover().getByRole('radio', { name: 'At the point below' }));
        fireEvent.change(cover().getByLabelText('Across, %'), { target: { value: '12' } });
        await press('Remove: 3. Photo 3');
        await answerNext();
        await press('Put it back');
        await answerNext();
        expect(cover().getByLabelText('Cover photograph')).toHaveValue(P(3));
        expect(cover().getByLabelText('Across, %')).toHaveValue(12);
    });

    it('asks for the cover again when the series has none', async () => {
        render(<SeriesPage />);
        await press('Remove: 1. Photo 1');
        await answerNext();
        expect(cover().getByLabelText('Cover photograph')).toHaveValue('');
        fireEvent.click(cover().getByRole('radio', { name: 'At the point below' }));
        fireEvent.change(cover().getByLabelText('Across, %'), { target: { value: '30' } });
        expect(cover().getByLabelText('Across, %')).toHaveValue(30);
        fireEvent.change(cover().getByLabelText('Cover photograph'), { target: { value: P(3) } });
        await press('Remove: 2. Photo 3');
        await answerNext();
        expect(cover().getByLabelText('Cover photograph')).toHaveValue('');
    });

    it('does the same for the opening photograph and a chapter\'s start', async () => {
        render(<SeriesPage />);
        const opening = within(screen.getByRole('form', { name: 'Opening photograph' })).getByLabelText('Opening photograph');
        const start = screen.getByLabelText('Starts at: Dusk (at 4)');
        fireEvent.change(opening, { target: { value: P(5) } });
        fireEvent.change(start, { target: { value: P(5) } });
        await press('Remove: 5. Photo 5');
        await answerNext();
        expect(opening).toHaveValue(P(2));
        expect(start).toHaveValue(P(4));
    });
});

it('keeps the place chosen for a new photograph after the same one, whatever moves or goes above it (m-434)', async () => {
    render(<SeriesPage />);
    const add = within(screen.getByRole('form', { name: 'Add a photograph' }));
    const position = add.getByLabelText('Position') as HTMLSelectElement;
    const chosen = () => position.selectedOptions[0].textContent;
    fireEvent.change(position, { target: { value: '4' } });
    expect(chosen()).toBe('4, after Photo 3');
    await press('Move down: 2. Photo 2');
    await answerNext();
    expect(chosen()).toBe('3, after Photo 3');
    await press('Remove: 1. Photo 1');
    await answerNext();
    expect(chosen()).toBe('2, after Photo 3');
    fireEvent.change(add.getByLabelText('Photograph'), { target: { value: P(9) } });
    await press('Add');
    expect(server.forms.at(-1)).toMatchObject({ op: 'insert', photoId: P(9), position: '2' });
    await answerNext();
    // Done, so it opens on the end again.
    expect(chosen()).toBe('6, the end');
    expect(add.getByLabelText('Photograph')).toHaveValue('');
    // The end only once the one it follows has left.
    fireEvent.change(position, { target: { value: '2' } });
    expect(chosen()).toBe('2, after Photo 3');
    await press('Remove: 1. Photo 3');
    await answerNext();
    expect(chosen()).toBe('5, the end');
});

describe('Put it back for a move, a cover, a chapter and Work order (m-285)', () => {
    const ids = () => shownOrder.photos.map((photo) => Number(photo.id.slice(-3)));
    const back = (what: string | RegExp) => screen.getByRole('button', { name: what });

    it('puts a photograph back where it was with its chapter, after one move or a run of them', async () => {
        render(<SeriesPage />);
        await press('Move down: 1. Photo 1');
        await answerNext();
        await press('Move down: 2. Photo 1');
        await answerNext();
        expect(shownOrder.chapters[0].startPhotoId).toBe(P(2));
        await press('Put it back: Photo 1 was at position 1 before');
        expect(server.forms.at(-1)).toMatchObject({ op: 'move', photoId: P(1), position: '1', back: 'yes', wasChapter: 'ch_dawn' });
        await answerNext();
        expect(ids()).toEqual([1, 2, 3, 4, 5]);
        expect(shownOrder.chapters[0].startPhotoId).toBe(P(1));
        expect(screen.queryByRole('button', { name: /^Put it back/ })).toBeNull();
    });

    it("offers it still when the photograph is back by hand but its chapter isn't, and not when all is as it was", async () => {
        render(<SeriesPage />);
        await press('Move down: 1. Photo 1');
        await answerNext();
        await press('Move up: 2. Photo 1');
        await answerNext();
        expect(ids()).toEqual([1, 2, 3, 4, 5]);
        await press('Put it back: Photo 1 was at position 1 before');
        await answerNext();
        expect(shownOrder.chapters[0].startPhotoId).toBe(P(1));
        await press('Move down: 2. Photo 2');
        await answerNext();
        await press('Move up: 3. Photo 2');
        await answerNext();
        expect(screen.queryByRole('button', { name: /^Put it back/ })).toBeNull();
    });

    it('undoes a move to a position, with the presses that followed it and the chapter it started', async () => {
        render(<SeriesPage />);
        // Photo 4 starts Dusk, which its leaving hands to Photo 5.
        await press('4. Photo 4: move to a position');
        await press('First');
        // It's there at once, so its own buttons move it on before the answer.
        expect(within(screen.getByRole('list', { name: 'Photographs in order' })).getAllByRole('listitem')[0]).toHaveTextContent('1. Photo 4');
        await press('Move down: 1. Photo 4');
        await answerNext();
        await answerNext();
        expect(ids()).toEqual([1, 4, 2, 3, 5]);
        expect(shownOrder.chapters[1].startPhotoId).toBe(P(5));
        await press('Put it back: Photo 4 was at position 4 before');
        expect(server.forms.at(-1)).toMatchObject({ op: 'move', position: '4', back: 'yes', wasChapter: 'ch_dusk' });
        await answerNext();
        expect(ids()).toEqual([1, 2, 3, 4, 5]);
        expect(shownOrder.chapters[1].startPhotoId).toBe(P(4));
    });

    it('undoes a move to a position, and stays offered through other changes, saying what it would do', async () => {
        render(<SeriesPage />);
        await press('5. Photo 5: move to a position');
        await press('First');
        await answerNext();
        expect(ids()).toEqual([5, 1, 2, 3, 4]);
        await press('Set opening photograph');
        await answerNext();
        expect(screen.getByText('Photo 5 was at position 5 before.')).toBeInTheDocument();
        await press(/^Put it back: Photo 5/);
        await answerNext();
        expect(ids()).toEqual([1, 2, 3, 4, 5]);
    });

    it('puts the cover back with the focal point the record held, and the opening photograph', async () => {
        render(<SeriesPage />);
        fireEvent.change(screen.getByLabelText('Cover photograph'), { target: { value: P(3) } });
        await press('Set cover');
        await answerNext();
        fireEvent.change(within(screen.getByRole('form', { name: 'Opening photograph' })).getByLabelText('Opening photograph'), { target: { value: 'none' } });
        await press('Set opening photograph');
        await answerNext();
        await press(/^Put it back: Photo 1 was the cover before/);
        expect(server.forms.at(-1)).toMatchObject({ op: 'cover', photoId: P(1), back: 'yes', wasCover: '0.4,0.255' });
        await answerNext();
        await press('Put it back: Photo 2 was the opening photograph before');
        expect(server.forms.at(-1)).toMatchObject({ op: 'opening', photoId: P(2) });
        await answerNext();
        expect(shownOrder.openingPhotoId).toBe(P(2));
    });

    it("puts a removed chapter back with its title, its start and its own ID, also after another change, and a start that was moved", async () => {
        render(<SeriesPage />);
        await press('Remove chapter: Dusk (at 4)');
        await answerNext();
        await press('Move down: 1. Photo 1');
        await answerNext();
        await press(/^Put it back: The chapter Dusk/);
        expect(server.forms.at(-1)).toMatchObject({ op: 'chapter-add', title: 'Dusk', startPhotoId: P(4), back: 'yes', wasChapter: 'ch_dusk' });
        await answerNext();
        fireEvent.change(screen.getByLabelText('Starts at: Dusk (at 4)'), { target: { value: P(5) } });
        await press('Move start: Dusk (at 4)');
        await answerNext();
        await press('Put it back: The chapter Dusk started at Photo 4 before');
        expect(server.forms.at(-1)).toMatchObject({ op: 'chapter-move', chapterId: 'ch_dusk', startPhotoId: P(4) });
    });

    it('puts a series back on Work at the place it had, and back from a move', async () => {
        render(<WorkPage />);
        await press('Take off Work: 2. Coast');
        await answerNext();
        await press('Save featured');
        await answerNext();
        await press('Put it back: Coast is off Work');
        expect(server.forms.at(-1)).toMatchObject({ seriesId: 'ser_coast', move: 'on', position: '2' });
        await answerNext();
        expect(shownWork.order.map((entry) => entry.title)).toEqual(['Harbor', 'Coast', 'Salt roads', 'Ferries']);
        await press('Move down: 1. Harbor');
        await answerNext();
        await press('Put it back: Harbor was at place 1 before');
        expect(server.forms.at(-1)).toMatchObject({ seriesId: 'ser_harbor', move: 'to', position: '1' });
        await answerNext();
        expect(back(/^Move up: 1\. Harbor/)).toBeInTheDocument();
    });
});

describe('what is typed for the next chapter (m-436)', () => {
    const title = () => screen.getByLabelText('Chapter title') as HTMLInputElement;
    const start = () => document.querySelector<HTMLSelectElement>('[aria-labelledby="add-chapter-heading"] select')!;
    const fill = (text: string, photo: string) => {
        fireEvent.change(title(), { target: { value: text } });
        fireEvent.change(start(), { target: { value: photo } });
    };

    it('stays while the last one is being added, with the typing in it', async () => {
        render(<SeriesPage />);
        fill('Noon', P(2));
        await press('Add chapter');
        title().focus();
        fireEvent.change(title(), { target: { value: 'After' } });
        await answerNext();
        expect(shownOrder.chapters.map((chapter) => chapter.title)).toContain('Noon');
        expect(title()).toHaveValue('After');
        expect(title()).toHaveFocus();
        expect(start()).toHaveValue('');
    });

    it('stays when a removed chapter is put back, even one an earlier press of Add got no answer for', async () => {
        render(<SeriesPage />);
        fill('Noon', P(2));
        server.next = ['lost'];
        await press('Add chapter');
        await answerNext();
        await press(/^Remove chapter: Dusk/);
        await answerNext();
        await press(/^Put it back/);
        await answerNext();
        expect(shownOrder.chapters.map((chapter) => chapter.title)).toEqual(['Dawn', 'Dusk']);
        expect([title().value, start().value]).toEqual(['Noon', P(2)]);
    });
});

describe('a cover chosen and not set yet (left-4)', () => {
    const form = (name: string) => within(screen.getByRole('form', { name }));
    const cover = () => form('Cover');

    it('is kept in the tab, with its focal point, and said to be unsaved, until it is set', async () => {
        const first = render(<SeriesPage />);
        expect(cover().queryByText(/Not saved yet/)).toBeNull();
        fireEvent.change(cover().getByLabelText('Cover photograph'), { target: { value: P(3) } });
        fireEvent.click(cover().getByRole('radio', { name: 'At the point below' }));
        fireEvent.change(cover().getByLabelText('Across, %'), { target: { value: '12.5' } });
        fireEvent.change(form('Opening photograph').getByLabelText('Opening photograph'), { target: { value: P(4) } });
        expect(cover().getByText('Not saved yet. Kept in this tab.')).toBeInTheDocument();
        first.unmount();
        render(<SeriesPage />);
        expect(cover().getByLabelText('Cover photograph')).toHaveValue(P(3));
        expect(cover().getByLabelText('Across, %')).toHaveValue(12.5);
        expect(cover().getByRole('radio', { name: 'At the point below' })).toBeChecked();
        expect(cover().getByText('Not saved yet. Kept in this tab.')).toBeInTheDocument();
        expect(form('Opening photograph').getByLabelText('Opening photograph')).toHaveValue(P(4));
        await press('Set opening photograph');
        await answerNext();
        expect(form('Opening photograph').queryByText(/Not saved yet/)).toBeNull();
        expect(window.sessionStorage.getItem(`curation-draft:opening:${SERIES}`)).toBeNull();
        expect(cover().getByLabelText('Cover photograph')).toHaveValue(P(3));
    });

    it("isn't unsaved once it's what is stored again, and typing on the way there isn't undone", () => {
        render(<SeriesPage />);
        const across = () => cover().getByLabelText('Across, %');
        fireEvent.change(across(), { target: { value: '' } });
        expect(across()).toHaveValue(null);
        expect(cover().getByText(/Not saved yet/)).toBeInTheDocument();
        fireEvent.change(across(), { target: { value: '40.0' } });
        expect((across() as HTMLInputElement).value).toBe('40.0');
        expect(cover().queryByText(/Not saved yet/)).toBeNull();
        expect(window.sessionStorage.getItem(`curation-draft:cover:${SERIES}`)).toBeNull();
    });

    it('is let go when its photograph has left the series since', () => {
        window.sessionStorage.setItem(`curation-draft:cover:${SERIES}`, JSON.stringify({ basis: 'typed', fields: { photoId: P(9), focal: 'none', x: '50', y: '50' } }));
        render(<SeriesPage />);
        expect(cover().getByLabelText('Cover photograph')).toHaveValue(P(1));
        expect(window.sessionStorage.getItem(`curation-draft:cover:${SERIES}`)).toBeNull();
    });
});
