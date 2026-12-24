import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxBulkState, InboxDetail } from '@/lib/curation/inbox-view';
import { EVT, freshPage, itemOf, press } from './itemHarness';

const bulk = vi.hoisted(() => ({ sent: [] as FormData[] }));
vi.mock('../actions', async () => ({
    ...(await import('./itemHarness')).doneActions(),
    bulkItems: async (_previous: InboxBulkState, form: FormData): Promise<InboxBulkState> => {
        bulk.sent.push(form);
        const results = form.getAll('items').map((value) => ({ eventId: String(value).split(':')[0], status: 'done' as const, message: 'It has no description yet.', note: true }));
        return { status: 'done', kind: 'unassigned', message: `Approved ${results.length}.`, results, serial: bulk.sent.length } as unknown as InboxBulkState;
    },
}));
const item = itemOf((await import('../ItemActions')).default);
const { default: BulkActions, PickBox } = await import('../BulkActions');
const { forgetDrafts, itemBasis, olderWords, rememberDraft, rememberedDraft, setAside } = await import('../journey');

beforeEach(() => {
    freshPage();
    bulk.sent = [];
});

const description = () => screen.getByLabelText('Draft description');
const type = (text: string) => fireEvent.change(description(), { target: { value: text } });
const offer = () => screen.queryByRole('group', { name: 'Typed before the item changed' });
const EVT2 = `evt_${'2'.padStart(24, '0')}`;

describe('Leave unassigned on rows with words typed and not saved (m-412)', () => {
    const row = (id: string, label: string) => ({ [id]: { label, href: `/curation/inbox?item=${id}#item` } });
    const list = (rows: Record<string, { label: string; href: string }>) => (
        <>
            <BulkActions base={null} rows={rows} canDefer canUnassign series={[]} firstPick={null} />
            {Object.keys(rows).map((id) => <PickBox key={id} id={`pick-${id}`} value={`${id}:3`} />)}
        </>
    );
    const both = { ...row(EVT, 'DSC_1.jpg'), ...row(EVT2, 'DSC_2.jpg') };
    const tick = (id: string) => fireEvent.click(document.getElementById(`pick-${id}`)!);
    const summary = () => screen.getByRole('region', { name: '1 item was left as it is' });

    it('leaves them out, says why, and calls the approved one by its name once it has left the list', async () => {
        rememberDraft(EVT, itemBasis(3, null), { description: 'Boats on sand.', decorative: 'off' });
        const { rerender } = render(list(both));
        tick(EVT);
        tick(EVT2);
        await press('Leave unassigned: selected rows');
        expect(bulk.sent[0].getAll('items')).toEqual([`${EVT2}:3`]);
        rerender(list(row(EVT, 'DSC_1.jpg')));
        expect(summary()).toHaveTextContent("DSC_1.jpg: It has words you haven't saved. Open it first.");
        expect(within(screen.getByRole('status', { name: 'Bulk answer' })).getByRole('link', { name: 'DSC_2.jpg' })).toBeInTheDocument();
        expect(rememberedDraft(EVT, itemBasis(3, null))).toMatchObject({ description: 'Boats on sand.' });
    });

    it('sends nothing when every ticked row holds words, and takes focus to the reason', async () => {
        rememberDraft(EVT, itemBasis(3, null), { description: 'Boats on sand.', decorative: 'off' });
        render(list(both));
        tick(EVT);
        await press('Leave unassigned: selected rows');
        expect(bulk.sent).toHaveLength(0);
        expect(summary()).toHaveFocus();
    });

    it('sends every row to Decide later, which keeps the words', async () => {
        rememberDraft(EVT, itemBasis(3, null), { description: 'Boats on sand.', decorative: 'off' });
        render(list(both));
        tick(EVT);
        await press('Decide later on selected');
        expect(bulk.sent[0].getAll('items')).toEqual([`${EVT}:3`]);
        expect(rememberedDraft(EVT, itemBasis(4, null))).toMatchObject({ description: 'Boats on sand.' });
    });
});

describe('words typed before the item changed (m-412)', () => {
    const newer = { version: 5, edits: { description: { kind: 'described', text: 'Newer words.' }, editedAt: '', editedBy: '' } } as unknown as Partial<InboxDetail>;
    const typedThenChanged = () => {
        const first = render(item());
        type('Boats on sand.');
        first.unmount();
        return render(item(newer));
    };

    it('are shown above the field, never put in it, and one press uses them', async () => {
        typedThenChanged();
        expect(description()).toHaveValue('Newer words.');
        expect(offer()).toHaveTextContent('Boats on sand.');
        await press('Use these words');
        expect(description()).toHaveValue('Boats on sand.');
        expect(description()).toHaveFocus();
        expect(offer()).toBeNull();
        expect(screen.getByText('Not saved yet. Kept in this tab.')).toBeInTheDocument();
    });

    it('survive typing something else and leaving, and go with Discard', async () => {
        const second = typedThenChanged();
        type('Something else.');
        second.unmount();
        const third = render(item(newer));
        expect(description()).toHaveValue('Something else.');
        expect(offer()).toHaveTextContent('Boats on sand.');
        await press('Discard');
        third.unmount();
        render(item(newer));
        expect(offer()).toBeNull();
        expect(description()).toHaveValue('Something else.');
    });

    it('change places with what is typed there now, so neither is lost', async () => {
        typedThenChanged();
        type('Something else.');
        await press('Use these words');
        expect(description()).toHaveValue('Boats on sand.');
        expect(offer()).toHaveTextContent('Something else.');
    });

    it('are not offered when they are what was saved, as after a lost answer', () => {
        const first = render(item());
        type('Newer words.');
        first.unmount();
        render(item(newer));
        expect(offer()).toBeNull();
        expect(window.sessionStorage).toHaveLength(0);
    });

    it('are kept for every text field a form names, and all go at sign-out', () => {
        rememberDraft('ser_harbor', 'old', { title: 'Harbour', statement: 'Before the ferries.', slug: '' });
        setAside('ser_harbor', 'new', ['title', 'statement', 'slug']);
        expect(olderWords('ser_harbor', 'title')).toEqual(['Harbour']);
        expect(olderWords('ser_harbor', 'statement')).toEqual(['Before the ferries.']);
        expect(olderWords('ser_harbor', 'slug')).toEqual([]);
        expect(rememberedDraft('ser_harbor', 'old')).toBeNull();
        forgetDrafts();
        expect(window.sessionStorage).toHaveLength(0);
    });
});

describe('words saved on the item before the photograph’s own changed (rc-2)', () => {
    const now = { version: 6, placed: { alt: { kind: 'described', text: 'Newest words.' }, title: 'Newest title', seriesIds: [] } };
    const page = (outdated: InboxDetail['outdated']) => item({ ...now, outdated } as Partial<InboxDetail>);

    it('are offered above the newer ones, and one press uses them', async () => {
        render(page({ description: { kind: 'described', text: 'Saved words.' } }));
        expect(description()).toHaveValue('Newest words.');
        expect(screen.getByRole('group', { name: 'Typed before the photograph changed' })).toHaveTextContent('Saved words.');
        await press('Use these words');
        expect(description()).toHaveValue('Saved words.');
        expect(screen.queryByRole('group', { name: 'Typed before the photograph changed' })).toBeNull();
    });

    it('are not offered again on the way back once they are in the field', async () => {
        const first = render(page({ title: 'Saved title' }));
        await press('Use these words: title');
        first.unmount();
        render(page({ title: 'Saved title' }));
        expect(screen.getByRole('textbox', { name: 'Title (optional)' })).toHaveValue('Saved title');
        expect(screen.queryByRole('group', { name: /before the photograph changed/ })).toBeNull();
    });

    it('are not offered again in this tab once discarded, while other words saved later are', async () => {
        const first = render(page({ description: { kind: 'described', text: 'Saved words.' } }));
        await press('Discard');
        first.unmount();
        const second = render(page({ description: { kind: 'described', text: 'Saved words.' } }));
        expect(screen.queryByRole('group', { name: /before the photograph changed/ })).toBeNull();
        second.unmount();
        render(page({ description: { kind: 'described', text: 'Other words.' } }));
        expect(screen.getByRole('group', { name: 'Typed before the photograph changed' })).toHaveTextContent('Other words.');
    });

    it('are said in a line when they were the decorative box or an emptied field', () => {
        render(page({ title: null, description: { kind: 'decorative' } }));
        expect(screen.getByText(/^You cleared the title on this item before/)).toBeInTheDocument();
        expect(screen.getByText(/^You saved this item as decorative before/)).toBeInTheDocument();
    });
});
