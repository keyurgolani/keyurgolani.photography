import { useSyncExternalStore } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhotoWords, SequencePhoto, WordsActionState } from '@/lib/curation/series-view';

// Round five (curator-2): a series' photographs with no description, one after another, over the same stood-in server as
// PhotoWords.test.tsx's: what's typed is never lost, by a lost answer, a reload, Back, Skip or a second tab.

type Status = Exclude<WordsActionState, { status: 'idle' }>['status'];
const server = vi.hoisted(() => ({
    photos: [] as SequencePhoto[],
    before: new Map<string, PhotoWords>(),
    forms: [] as Record<string, string>[],
    next: null as null | { status: Status; message: string; field?: string } | 'lost-made' | 'lost',
    hold: null as Promise<void> | null,
    heard: new Set<() => void>(),
}));

/** The page read again, as a refresh or a finished action does. */
const show = (photos: SequencePhoto[]) => {
    server.photos = photos;
    for (const one of server.heard) one();
};
const read = () => show([...server.photos]);

vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), useRouter: () => ({ refresh: read }), useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock('../actions', () => ({
    savePhotoWords: async (_previous: WordsActionState, form: FormData): Promise<WordsActionState> => {
        const fields = Object.fromEntries([...form].map(([name, value]) => [name, String(value)]));
        server.forms.push(fields);
        if (server.hold) await server.hold;
        const { next } = server;
        server.next = null;
        const say = (status: Status, message: string, field?: string) => ({ status, action: fields.op, photoId: fields.photoId, message, ...(field ? { field } : {}), serial: server.forms.length }) as WordsActionState;
        if (next === 'lost') throw new Error('offline');
        if (next && next !== 'lost-made') return say(next.status, next.message, next.field);
        const now = server.photos.find((photo) => photo.id === fields.photoId)!.words!;
        if (String(now.version) !== fields.version) return say('stale', 'Changed.');
        const decorative = fields.decorative === 'on';
        const typed = { title: fields.title.trim(), description: decorative ? '' : fields.description.trim(), decorative, caption: fields.caption.trim(), location: fields.location.trim() };
        if (fields.op === 'save' && typed.title === now.title && typed.description === now.description && typed.decorative === now.decorative && typed.caption === now.caption && typed.location === now.location) return say('unchanged', 'Nothing changed.');
        const words = fields.op === 'back' ? { ...server.before.get(fields.photoId)!, version: now.version + 1 } : { ...typed, version: now.version + 1, suggested: false };
        server.before.set(fields.photoId, now);
        const written = server.photos.map((photo) => (photo.id === fields.photoId ? { ...photo, words } : photo));
        if (next === 'lost-made') {
            server.photos = written;
            throw new Error('offline');
        }
        show(written);
        return say('done', fields.op === 'back' ? 'Put the words back as they were.' : 'Saved the words to the draft.');
    },
}));

const { default: DescribeView } = await import('../DescribeView');

const P = (n: number) => `ph_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const photo = (n: number, words: Partial<PhotoWords> | null = {}): SequencePhoto => ({ id: P(n), name: `Photo ${n}`, thumbnailUrl: `/thumbs/${n}/w400.webp`, words: words && { version: 4, title: `Photo ${n}`, description: '', decorative: false, suggested: false, caption: '', location: '', ...words } });
const lacks = (one: SequencePhoto) => !!one.words && !one.words.description && !one.words.decorative;

/** The page as the server gives it at the address, as [seriesId]/page.tsx does. */
function Page() {
    const photos = useSyncExternalStore((one) => (server.heard.add(one), () => server.heard.delete(one)), () => server.photos);
    const asked = new URLSearchParams(window.location.search).get('describe');
    const waiting = photos.filter((one) => lacks(one) || (one.id === asked && one.words)).map((one) => one.id);
    return <DescribeView seriesId="ser_harbor" photos={photos} waiting={waiting} start={waiting.find((id) => id === asked) ?? waiting[0] ?? null} activeRevisionId={null} />;
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = async (name: string | RegExp) => act(async () => void fireEvent.click(button(name)));
const field = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name: new RegExp(`^${name}: `) });
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
const shown = () => screen.queryByRole('form', { name: /^Words of / })?.getAttribute('aria-label');
const address = () => new URLSearchParams(window.location.search).get('describe');
const more = () => document.querySelector('details')!;

beforeEach(() => {
    Element.prototype.scrollIntoView = (() => Promise.resolve()) as never;
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/curation/series/ser_harbor?describe=1');
    // 1 has a description already and 4 has no record to read, so neither is waiting.
    Object.assign(server, { photos: [photo(1, { description: 'A pier' }), photo(2), photo(3), photo(4, null), photo(5)], before: new Map(), forms: [], next: null, hold: null });
});
afterEach(() => vi.restoreAllMocks());

describe('describing a series’ photographs one after another (curator-2)', () => {
    it('shows each large, with focus in its description, and goes on to the next once it’s saved', async () => {
        const entries = window.history.length;
        render(<Page />);
        expect(shown()).toBe('Words of 2. Photo 2');
        expect(screen.getByText('1 of 3')).toBeInTheDocument();
        expect(document.querySelector('img')).toHaveAttribute('src', '/thumbs/2/w800.webp');
        expect(field('Description')).toHaveFocus();
        expect(more().open).toBe(false);
        type('Description', 'Salt flats at dusk');
        await press('Save and next: 2. Photo 2');
        expect(server.forms).toEqual([{ op: 'save', photoId: P(2), version: '4', base: 'none', title: 'Photo 2', description: 'Salt flats at dusk', caption: '', location: '', decorative: 'off' }]);
        expect(shown()).toBe('Words of 3. Photo 3');
        expect(screen.getByText('2 of 3')).toBeInTheDocument();
        expect(field('Description')).toHaveValue('');
        expect(field('Description')).toHaveFocus();
        expect(screen.getByRole('status')).toHaveTextContent('Saved the words to the draft.');
        // The address follows, in place of the one before, so Back leaves the view.
        expect(address()).toBe(P(3));
        expect(window.history.length).toBe(entries);
        expect(Object.keys(window.sessionStorage)).toEqual([]);
    });

    it('shows Title in the open for a photograph with none yet, and folds it away for one that has one', async () => {
        server.photos = [photo(2, { title: '' }), photo(3)];
        render(<Page />);
        expect(field('Description')).toHaveFocus();
        expect(more()).not.toContainElement(field('Title'));
        expect(more().open).toBe(false);
        expect(within(more()).getByText('Caption and location', { selector: 'summary' })).toBeInTheDocument();
        // Typing one moves nothing.
        type('Title', 'Salt');
        expect(more()).not.toContainElement(field('Title'));
        type('Description', 'Salt flats at dusk');
        await press(/^Save and next: /);
        expect(server.forms[0]).toMatchObject({ title: 'Salt', description: 'Salt flats at dusk' });
        expect(more()).toContainElement(field('Title'));
        expect(within(more()).getByText('Title, caption and location', { selector: 'summary' })).toBeInTheDocument();
    });

    it('opens the fold on a location it refuses, and keeps one typed through Skip', async () => {
        render(<Page />);
        type('Location', '23.24, 69.66');
        server.next = { status: 'invalid', message: "The location is the name of a place, so it can't hold coordinates.", field: 'location' };
        await press(/^Save and next: /);
        expect(more().open).toBe(true);
        expect(field('Location')).toHaveFocus();
        expect(field('Location')).toHaveAccessibleDescription(/can't hold coordinates/);
        type('Location', 'Bhuj, Kutch');
        await press(/^Skip: /);
        await act(async () => window.history.replaceState(null, '', `/curation/series/ser_harbor?describe=${P(2)}`));
        cleanup();
        render(<Page />);
        expect(more().open).toBe(true);
        expect(field('Location')).toHaveValue('Bhuj, Kutch');
    });

    it('says when none is left, with focus there, and leads on to Preview & publish', async () => {
        render(<Page />);
        for (const n of [2, 3, 5]) {
            type('Description', `What ${n} shows`);
            await press(/^Save and next/);
        }
        expect(shown()).toBeUndefined();
        expect(screen.getByRole('heading', { name: 'No photograph here is waiting for a description' })).toHaveFocus();
        expect(screen.getByRole('link', { name: 'Preview & publish' })).toHaveAttribute('href', '/curation/publish');
        expect(screen.queryByRole('button', { name: /^Describe/ })).toBeNull();
    });

    it('keeps what was typed when one is skipped, and goes through those left again', async () => {
        render(<Page />);
        type('Description', 'Half a sentence');
        await press('Skip: 2. Photo 2');
        expect(shown()).toBe('Words of 3. Photo 3');
        expect(field('Description')).toHaveValue('');
        type('Description', 'Camels');
        await press(/^Save and next/);
        await press(/^Skip/);
        expect(screen.getByRole('heading', { name: '2 still have no description' })).toHaveFocus();
        await press('Describe the 2 without a description');
        expect(shown()).toBe('Words of 2. Photo 2');
        expect(screen.getByText('1 of 2')).toBeInTheDocument();
        expect(field('Description')).toHaveValue('Half a sentence');
        expect(server.forms).toHaveLength(1);
    });

    it('opens the same photograph after a reload, with what was typed', async () => {
        const { unmount } = render(<Page />);
        await press(/^Skip/);
        type('Description', 'Half a sentence');
        fireEvent.change(field('Caption'), { target: { value: 'Rann' } });
        unmount();
        render(<Page />);
        expect(shown()).toBe('Words of 3. Photo 3');
        expect(field('Description')).toHaveValue('Half a sentence');
        // The folded part opens where the tab holds words for it, so none sit unseen.
        expect(more().open).toBe(true);
        expect(field('Caption')).toHaveValue('Rann');
    });

    it('opens the one its address names on Forward, though the page kept is the one first opened', () => {
        window.history.replaceState(null, '', `?describe=${P(5)}`);
        render(<DescribeView seriesId="ser_harbor" photos={server.photos} waiting={[P(2), P(3), P(5)]} start={P(2)} activeRevisionId={null} />);
        expect(shown()).toBe('Words of 5. Photo 5');
    });

    it('stays with what was typed when no answer comes, and sends the same once more', async () => {
        render(<Page />);
        type('Description', 'Salt flats');
        server.next = 'lost';
        await press(/^Save and next/);
        expect(shown()).toBe('Words of 2. Photo 2');
        expect(field('Description')).toHaveValue('Salt flats');
        await press(/^Save and next/);
        expect(server.forms[1]).toEqual(server.forms[0]);
        expect(shown()).toBe('Words of 3. Photo 3');
    });

    it('goes on after a save that was made but whose answer was lost, writing it once', async () => {
        const { unmount } = render(<Page />);
        type('Description', 'Salt flats');
        server.next = 'lost-made';
        await press(/^Save and next/);
        expect(shown()).toBe('Words of 2. Photo 2');
        // The page was never told, so the photograph has changed since; read again, it holds these words.
        await press(/^Save and next/);
        expect(screen.getByRole('status')).toHaveTextContent(/^Your earlier press, the one that got no answer, may have been saved\./);
        await act(async () => void fireEvent.click(screen.getByRole('link', { name: 'Refresh' })));
        expect(shown()).toBe('Words of 2. Photo 2');
        expect(field('Description')).toHaveValue('Salt flats');
        expect(screen.queryByRole('group', { name: /typed before/ })).toBeNull();
        // A reload is the same: its address keeps it, though it's described by now.
        unmount();
        render(<Page />);
        expect(shown()).toBe('Words of 2. Photo 2');
        expect(field('Description')).toHaveValue('Salt flats');
        await press(/^Save and next/);
        expect(shown()).toBe('Words of 3. Photo 3');
        expect(server.photos[1].words).toMatchObject({ version: 5, description: 'Salt flats' });
    });

    it('writes over nothing another tab saved, and offers what was typed here', async () => {
        render(<Page />);
        type('Description', 'Mine');
        // Saved in another tab, which this page hasn't read.
        server.photos = server.photos.map((one) => (one.id === P(2) ? photo(2, { version: 5, description: 'Theirs' }) : one));
        await press(/^Save and next/);
        expect(shown()).toBe('Words of 2. Photo 2');
        expect(field('Description')).toHaveValue('Mine');
        await act(async () => void fireEvent.click(screen.getByRole('link', { name: 'Refresh' })));
        expect(field('Description')).toHaveValue('Theirs');
        expect(within(screen.getByRole('group', { name: 'The description typed before the photograph changed' })).getByText('Mine')).toBeInTheDocument();
        await press('Use these words: description');
        await press(/^Save and next/);
        expect(server.photos[1].words).toMatchObject({ version: 6, description: 'Mine' });
    });

    it('goes past a photograph another tab took out of the series', async () => {
        render(<Page />);
        await act(async () => show(server.photos.filter((one) => one.id !== P(2))));
        expect(shown()).toBe('Words of 2. Photo 3');
        expect(screen.getByText('1 of 2')).toBeInTheDocument();
        expect(address()).toBe(P(3));
    });

    it('keeps what was typed for as long as the page is open in a browser that stores nothing, and says so', async () => {
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('full');
        });
        render(<Page />);
        type('Description', 'Half a sentence');
        expect(screen.queryByText('Not saved yet. Kept in this tab.')).toBeNull();
        for (let at = 0; at < 3; at += 1) await press(/^Skip/);
        await press('Describe the 3 without a description');
        expect(field('Description')).toHaveValue('Half a sentence');
        await press(/^Save and next/);
        expect(server.photos[1].words).toMatchObject({ description: 'Half a sentence' });
    });

    it('stays when there was nothing to save and it still has no description', async () => {
        render(<Page />);
        await press(/^Save and next/);
        expect(shown()).toBe('Words of 2. Photo 2');
        expect(screen.getByRole('status')).toHaveTextContent('Nothing changed.');
        // Said of that one only.
        await press(/^Skip/);
        expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });

    it('takes one that needs no description', async () => {
        render(<Page />);
        fireEvent.click(screen.getByRole('checkbox', { name: /^Decorative/ }));
        await press(/^Save and next/);
        expect(server.forms[0]).toMatchObject({ decorative: 'on' });
        expect(shown()).toBe('Words of 3. Photo 3');
    });

    it('goes back to a photograph whose words are put back, and offers the ones taken out', async () => {
        render(<Page />);
        type('Description', 'Salt flats');
        await press(/^Save and next/);
        type('Description', 'Begun');
        await press('Put it back: Photo 2 had other words before');
        expect(shown()).toBe('Words of 2. Photo 2');
        expect(address()).toBe(P(2));
        expect(field('Description')).toHaveValue('');
        expect(within(screen.getByRole('group', { name: /^The description/ })).getByText('Salt flats')).toBeInTheDocument();
        await press(/^Skip/);
        expect(field('Description')).toHaveValue('Begun');
    });

    it('stays on a refusal, by its field, unfolding the one it’s about, or in the answer', async () => {
        render(<Page />);
        type('Description', 'Salt flats');
        server.next = { status: 'invalid', message: 'The caption is too long.', field: 'caption' };
        await press(/^Save and next/);
        expect(more().open).toBe(true);
        expect(field('Caption')).toHaveFocus();
        expect(field('Caption')).toHaveAccessibleDescription(/The caption is too long/);
        server.next = { status: 'busy', message: 'Something else is writing.' };
        await press(/^Save and next/);
        expect(screen.getByRole('status')).toHaveFocus();
        expect(screen.getByRole('status')).toHaveTextContent('Something else is writing.');
        expect(field('Description')).toHaveValue('Salt flats');
        expect(shown()).toBe('Words of 2. Photo 2');
    });

    it('sends one press once, and neither skips nor types while it’s being saved', async () => {
        render(<Page />);
        type('Description', 'Salt flats');
        let answer = () => {};
        server.hold = new Promise((resolve) => (answer = resolve));
        await press(/^Save and next/);
        await press(/^Saving…/);
        await press(/^Skip/);
        expect(shown()).toBe('Words of 2. Photo 2');
        expect(button(/^Skip/)).toHaveAttribute('aria-disabled', 'true');
        await act(async () => answer());
        expect(server.forms).toHaveLength(1);
        expect(shown()).toBe('Words of 3. Photo 3');
    });
});
