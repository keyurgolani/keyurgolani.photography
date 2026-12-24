import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxActionState, InboxDetail, SeriesOption } from '@/lib/curation/inbox-view';
import type { SeriesDetail } from '@/lib/curation/series-view';

// What was typed and not saved yet, kept in this tab: put back on the same record, never over a newer one, and gone
// once it's saved or the curator signs out.

vi.mock('../actions', () => {
    const make = (action: string) => async (_previous: InboxActionState, form: FormData) => ({ status: 'done', action, eventId: String(form.get('eventId')), message: 'Done.', serial: 1 });
    return Object.fromEntries(['approve', 'edit', 'defer', 'dismiss', 'retry', 'reopen', 'confirm', 'bind', 'archive', 'restore', 'release', 'resolve'].map((name) => [`${name}Item`, make(name)]));
});
vi.mock('../../series/actions', () => ({ saveSeries: async () => ({ status: 'done', action: 'edit', seriesId: 'ser_harbor', message: 'Saved.', serial: 1 }) }));

const { default: ItemActions } = await import('../ItemActions');
const { default: SeriesEditForm } = await import('../../series/SeriesEditForm');
const { carryDraft, forgetDrafts, itemBasis, navigation, rememberDraft, rememberedDraft } = await import('../journey');

const EVT = `evt_${'1'.padStart(24, '0')}`;
const P = (n: number) => `ph_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOTE = 'Not saved yet. Kept in this tab.';
const SERIES = [
    { id: 'ser_harbor', label: 'Harbor', visibility: 'published', members: [{ photoId: P(1), shortId: 'ph_1' }] },
    { id: 'ser_draft', label: 'Draft series', visibility: 'draft', members: [] },
] as unknown as SeriesOption[];

const detail = (overrides: Partial<InboxDetail> = {}) =>
    ({
        id: EVT, version: 3, type: 'new', status: 'open', group: 'judgment', title: 'Uncurated photograph', photoId: P(9), shortId: 'ph_9', sourcePath: 'trips/harbor-1.jpg',
        suggestions: { series: null, placement: null }, edits: null, placed: null, lastApprovedSeries: null, decisions: [], linkedFiles: [], suggestedFiles: [], arrivalPaths: [], restores: null, release: false,
        replacement: null, primaryUnavailable: null, confirmUnavailable: null,
        can: { approve: true, edit: true, defer: true, dismiss: true, retry: false, reopen: false, confirm: false, bind: false, archive: false },
        ...overrides,
    }) as unknown as InboxDetail;

const item = (overrides: Partial<InboxDetail> = {}) => {
    const shown = detail(overrides);
    return <ItemActions key={shown.id} detail={shown} order={[EVT]} open={[]} activeRevisionId={null} series={SERIES} seriesProblem={null} note={null} />;
};
const description = () => screen.getByLabelText('Draft description');
const type = (text: string) => fireEvent.change(description(), { target: { value: text } });
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })));

beforeEach(() => {
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    window.scrollTo = (() => undefined) as typeof window.scrollTo;
});

describe('the series the last approval went to', () => {
    const offer = () => screen.queryByRole('button', { name: 'Put it in Harbor too' });
    const approve = async () => {
        const move = vi.spyOn(navigation, 'replace').mockImplementation(() => undefined);
        const { rerender, unmount } = render(item());
        fireEvent.change(screen.getByLabelText('Suggested series'), { target: { value: 'ser_harbor' } });
        expect(offer()).toBeNull();
        await press('Approve into draft');
        rerender(item({ version: 4 }));
        expect(move).toHaveBeenCalled();
        move.mockRestore();
        unmount();
    };

    it('is offered on the next photograph, and one press chooses it, with focus on the list', async () => {
        await approve();
        const { container } = render(item({ id: `evt_${'2'.padStart(24, '0')}` }));
        // Offered, never chosen for the curator.
        expect(screen.getByLabelText('Suggested series')).not.toHaveValue('ser_harbor');
        await press('Put it in Harbor too');
        expect(screen.getByLabelText('Suggested series')).toHaveValue('ser_harbor');
        expect(screen.getByLabelText('Suggested series')).toHaveFocus();
        expect(container.querySelector('input[name="series"]')).toHaveValue('ser_harbor');
        expect(offer()).toBeNull();
    });

    it('is not offered before any approval, nor for a series the page no longer has', () => {
        const { unmount } = render(item());
        expect(offer()).toBeNull();
        unmount();
        window.sessionStorage.setItem('curation-inbox:last-series', '"ser_gone"');
        render(item());
        expect(screen.queryByRole('button', { name: /^Put it in/ })).toBeNull();
    });
});

describe('an item left before Save edits', () => {
    it('has what was typed and chosen when it is opened again, and says so', () => {
        const { unmount } = render(item());
        expect(screen.queryByText(NOTE)).toBeNull();
        type('Three boats rest on wet sand.');
        fireEvent.change(screen.getByLabelText('Suggested series'), { target: { value: 'ser_harbor' } });
        fireEvent.change(screen.getByLabelText('Proposed sequence position'), { target: { value: 'start' } });
        expect(screen.getByText(NOTE)).toBeInTheDocument();
        unmount();
        const { container } = render(item());
        expect(description()).toHaveValue('Three boats rest on wet sand.');
        expect(screen.getByLabelText('Suggested series')).toHaveValue('ser_harbor');
        // The form sends them as if they had just been chosen.
        expect(container.querySelector('input[name="seriesTouched"]')).toHaveValue('1');
        expect(container.querySelector('input[name="placement"]')).toHaveValue('start');
        expect(screen.getByText(NOTE)).toBeInTheDocument();
    });

    it('keeps nothing once the field is back to what is stored', () => {
        render(item());
        type('Three boats');
        type('');
        expect(screen.queryByText(NOTE)).toBeNull();
        expect(window.sessionStorage).toHaveLength(0);
    });

    it('never puts old typing over an item that changed since', () => {
        const { unmount } = render(item());
        type('Old words');
        unmount();
        render(item({ version: 4, edits: { description: { kind: 'described', text: 'Newer words' }, editedAt: '', editedBy: '' } }));
        expect(description()).toHaveValue('Newer words');
        expect(screen.queryByText(NOTE)).toBeNull();
    });

    it('never puts it over a description saved elsewhere, though the item itself is at the same version', () => {
        const { unmount } = render(item());
        type('Old words');
        unmount();
        render(item({ placed: { alt: { kind: 'described', text: 'Newer words' }, seriesIds: [] } as unknown as InboxDetail['placed'] }));
        expect(description()).toHaveValue('Newer words');
    });

    it('leaves a position with the series it was chosen in', () => {
        rememberDraft(EVT, itemBasis(3, null), { description: '', decorative: 'off', series: 'ser_gone', placement: 'start' });
        render(item({ suggestions: { series: { value: 'ser_harbor', confidence: 'high', producedBy: 'folder', evidence: [] }, placement: null } as unknown as InboxDetail['suggestions'] }));
        expect(screen.getByLabelText('Suggested series')).toHaveValue('ser_harbor');
        expect(screen.getByLabelText('Proposed sequence position')).toHaveValue('end');
    });

    it('says so when the browser will not keep it', () => {
        const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new DOMException('full', 'QuotaExceededError');
        });
        try {
            render(item());
            type('Boats');
            expect(screen.getByText(/can’t keep it/)).toBeInTheDocument();
            expect(screen.queryByText(NOTE)).toBeNull();
        } finally {
            full.mockRestore();
        }
    });

    it('leaves out a series the page no longer offers', () => {
        rememberDraft(EVT, itemBasis(3, null), { description: 'Boats', decorative: 'off', series: 'ser_gone', placement: `after:${P(1)}` });
        render(item());
        expect(description()).toHaveValue('Boats');
        expect(screen.getByLabelText('Suggested series')).toHaveValue('');
    });

    it('forgets it once Save edits is done', async () => {
        render(item());
        type('Boats');
        await press('Save edits');
        expect(window.sessionStorage).toHaveLength(0);
    });

    it('keeps it through Decide later, which saves none of it', async () => {
        const replace = vi.spyOn(navigation, 'replace').mockImplementation(() => undefined);
        try {
            const { rerender } = render(item());
            type('Boats');
            await press('Decide later');
            await act(async () => rerender(item({ version: 4, status: 'deferred' })));
            expect(replace).toHaveBeenCalledTimes(1);
            expect(rememberedDraft(EVT, itemBasis(4, null))).toMatchObject({ description: 'Boats' });
        } finally {
            replace.mockRestore();
        }
    });
});

describe('a series left before Save', () => {
    const series = (overrides: Partial<SeriesDetail> = {}) => {
        const shown = { id: 'ser_harbor', version: 4, title: 'Harbor', slug: 'harbor', statement: 'Before the ferries.', shortStatement: 'Before.', visibility: 'published', photoCount: 1, carriedOver: false, inWorkOrder: true, hasCover: true, ...overrides } as SeriesDetail;
        return <SeriesEditForm detail={shown} activeRevisionId={null} />;
    };

    it('has the statement again, a change to its order in between or not, but not over a newer one', () => {
        const first = render(series());
        fireEvent.change(screen.getByLabelText('Statement'), { target: { value: 'The harbour in winter.' } });
        first.unmount();
        const second = render(series({ version: 5 }));
        expect(screen.getByLabelText('Statement')).toHaveValue('The harbour in winter.');
        expect(screen.getByText(NOTE)).toBeInTheDocument();
        second.unmount();
        render(series({ version: 6, statement: 'Saved elsewhere.' }));
        expect(screen.getByLabelText('Statement')).toHaveValue('Saved elsewhere.');
        expect(screen.queryByText(NOTE)).toBeNull();
    });

    it('has it again though its visibility changed since', () => {
        const first = render(series());
        fireEvent.change(screen.getByLabelText('Statement'), { target: { value: 'The harbour in winter.' } });
        first.unmount();
        render(series({ version: 5, visibility: 'draft' as SeriesDetail['visibility'] }));
        expect(screen.getByLabelText('Statement')).toHaveValue('The harbour in winter.');
    });

    it('is forgotten once Save is done', async () => {
        render(series());
        fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Harbour' } });
        expect(window.sessionStorage).toHaveLength(1);
        await press('Save');
        expect(window.sessionStorage).toHaveLength(0);
    });
});

describe('the kept drafts', () => {
    it('all go at sign-out, and nothing else does', () => {
        rememberDraft(EVT, '3', { description: 'Boats' });
        rememberDraft('ser_harbor', 'x', { title: 'Harbor' });
        window.sessionStorage.setItem('curation-inbox:list-place', '40');
        forgetDrafts();
        expect(Object.keys(window.sessionStorage)).toEqual(['curation-inbox:list-place']);
    });

    it('move on with a deferred item, from the version they were typed over alone', () => {
        rememberDraft(EVT, itemBasis(3, null), { description: 'Boats' });
        carryDraft(EVT, 2, 3);
        expect(rememberedDraft(EVT, itemBasis(3, null))).toEqual({ description: 'Boats' });
        carryDraft(EVT, 3, 4);
        expect(rememberedDraft(EVT, itemBasis(3, null))).toBeNull();
        expect(rememberedDraft(EVT, itemBasis(4, null))).toEqual({ description: 'Boats' });
    });

    it('ignore what something else in the tab wrote', () => {
        window.sessionStorage.setItem(`curation-draft:${EVT}`, JSON.stringify({ basis: '3', fields: { description: 7 } }));
        expect(rememberedDraft(EVT, '3')).toBeNull();
        window.sessionStorage.setItem(`curation-draft:${EVT}`, 'not json');
        expect(rememberedDraft(EVT, '3')).toBeNull();
    });
});
