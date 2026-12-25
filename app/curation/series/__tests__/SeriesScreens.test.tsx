import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { publishNeeds, type SeriesActionState, type SeriesDetail, type SeriesRow } from '@/lib/curation/series-view';

// The Series screen's pieces as the curator sees them: the list, New series, and a series' page, with the server
// actions stood in for, so what each form sends is checked here and what each action does is
// lib/curation/__tests__/seriesForm.test.ts's.

// `answer` is what the next action answers; `hold`, when set, keeps every action pending until the test lets it go.
const sent = vi.hoisted(() => ({ forms: [] as { action: string; fields: Record<string, string> }[], answer: null as SeriesActionState | null, lose: false, hold: null as Promise<void> | null }));

vi.mock('../actions', () => {
    const make = (action: 'create' | 'edit') => async (_previous: SeriesActionState, form: FormData): Promise<SeriesActionState> => {
        sent.forms.push({ action, fields: Object.fromEntries([...form.entries()].map(([name, value]) => [name, String(value)])) });
        if (sent.hold) await sent.hold;
        if (sent.lose) {
            sent.lose = false;
            throw new TypeError('Failed to fetch');
        }
        return sent.answer ?? { status: 'done', action, seriesId: 'ser_harbor', message: 'Done.', serial: sent.forms.length };
    };
    return { createSeries: make('create'), saveSeries: make('edit') };
});

const { default: SeriesList } = await import('../SeriesList');
const { default: NewSeriesForm } = await import('../NewSeriesForm');
const { default: SeriesEditForm } = await import('../SeriesEditForm');

const { forgetDrafts } = await import('../../inbox/journey');

const NOTE = 'Not saved yet. Kept in this tab.';
const LIVE = `rev_${'b'.repeat(64)}`;

beforeEach(() => {
    sent.forms = [];
    sent.answer = null;
    sent.hold = null;
    sent.lose = false;
    window.sessionStorage.clear();
});

function row(overrides: Partial<SeriesRow> = {}): SeriesRow {
    return { id: 'ser_harbor', title: 'Harbor', slug: 'harbor', visibility: 'published', photoCount: 12, carriedOver: false, inWorkOrder: true, coverUrl: null, href: '/curation/series/ser_harbor', ...overrides };
}

function detail(overrides: Partial<SeriesDetail> = {}): SeriesDetail {
    return { id: 'ser_harbor', version: 4, title: 'Harbor', slug: 'harbor', statement: 'The harbor before the ferries.\n\nA second paragraph.', shortStatement: 'The harbor before the ferries.', visibility: 'published', photoCount: 12, carriedOver: false, inWorkOrder: true, hasCover: true, ...overrides };
}

const answer = (status: Exclude<SeriesActionState, { status: 'idle' }>['status'], action: 'create' | 'edit', message: string, extra: Partial<Exclude<SeriesActionState, { status: 'idle' }>> = {}): SeriesActionState => ({ status, action, seriesId: 'ser_harbor', message, serial: 1, ...extra });

async function submit(button: HTMLElement) {
    await act(async () => {
        fireEvent.click(button);
    });
}

describe('the series list', () => {
    it('shows every series by its title, linking to its page, with its visibility, its photographs, and whether it was carried over', () => {
        render(
            <SeriesList
                rows={[
                    row({ coverUrl: '/curation/cover.webp' }),
                    row({ id: 'ser_gallery', title: 'Gallery', slug: 'gallery', photoCount: 1, carriedOver: true, href: '/curation/series/ser_gallery' }),
                    row({ id: 'ser_draft', title: '', slug: 'draft', visibility: 'draft', photoCount: 0, inWorkOrder: false, href: '/curation/series/ser_draft' }),
                    row({ id: 'ser_hidden', title: 'Old roads', slug: 'old-roads', visibility: 'hidden', photoCount: 3, href: '/curation/series/ser_hidden' }),
                ]}
                unreadable={0}
            />,
        );
        const list = screen.getByRole('list', { name: 'Series' });
        const items = within(list).getAllByRole('listitem');
        expect(items).toHaveLength(4);
        expect(within(items[0]).getByRole('link', { name: 'Harbor' })).toHaveAttribute('href', '/curation/series/ser_harbor');
        expect(items[0]).toHaveTextContent('Published');
        expect(items[0]).toHaveTextContent('12 photographs');
        // Its cover, which its title beside it names; a square holds the place of one that isn't set.
        expect(items[0].querySelector('img')).toHaveAttribute('src', '/curation/cover.webp');
        expect(items[0].querySelector('img')).toHaveAttribute('alt', '');
        expect(items[2].querySelector('img')).toBeNull();
        expect(items[2].querySelector('[data-thumb="none"]')).not.toBeNull();
        expect(items[0]).not.toHaveTextContent('Carried over');
        expect(within(items[1]).getByRole('link', { name: 'Gallery' })).toBeInTheDocument();
        expect(items[1]).toHaveTextContent('1 photograph');
        expect(items[1]).toHaveTextContent('Carried over');
        // A series with no title yet is named as such, never by its ID.
        expect(within(items[2]).getByRole('link', { name: 'Untitled series' })).toHaveAttribute('href', '/curation/series/ser_draft');
        expect(items[2]).toHaveTextContent('Draft');
        expect(items[2]).toHaveTextContent('No photographs');
        expect(items[2]).toHaveTextContent('Not in Work order');
        expect(items[3]).toHaveTextContent('Hidden');
        expect(list).not.toHaveTextContent(/ser_/);
    });

    it("says when there's no series yet, and when some can't be read", () => {
        const { rerender } = render(<SeriesList rows={[]} unreadable={0} />);
        expect(screen.getByText('No series yet. Make the first one with New series.')).toBeInTheDocument();
        rerender(<SeriesList rows={[row()]} unreadable={2} />);
        expect(screen.getByText("2 series can't be read, so they aren't listed. The server log names them.")).toBeInTheDocument();
    });
});

describe('New series', () => {
    it('sends the title and the web address, and labels both', async () => {
        render(<NewSeriesForm activeRevisionId={LIVE} />);
        fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Night ferries' } });
        fireEvent.change(screen.getByLabelText(/Web address/), { target: { value: 'ferries-at-night' } });
        await submit(screen.getByRole('button', { name: 'Make series' }));
        expect(sent.forms).toEqual([{ action: 'create', fields: { base: LIVE, title: 'Night ferries', slug: 'ferries-at-night', key: expect.stringMatching(/^[0-9a-f]{32}$/) } }]);
        // The server counts a title's characters by code point, so the field doesn't cut it short by UTF-16 units.
        expect(screen.getByLabelText('Title')).not.toHaveAttribute('maxLength');
        expect(screen.getByLabelText(/Web address/)).toHaveAccessibleDescription(/Leave it empty to make one from the title/);
    });

    it('sends one key until a series is made, after a lost answer and after leaving the page too, then another (m-418)', async () => {
        const press = () => submit(screen.getByRole('button', { name: 'Make series' }));
        const keys = () => sent.forms.map(({ fields }) => fields.key);
        const { unmount } = render(<NewSeriesForm activeRevisionId={LIVE} />);
        fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Night ferries' } });
        sent.lose = true;
        await press();
        unmount();
        render(<NewSeriesForm activeRevisionId={LIVE} />);
        await press();
        expect(keys()[1]).toBe(keys()[0]);
        fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Night ferries' } });
        await press();
        expect(keys()[2]).not.toBe(keys()[0]);
    });

    it('announces a made series with a way to open it, takes focus there, and empties the form', async () => {
        sent.answer = answer('done', 'create', 'Made Night ferries, a draft. Nothing is public until you publish.', { seriesId: 'ser_night-ferries', href: '/curation/series/ser_night-ferries', title: 'Night ferries' });
        render(<NewSeriesForm activeRevisionId={LIVE} />);
        fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Night ferries' } });
        await submit(screen.getByRole('button', { name: 'Make series' }));
        const status = screen.getByRole('status');
        expect(status).toHaveTextContent('Made Night ferries, a draft. Nothing is public until you publish.');
        expect(within(status).getByRole('link', { name: 'Open Night ferries' })).toHaveAttribute('href', '/curation/series/ser_night-ferries');
        expect(status).toHaveFocus();
        expect(screen.getByLabelText('Title')).toHaveValue('');
    });

    /** Presses the button, and answers what comes back when called. */
    async function pressSlowly(name: string) {
        let release = () => undefined as void;
        sent.hold = new Promise<void>((resolve) => {
            release = resolve;
        });
        await submit(screen.getByRole('button', { name }));
        return () => act(async () => release());
    }

    it('leaves what is typed for the next one while the last is being made, and the typing (m-436)', async () => {
        const { unmount } = render(<NewSeriesForm activeRevisionId={LIVE} />);
        const title = screen.getByLabelText('Title');
        const slug = screen.getByLabelText(/Web address/);
        fireEvent.change(title, { target: { value: 'Night ferries' } });
        fireEvent.change(slug, { target: { value: 'ferries' } });
        const answered = await pressSlowly('Make series');
        title.focus();
        fireEvent.change(title, { target: { value: 'Salt ro' } });
        await answered();
        expect(title).toHaveValue('Salt ro');
        expect(title).toHaveFocus();
        expect(slug).toHaveValue('');
        expect(screen.getByRole('status')).toHaveTextContent('Done.');
        unmount();
        render(<NewSeriesForm activeRevisionId={LIVE} />);
        expect(screen.getByLabelText('Title')).toHaveValue('Salt ro');
    });

    it("changes no visibility while a save is out, as it changes no word (m-436)", async () => {
        render(<SeriesEditForm activeRevisionId={LIVE} detail={detail()} />);
        fireEvent.click(screen.getByRole('radio', { name: /Hidden/ }));
        const answered = await pressSlowly('Save');
        expect(screen.getByRole('radiogroup', { name: 'Visibility' })).toHaveAttribute('aria-readonly', 'true');
        fireEvent.click(screen.getByRole('radio', { name: /Draft/ }));
        expect(screen.getByRole('radio', { name: /Hidden/ })).toBeChecked();
        await answered();
        fireEvent.click(screen.getByRole('radio', { name: /Draft/ }));
        expect(screen.getByRole('radio', { name: /Draft/ })).toBeChecked();
    });

    it('shows a refusal by the field it is about, marks the field, and moves focus to it', async () => {
        sent.answer = answer('invalid', 'create', 'Another series has that web address already. Choose another. Nothing was written.', { field: 'slug', seriesId: null });
        render(<NewSeriesForm activeRevisionId={LIVE} />);
        fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Night ferries' } });
        fireEvent.change(screen.getByLabelText(/Web address/), { target: { value: 'harbor' } });
        await submit(screen.getByRole('button', { name: 'Make series' }));
        const slug = screen.getByLabelText(/Web address/);
        expect(slug).toHaveAttribute('aria-invalid', 'true');
        expect(slug).toHaveAccessibleDescription(/Another series has that web address already/);
        expect(slug).toHaveFocus();
        // What the curator typed stays, so the fix is one change.
        expect(slug).toHaveValue('harbor');
        expect(screen.getByLabelText('Title')).toHaveValue('Night ferries');
    });

    it('announces a busy answer in its region, and focuses it', async () => {
        sent.answer = answer('busy', 'create', 'Another change is being written right now, so nothing was written. Try again in a moment.', { seriesId: null });
        render(<NewSeriesForm activeRevisionId={LIVE} />);
        fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Night ferries' } });
        await submit(screen.getByRole('button', { name: 'Make series' }));
        const status = screen.getByRole('status');
        expect(status.querySelector('[data-state="busy"]')).toHaveTextContent('Try again in a moment.');
        expect(status).toHaveFocus();
    });

    it("keeps the button focusable and says it can't act while the action is out", async () => {
        let release = () => undefined as void;
        sent.hold = new Promise<void>((resolve) => {
            release = resolve;
        });
        render(<NewSeriesForm activeRevisionId={LIVE} />);
        fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Night ferries' } });
        const button = screen.getByRole('button', { name: 'Make series' });
        button.focus();
        await submit(button);
        expect(button).toHaveAttribute('aria-disabled', 'true');
        expect(button).not.toBeDisabled();
        expect(button).toHaveFocus();
        // A second press while it's out sends nothing more.
        await submit(button);
        expect(sent.forms).toHaveLength(1);
        await act(async () => release());
        expect(button).not.toHaveAttribute('aria-disabled');
    });
});

describe("a series' page", () => {
    it('opens on what the series holds, and sends every field with the version the page showed', async () => {
        render(<SeriesEditForm activeRevisionId={LIVE} detail={detail()} />);
        expect(screen.getByLabelText('Title')).toHaveValue('Harbor');
        expect(screen.getByLabelText('Statement')).toHaveValue('The harbor before the ferries.\n\nA second paragraph.');
        expect(screen.getByLabelText('Short statement')).toHaveValue('The harbor before the ferries.');
        const visibility = screen.getByRole('radiogroup', { name: 'Visibility' });
        expect(within(visibility).getAllByRole('radio').map((radio) => (radio as HTMLInputElement).value)).toEqual(['published', 'draft', 'hidden']);
        expect(within(visibility).getByRole('radio', { name: /Published/ })).toBeChecked();
        fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Harbor at first light' } });
        fireEvent.click(within(visibility).getByRole('radio', { name: /Hidden/ }));
        await submit(screen.getByRole('button', { name: 'Save' }));
        expect(sent.forms).toEqual([
            {
                action: 'edit',
                fields: { seriesId: 'ser_harbor', version: '4', base: LIVE, title: 'Harbor at first light', statement: 'The harbor before the ferries.\n\nA second paragraph.', shortStatement: 'The harbor before the ferries.', visibility: 'hidden' },
            },
        ]);
        // Nothing the 2b ordering owns, nor the photographs or the carry-over marker, is a field here.
        for (const name of ['photoIds', 'cover', 'chapters', 'openingPhotoId', 'carryOver', 'slug']) expect(document.querySelector(`[name="${name}"]`), name).toBeNull();
    });

    it("leaves each field's limit to the server, which counts code points, and labels each one", () => {
        render(<SeriesEditForm activeRevisionId={LIVE} detail={detail()} />);
        for (const label of ['Title', 'Statement', 'Short statement']) expect(screen.getByLabelText(label), label).not.toHaveAttribute('maxLength');
        expect(screen.getByLabelText('Short statement')).toHaveAccessibleDescription(/Work/);
    });

    it('sends no live revision for a draft that was never published', async () => {
        render(<SeriesEditForm activeRevisionId={null} detail={detail()} />);
        await submit(screen.getByRole('button', { name: 'Save' }));
        expect(sent.forms[0].fields.base).toBe('none');
    });

    it('says what a series set to Published still needs, each with where it is given, as it is typed', () => {
        render(<SeriesEditForm activeRevisionId={LIVE} detail={detail({ visibility: 'draft', shortStatement: '', hasCover: false, inWorkOrder: false })} />);
        const needs = () => screen.queryByRole('group', { name: 'Before it can publish, this series needs:' });
        expect(needs()).toBeNull();
        fireEvent.click(screen.getByRole('radio', { name: /Published/ }));
        const links = () => within(needs()!).getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')]);
        expect(links()).toEqual([['A short statement', '#series-short-statement'], ['A cover', '#cover-heading'], ['A place on Work', '/curation/series#put-on-work-heading']]);
        expect(screen.getByRole('radio', { name: /Published/ })).toHaveAccessibleDescription(/this series needs: A short statement/);
        fireEvent.change(screen.getByLabelText('Short statement'), { target: { value: 'The harbor.' } });
        expect(links()).toHaveLength(2);
    });

    it('needs nothing more once it has it all, nor Gallery both statements, as carried over, until one is written', () => {
        expect(publishNeeds(detail())).toEqual([]);
        const gallery = detail({ carriedOver: true, statement: '', shortStatement: ' ' });
        expect(publishNeeds(gallery)).toEqual([]);
        expect(publishNeeds({ ...gallery, statement: 'Words.' }).map(({ label }) => label)).toEqual(['A short statement']);
        expect(publishNeeds(detail({ title: '', statement: '', shortStatement: '', photoCount: 0, hasCover: false, inWorkOrder: false })).map(({ label }) => label)).toEqual(['A title', 'A statement', 'A short statement', 'Photographs', 'A cover', 'A place on Work']);
        const waiting = (count: number) => publishNeeds(detail({ undescribed: Array.from({ length: count }, (_, at) => `ph_${at}`) }));
        expect(waiting(3)).toEqual([{ label: 'A description for 3 photographs', href: `/curation/series/${detail().id}?describe=1` }]);
        expect(waiting(1)[0].label).toBe('A description for 1 photograph');
        // One published series holds a photograph, which a publish would refuse it for (gc-9).
        const shared = (count: number) => publishNeeds(detail({ shared: [{ title: 'Winter Lights', count, first: 'ph_first' }] }));
        expect(shared(1)).toEqual([{ label: '1 photograph taken out of here or Winter Lights, since both hold it', href: '#row-ph_first' }]);
        expect(shared(2)[0].label).toBe('2 photographs taken out of here or Winter Lights, since both hold them');
    });

    it('announces a refused visibility on the chosen radio, and moves focus to it', async () => {
        sent.answer = answer('invalid', 'edit', 'Choose Published, Draft or Hidden. Nothing was written.', { field: 'visibility' });
        render(<SeriesEditForm activeRevisionId={LIVE} detail={detail({ visibility: 'hidden' })} />);
        await submit(screen.getByRole('button', { name: 'Save' }));
        const chosen = screen.getByRole('radio', { name: /Hidden/ });
        expect(chosen).toHaveFocus();
        expect(chosen).toHaveAccessibleDescription(/Choose Published, Draft or Hidden/);
        expect(screen.getByRole('radiogroup', { name: 'Visibility' })).toHaveAttribute('aria-invalid', 'true');
    });

    it("says a carried-over series is one, and what a statement does to that", () => {
        render(<SeriesEditForm activeRevisionId={LIVE} detail={detail({ title: 'Gallery', carriedOver: true, statement: '', shortStatement: '' })} />);
        expect(screen.getByText(/carried over from the legacy Gallery/)).toBeInTheDocument();
    });

    it('answers a stale form with a way to refresh, and focuses the answer', async () => {
        sent.answer = answer('stale', 'edit', 'This series changed since the page loaded, so nothing was written. Refresh to see what it holds now, and edit it again.');
        render(<SeriesEditForm activeRevisionId={LIVE} detail={detail()} />);
        await submit(screen.getByRole('button', { name: 'Save' }));
        const status = screen.getByRole('status');
        expect(status.querySelector('[data-state="stale"]')).toHaveTextContent('This series changed since the page loaded');
        expect(within(status).getByRole('link', { name: 'Refresh' })).toHaveAttribute('href', '/curation/series/ser_harbor');
        expect(status).toHaveFocus();
    });

    it('shows a refused field by the field, and moves focus to it', async () => {
        sent.answer = answer('invalid', 'edit', "The short statement has a line break, which it can't hold. Nothing was written.", { field: 'shortStatement' });
        render(<SeriesEditForm activeRevisionId={LIVE} detail={detail()} />);
        await submit(screen.getByRole('button', { name: 'Save' }));
        const field = screen.getByLabelText('Short statement');
        expect(field).toHaveAttribute('aria-invalid', 'true');
        expect(field).toHaveAccessibleDescription(/has a line break/);
        expect(field).toHaveFocus();
        expect(screen.getByLabelText('Title')).not.toHaveAttribute('aria-invalid');
    });

    it('announces a save, and focuses the answer once the refreshed form is in', async () => {
        sent.answer = answer('done', 'edit', 'Saved to the draft. Nothing is public until you publish.');
        const { rerender } = render(<SeriesEditForm activeRevisionId={LIVE} detail={detail()} />);
        fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Harbor at first light' } });
        await submit(screen.getByRole('button', { name: 'Save' }));
        // The page's refresh brings the next version, which the form opens on.
        rerender(<SeriesEditForm activeRevisionId={LIVE} detail={detail({ version: 5, title: 'Harbor at first light' })} />);
        const status = screen.getByRole('status');
        expect(status).toHaveTextContent('Saved to the draft. Nothing is public until you publish.');
        expect(status).toHaveFocus();
        expect(screen.getByLabelText('Title')).toHaveValue('Harbor at first light');
        expect(document.querySelector('input[name="version"]')).toHaveValue('5');
    });

    it("takes a save's answer away once something more is typed or chosen, but not a refusal (fc-19)", async () => {
        for (const [status, message] of [['done', 'Saved to the draft.'], ['unchanged', 'Nothing was changed.']] as const) {
            sent.answer = answer(status, 'edit', message);
            const { unmount } = render(<SeriesEditForm detail={detail()} activeRevisionId={LIVE} />);
            await submit(screen.getByRole('button', { name: 'Save' }));
            expect(screen.getByText(message)).toBeInTheDocument();
            fireEvent.click(screen.getByRole('radio', { name: /Hidden/ }));
            expect(screen.getByText(NOTE)).toBeInTheDocument();
            expect(screen.queryByText(message)).toBeNull();
            // Back as saved, it isn't said again. The next save says its own.
            fireEvent.click(screen.getByRole('radio', { name: /Published/ }));
            expect(screen.queryByText(message)).toBeNull();
            sent.answer = answer(status, 'edit', message, { serial: 2 });
            await submit(screen.getByRole('button', { name: 'Save' }));
            expect(screen.getByText(message)).toBeInTheDocument();
            unmount();
        }
        sent.answer = answer('stale', 'edit', 'The series moved. Refresh the page.');
        render(<SeriesEditForm detail={detail()} activeRevisionId={LIVE} />);
        await submit(screen.getByRole('button', { name: 'Save' }));
        fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Other' } });
        expect(screen.getByText('The series moved. Refresh the page.')).toBeInTheDocument();
    });

    it('calls nothing unsaved that the server would store as it is, before a save and after one (m-437)', async () => {
        const { rerender } = render(<SeriesEditForm activeRevisionId={LIVE} detail={detail({ title: 'Café' })} />);
        for (const [label, value] of [['Title', ' Cafe\u0301 '], ['Statement', 'The harbor before the ferries.\n\nA second paragraph.\n']]) fireEvent.change(screen.getByLabelText(label), { target: { value } });
        expect(screen.queryByText(NOTE)).toBeNull();
        expect(window.sessionStorage).toHaveLength(0);
        sent.answer = answer('unchanged', 'edit', 'Nothing changed, so there is nothing to save.');
        await submit(screen.getByRole('button', { name: 'Save' }));
        expect(screen.queryByText(NOTE)).toBeNull();
        fireEvent.change(screen.getByLabelText('Statement'), { target: { value: 'New words. ' } });
        expect(screen.getByText(NOTE)).toBeInTheDocument();
        sent.answer = answer('done', 'edit', 'Saved to the draft.', { serial: 2 });
        await submit(screen.getByRole('button', { name: 'Save' }));
        rerender(<SeriesEditForm activeRevisionId={LIVE} detail={detail({ title: 'Café', version: 5, statement: 'New words.' })} />);
        expect(screen.getByLabelText('Statement')).toHaveValue('New words.');
        expect(screen.queryByText(NOTE)).toBeNull();
        expect(window.sessionStorage).toHaveLength(0);
    });

    describe('a chosen visibility (m-386)', () => {
        const radio = (name: RegExp) => screen.getByRole('radio', { name });

        it('is called unsaved, is there again after leaving the page, and goes with the save', async () => {
            const { unmount } = render(<SeriesEditForm activeRevisionId={LIVE} detail={detail({ visibility: 'draft' })} />);
            fireEvent.click(radio(/Hidden/));
            expect(screen.getByText(NOTE)).toBeInTheDocument();
            unmount();
            const { rerender } = render(<SeriesEditForm activeRevisionId={LIVE} detail={detail({ visibility: 'draft' })} />);
            expect(radio(/Hidden/)).toBeChecked();
            expect(screen.getByText(NOTE)).toBeInTheDocument();
            await submit(screen.getByRole('button', { name: 'Save' }));
            expect(sent.forms[0].fields.visibility).toBe('hidden');
            rerender(<SeriesEditForm activeRevisionId={LIVE} detail={detail({ visibility: 'hidden', version: 5 })} />);
            expect(screen.queryByText(NOTE)).toBeNull();
            expect(window.sessionStorage).toHaveLength(0);
        });

        it('stays when the order or the words were changed elsewhere, and going back to the stored one forgets it', () => {
            const { unmount } = render(<SeriesEditForm activeRevisionId={LIVE} detail={detail({ visibility: 'draft' })} />);
            fireEvent.click(radio(/Hidden/));
            unmount();
            render(<SeriesEditForm activeRevisionId={LIVE} detail={detail({ visibility: 'draft', version: 6, title: 'Renamed elsewhere' })} />);
            expect(radio(/Hidden/)).toBeChecked();
            fireEvent.click(radio(/Draft/));
            expect(screen.queryByText(NOTE)).toBeNull();
            expect(window.sessionStorage).toHaveLength(0);
        });

        it('goes at sign-out with the words', () => {
            render(<SeriesEditForm activeRevisionId={LIVE} detail={detail({ visibility: 'draft' })} />);
            fireEvent.click(radio(/Hidden/));
            forgetDrafts();
            expect(window.sessionStorage).toHaveLength(0);
        });
    });

    describe('words typed before the series changed elsewhere (m-385)', () => {
        const newer = detail({ version: 6, title: 'Renamed elsewhere', statement: 'Newer words.' });
        const offer = (field: string) => screen.queryByRole('group', { name: `The ${field} typed before the series changed` });
        const use = (field: string) => submit(screen.getByRole('button', { name: `Use these words: ${field}` }));
        const typed = 'My first line.\n\nMy second.';
        const typedThenChanged = () => {
            const first = render(<SeriesEditForm activeRevisionId={LIVE} detail={detail()} />);
            fireEvent.change(screen.getByLabelText('Statement'), { target: { value: typed } });
            first.unmount();
            return render(<SeriesEditForm activeRevisionId={LIVE} detail={newer} />);
        };

        it('are offered above their own field after Refresh, never put in it, and one press uses them', async () => {
            typedThenChanged();
            expect(screen.getByLabelText('Statement')).toHaveValue('Newer words.');
            expect(offer('statement')).toHaveTextContent('My first line. My second.');
            // Only what was typed: the title was left alone here.
            expect(offer('title')).toBeNull();
            await use('statement');
            expect(screen.getByLabelText('Statement')).toHaveValue(typed);
            expect(screen.getByLabelText('Statement')).toHaveFocus();
            expect(offer('statement')).toBeNull();
            expect(screen.getByText(NOTE)).toBeInTheDocument();
        });

        it('are offered when the page is read again in place too, and stay through a save of something else', async () => {
            const { rerender } = render(<SeriesEditForm activeRevisionId={LIVE} detail={detail()} />);
            fireEvent.change(screen.getByLabelText('Statement'), { target: { value: typed } });
            rerender(<SeriesEditForm activeRevisionId={LIVE} detail={newer} />);
            expect(offer('statement')).not.toBeNull();
            fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Mine' } });
            await submit(screen.getByRole('button', { name: 'Save' }));
            rerender(<SeriesEditForm activeRevisionId={LIVE} detail={{ ...newer, version: 7, title: 'Mine' }} />);
            expect(offer('statement')).not.toBeNull();
            expect(offer('title')).toBeNull();
        });

        it('change places with what is typed there now, and go for good with Discard', async () => {
            const { unmount } = typedThenChanged();
            fireEvent.change(screen.getByLabelText('Statement'), { target: { value: 'Something else.' } });
            await use('statement');
            expect(screen.getByLabelText('Statement')).toHaveValue(typed);
            expect(offer('statement')).toHaveTextContent('Something else.');
            await submit(screen.getByRole('button', { name: 'Discard: statement' }));
            unmount();
            render(<SeriesEditForm activeRevisionId={LIVE} detail={newer} />);
            expect(offer('statement')).toBeNull();
            expect(screen.getByLabelText('Statement')).toHaveValue(typed);
        });

        it('are not offered once the series holds them, as after a save or a lost answer to one', () => {
            const first = render(<SeriesEditForm activeRevisionId={LIVE} detail={detail()} />);
            fireEvent.change(screen.getByLabelText('Statement'), { target: { value: 'Newer words. ' } });
            fireEvent.click(screen.getByRole('radio', { name: /Hidden/ }));
            first.unmount();
            render(<SeriesEditForm activeRevisionId={LIVE} detail={{ ...newer, visibility: 'hidden' }} />);
            expect(screen.queryByRole('group')).toBeNull();
            expect(window.sessionStorage).toHaveLength(0);
        });

        it('leave a chosen visibility to be chosen again, when it too was changed elsewhere', async () => {
            const first = render(<SeriesEditForm activeRevisionId={LIVE} detail={detail({ visibility: 'draft' })} />);
            fireEvent.click(screen.getByRole('radio', { name: /Hidden/ }));
            first.unmount();
            render(<SeriesEditForm activeRevisionId={LIVE} detail={detail({ visibility: 'published', version: 6 })} />);
            expect(screen.getByRole('radio', { name: /Published/ })).toBeChecked();
            expect(screen.getByRole('group', { name: 'The visibility chosen before the series changed' })).toHaveTextContent('Hidden');
            await submit(screen.getByRole('button', { name: 'Choose it again: visibility' }));
            expect(screen.getByRole('radio', { name: /Hidden/ })).toBeChecked();
            expect(screen.getByRole('radio', { name: /Hidden/ })).toHaveFocus();
            expect(screen.queryByRole('group')).toBeNull();
        });
    });
});
