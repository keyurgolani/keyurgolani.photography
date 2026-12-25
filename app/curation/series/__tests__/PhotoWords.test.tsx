import { useSyncExternalStore } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhotoWords, SeriesOrderView, WordsActionState } from '@/lib/curation/series-view';

// Round four (m-282): a placed photograph's words, changed in its own row, over a server stood in for that keeps the
// photographs' words and versions, so what's sent, what's kept in the tab, where focus goes and what Put it back
// offers are checked here. What the save itself does is lib/curation/__tests__/photoWords.test.ts's.

type Status = Exclude<WordsActionState, { status: 'idle' }>['status'];
const server = vi.hoisted(() => ({
    order: null as unknown as SeriesOrderView,
    before: new Map<string, PhotoWords>(),
    forms: [] as Record<string, string>[],
    next: null as null | { status: Status; message: string; field?: string } | 'lost-made' | 'lost',
    hold: null as Promise<void> | null,
    heard: new Set<() => void>(),
}));

/** The page read again, as a refresh or a finished action does. */
const show = (order: SeriesOrderView) => {
    server.order = order;
    for (const one of server.heard) one();
};

vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), useRouter: () => ({ refresh: () => undefined }) }));
vi.mock('@/lib/curation/inbox-watch', async (original) => ({ ...(await original<typeof import('@/lib/curation/inbox-watch')>()), fetchInboxSummary: async () => ({ kind: 'summary' }) }));
vi.mock('../actions', () => ({
    orderSeries: async () => ({ status: 'done', action: 'move', message: 'Moved.', serial: 90 }),
    savePhotoWords: async (_previous: WordsActionState, form: FormData): Promise<WordsActionState> => {
        const fields = Object.fromEntries([...form].map(([name, value]) => [name, String(value)]));
        server.forms.push(fields);
        if (server.hold) await server.hold;
        const { next } = server;
        server.next = null;
        const say = (status: Status, message: string, field?: string) => ({ status, action: fields.op, photoId: fields.photoId, message, ...(field ? { field } : {}), serial: server.forms.length }) as WordsActionState;
        if (next === 'lost') throw new Error('offline');
        if (next && next !== 'lost-made') return say(next.status, next.message, next.field);
        const now = server.order.photos.find((photo) => photo.id === fields.photoId)!.words!;
        if (String(now.version) !== fields.version) return say('stale', 'Changed.');
        const decorative = fields.decorative === 'on';
        const words = fields.op === 'back' ? { ...server.before.get(fields.photoId)!, version: now.version + 1 } : { version: now.version + 1, title: fields.title.trim(), description: decorative ? '' : fields.description.trim(), decorative, suggested: false, caption: fields.caption.trim() };
        server.before.set(fields.photoId, now);
        const written = { ...server.order, photos: server.order.photos.map((photo) => (photo.id === fields.photoId ? { ...photo, name: words.title || photo.name, words } : photo)) };
        if (next === 'lost-made') {
            server.order = written;
            throw new Error('offline');
        }
        show(written);
        return say('done', fields.op === 'back' ? 'Put the words back as they were.' : 'Saved the words to the draft.');
    },
}));

const { default: SequenceEditor } = await import('../SequenceEditor');

const P = (n: number) => `ph_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const photo = (n: number, words: Partial<PhotoWords> | null = {}) => ({ id: P(n), name: words?.title ?? `Photo ${n}`, thumbnailUrl: null, words: words && { version: 4, title: `Photo ${n}`, description: `What ${n} shows`, decorative: false, suggested: false, caption: '', ...words } });
const order = (): SeriesOrderView => ({ version: 7, published: true, photos: [photo(1), photo(2), photo(3, null)], cover: null, openingPhotoId: null, chapters: [], addable: [] });

function Page() {
    const shown = useSyncExternalStore((one) => (server.heard.add(one), () => server.heard.delete(one)), () => server.order);
    return <SequenceEditor seriesId="ser_harbor" order={shown} activeRevisionId={null} />;
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = async (name: string | RegExp) => act(async () => void fireEvent.click(button(name)));
const field = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name: new RegExp(`^${name}: `) });
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
const form = () => screen.queryByRole('form', { name: /^Words of / });
const open = (name: string) => press(new RegExp(`^${name}, \\d: change its words$`));

beforeEach(() => {
    // A promise, as Chromium's is now, which an effect that hands it back would try to run as its cleanup.
    Element.prototype.scrollIntoView = (() => Promise.resolve()) as never;
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    Object.assign(server, { order: order(), before: new Map(), forms: [], next: null, hold: null });
});

describe('a photograph’s words, in its row (m-282)', () => {
    it('opens from its name, saves what’s typed at the photograph’s own version, and gives the name focus back', async () => {
        render(<Page />);
        expect(button('Photo 1, 1: change its words')).toHaveAttribute('aria-expanded', 'false');
        // With no record to read there's nothing to change.
        expect(screen.queryByRole('button', { name: /^Photo 3, 3/ })).toBeNull();
        await open('Photo 1');
        expect(field('Title')).toHaveValue('Photo 1');
        expect(field('Description')).toHaveValue('What 1 shows');
        type('Title', 'Night ferry');
        type('Description', 'A ferry\nat night');
        type('Caption', 'One\n\nTwo');
        expect(screen.getByText('Not saved yet. Kept in this tab.')).toBeInTheDocument();
        await press(/^Save words: 1\. Photo 1/);
        expect(server.forms).toEqual([{ op: 'save', photoId: P(1), version: '4', base: 'none', title: 'Night ferry', description: 'A ferry at night', caption: 'One\n\nTwo', decorative: 'off' }]);
        expect(form()).toBeNull();
        expect(button('Night ferry, 1: change its words')).toHaveFocus();
        expect(screen.getByRole('status')).toHaveTextContent('Saved the words to the draft.');
        expect(screen.queryByText('Words not saved yet')).toBeNull();
        expect(Object.keys(window.sessionStorage)).toEqual([]);
    });

    it('opens on the photograph a link from the Inbox names, with focus in its description', async () => {
        window.history.replaceState(null, '', `#words-${P(2)}`);
        render(<Page />);
        expect(form()).toHaveAccessibleName('Words of 2. Photo 2');
        expect(field('Description')).toHaveFocus();
        // Opened from its name afterwards, it starts as it always does.
        await press(/^Close/);
        await open('Photo 2');
        expect(field('Description')).not.toHaveFocus();
    });

    it('opens nothing for a link to a photograph that has left the series, or has no words to change', () => {
        for (const id of [P(9), P(3)]) {
            window.history.replaceState(null, '', `#words-${id}`);
            const { unmount } = render(<Page />);
            expect(form()).toBeNull();
            unmount();
        }
    });

    it('puts the words back from the answer, and offers the ones it took out in the form', async () => {
        render(<Page />);
        await open('Photo 1');
        type('Title', 'Night ferry');
        await press(/^Save words/);
        await press('Put it back: Night ferry had other words before');
        expect(server.forms.at(-1)).toMatchObject({ op: 'back', photoId: P(1), version: '5' });
        expect(button('Photo 1, 1: change its words')).toHaveFocus();
        expect(screen.queryByRole('button', { name: /^Put it back/ })).toBeNull();
        await open('Photo 1');
        expect(field('Title')).toHaveValue('Photo 1');
        expect(within(screen.getByRole('group', { name: 'The title typed before the photograph changed' })).getByText('Night ferry')).toBeInTheDocument();
        expect(screen.queryByRole('group', { name: /^The description/ })).toBeNull();
        await press('Use these words: title');
        expect(field('Title')).toHaveValue('Night ferry');
    });

    it('stops offering Put it back once anything else has changed the photograph', async () => {
        render(<Page />);
        await open('Photo 1');
        type('Title', 'Night ferry');
        await press(/^Save words/);
        await act(async () => show({ ...server.order, photos: server.order.photos.map((one) => (one.id === P(1) ? { ...one, words: { ...one.words!, version: 6 } } : one)) }));
        expect(screen.queryByRole('button', { name: /^Put it back/ })).toBeNull();
    });

    it('keeps what’s typed when it’s closed, says so in the row, and has it there again, also after the page is left', async () => {
        const { unmount } = render(<Page />);
        await open('Photo 1');
        type('Caption', 'Unfinished');
        await press(/^Close/);
        expect(form()).toBeNull();
        expect(button('Photo 1, 1: change its words')).toHaveFocus();
        expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('Words not saved yet');
        unmount();
        render(<Page />);
        expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('Words not saved yet');
        await open('Photo 1');
        expect(field('Caption')).toHaveValue('Unfinished');
        // Back as it's stored, there's nothing unsaved.
        type('Caption', '');
        expect(screen.queryByText('Words not saved yet')).toBeNull();
    });

    it('offers only what was typed once other words are stored, and writes over nothing by itself', async () => {
        render(<Page />);
        await open('Photo 1');
        type('Title', 'Mine');
        await act(async () => show({ ...order(), photos: [photo(1, { version: 5, title: 'Theirs', description: 'Theirs too' }), photo(2), photo(3, null)] }));
        expect(field('Title')).toHaveValue('Theirs');
        expect(field('Description')).toHaveValue('Theirs too');
        expect(screen.getAllByRole('group', { name: /typed before the photograph changed$/ })).toHaveLength(1);
        await press('Use these words: title');
        expect(field('Title')).toHaveValue('Mine');
    });

    it('leaves the form and what’s typed alone after a refusal, by the field it’s about or in the answer', async () => {
        render(<Page />);
        await open('Photo 1');
        type('Title', 'x');
        server.next = { status: 'invalid', message: 'The title is too long.', field: 'title' };
        await press(/^Save words/);
        expect(field('Title')).toHaveFocus();
        expect(field('Title')).toHaveAccessibleDescription('The title is too long.');
        server.next = { status: 'busy', message: 'Another change is being written.' };
        await press(/^Save words/);
        expect(field('Title')).toHaveValue('x');
        expect(screen.getByRole('status')).toHaveFocus();
        expect(screen.getByRole('status')).toHaveTextContent('Another change is being written.');
    });

    it('keeps the words when no answer comes, and offers to put a save back once the page shows it was made', async () => {
        render(<Page />);
        await open('Photo 1');
        type('Title', 'Night ferry');
        server.next = 'lost-made';
        await press(/^Save words/);
        expect(field('Title')).toHaveValue('Night ferry');
        expect(screen.queryByRole('button', { name: /^Put it back/ })).toBeNull();
        await act(async () => show(server.order));
        // The same words, stored now: no draft, and nothing to offer.
        expect(field('Title')).toHaveValue('Night ferry');
        expect(screen.queryByRole('group', { name: /typed before/ })).toBeNull();
        await press('Put it back: Night ferry had other words before');
        expect(server.forms.at(-1)).toMatchObject({ op: 'back', version: '5' });
    });

    it('doesn’t leave an earlier save’s answer standing beside a press that got none, but still puts that save back', async () => {
        render(<Page />);
        await open('Photo 1');
        type('Title', 'Night ferry');
        await press(/^Save words/);
        expect(screen.getByText(/^Saved the words to the draft/)).toBeInTheDocument();
        await open('Photo 2');
        type('Title', 'Low tide');
        server.next = 'lost';
        await press(/^Save words/);
        expect(screen.queryByText(/^Saved the words to the draft/)).toBeNull();
        expect(field('Title')).toHaveValue('Low tide');
        expect(button('Put it back: Night ferry had other words before')).toBeInTheDocument();
    });

    it('turns “Saved the words” into the quiet Put it back line at the first key typed in any photograph’s words (gc-6)', async () => {
        render(<Page />);
        await open('Photo 1');
        type('Title', 'Night ferry');
        await press(/^Save words/);
        await open('Photo 2');
        expect(screen.getByRole('status')).toHaveTextContent(/^Saved the words/);
        type('Title', 'Low tide');
        expect(screen.getByText('Not saved yet. Kept in this tab.')).toBeInTheDocument();
        expect(screen.getByRole('status')).toBeEmptyDOMElement();
        expect(screen.getByText('Night ferry had other words before.')).toBeInTheDocument();
        expect(button('Put it back: Night ferry had other words before')).toBeInTheDocument();
        // A refusal is still to be read while its words are put right.
        server.next = { status: 'busy', message: 'Another change is being written.' };
        await press(/^Save words/);
        type('Title', 'Low tides');
        expect(screen.getByRole('status')).toHaveTextContent('Another change is being written.');
    });

    it('drops “changed since” once Refresh has read the photograph again, and keeps it until then (gc-3)', async () => {
        // At a version no other test's lost press was from.
        const mine = { ...order(), photos: [photo(1, { version: 8 }), photo(2), photo(3, null)] };
        server.order = mine;
        render(<Page />);
        await open('Photo 1');
        type('Title', 'Mine');
        const theirs = { ...order(), photos: [photo(1, { version: 9, title: 'Theirs' }), photo(2), photo(3, null)] };
        server.next = { status: 'stale', message: 'Changed.' };
        await press(/^Save words/);
        expect(screen.getByRole('status')).toHaveTextContent('Changed.');
        // A page read again that doesn't hold the change yet leaves the way to it.
        await act(async () => show({ ...mine }));
        expect(screen.getByRole('link', { name: 'Refresh' })).toBeInTheDocument();
        await act(async () => show(theirs));
        expect(screen.getByRole('status')).toBeEmptyDOMElement();
        expect(within(screen.getByRole('group', { name: 'The title typed before the photograph changed' })).getByText('Mine')).toBeInTheDocument();
    });

    it('saves one at a time, holding what’s typed and the sequence’s buttons still meanwhile', async () => {
        let release = () => undefined as void;
        server.hold = new Promise<void>((resolve) => {
            release = resolve;
        });
        render(<Page />);
        await open('Photo 1');
        type('Title', 'Night ferry');
        await press(/^Save words/);
        await press('Saving…: 1. Photo 1');
        expect(server.forms).toHaveLength(1);
        expect(field('Title')).toHaveAttribute('readonly');
        expect(button('Move down: 1. Photo 1')).toHaveAttribute('aria-disabled', 'true');
        await act(async () => release());
        expect(button('Move down: 1. Night ferry')).not.toHaveAttribute('aria-disabled');
    });

    it('saves decorative without the description, and has it back when the box is unticked', async () => {
        render(<Page />);
        await open('Photo 1');
        fireEvent.click(screen.getByRole('checkbox', { name: /^Decorative/ }));
        expect(field('Description')).toBeDisabled();
        await press(/^Save words/);
        expect(server.forms[0]).toMatchObject({ decorative: 'on' });
        await open('Photo 1');
        expect(field('Description')).toHaveValue('');
        fireEvent.click(screen.getByRole('checkbox', { name: /^Decorative/ }));
        expect(field('Description')).toHaveValue('What 1 shows');
    });

    it('has one form open at a time, the words’ or the position’s', async () => {
        render(<Page />);
        await open('Photo 1');
        await open('Photo 2');
        expect(screen.getAllByRole('form', { name: /^Words of / })).toHaveLength(1);
        await press('2. Photo 2: move to a position');
        expect(form()).toBeNull();
        expect(screen.getByRole('form', { name: 'Move 2. Photo 2 to a position' })).toBeInTheDocument();
    });
});
