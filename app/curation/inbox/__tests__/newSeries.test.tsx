import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxActionState, InboxBulkState } from '@/lib/curation/inbox-view';
import type { SeriesActionState } from '@/lib/curation/series-view';
import { EVT, freshPage, itemOf, press, sent } from './itemHarness';

/** The forms sent, in order, and what the server does with the next of each: null loses its answer. */
const made: FormData[] = [];
const bulk: FormData[] = [];
let create: Partial<SeriesActionState> | null;
let approve: Partial<InboxActionState> | null;
let bulkAnswer: Partial<InboxBulkState>;
let count = 0;

vi.mock('../../series/actions', () => ({
    createSeries: async (_previous: SeriesActionState, form: FormData) => {
        made.push(form);
        if (create === null) throw new Error('An unexpected response was received from the server.');
        return create;
    },
}));
vi.mock('../actions', async () => ({
    ...(await import('./itemHarness')).doneActions(),
    approveItem: async (_previous: InboxActionState, form: FormData) => {
        sent.push({ action: 'approve', form });
        if (approve === null) throw new Error('An unexpected response was received from the server.');
        return { action: 'approve', eventId: String(form.get('eventId')), serial: sent.length, ...approve };
    },
    bulkItems: async (_previous: InboxBulkState, form: FormData) => {
        bulk.push(form);
        return { kind: 'series', results: [], serial: bulk.length, ...bulkAnswer };
    },
}));
const item = itemOf((await import('../ItemActions')).default);
const { default: BulkActions, PickBox } = await import('../BulkActions');

const series = () => screen.getByLabelText('Series') as HTMLSelectElement;
const title = () => screen.getByLabelText('Title of the new series') as HTMLInputElement;
const choose = (value: string) => {
    fireEvent.change(series(), { target: { value: 'new' } });
    if (value) fireEvent.change(title(), { target: { value } });
};

beforeEach(() => {
    freshPage();
    made.length = 0;
    bulk.length = 0;
    count += 1;
    create = { status: 'done', action: 'create', seriesId: `ser_hampi-${count}`, title: 'Hampi', message: 'Made Hampi, a draft. Nothing is public until you publish.', serial: count };
    approve = { status: 'refused', message: 'Another photograph has this place.' };
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
});

describe('New series… on an item (curator-5)', () => {
    it('makes the series, then approves into it, and never sends the made-up choice', async () => {
        approve = { status: 'done', message: 'Done.' };
        render(item());
        expect([...series().options].at(-1)?.textContent).toBe('New series…');
        choose('Hampi');
        await press('Approve into draft');
        expect(made.map((form) => [form.get('title'), form.get('base')])).toEqual([['Hampi', 'none']]);
        expect(made[0].get('key')).toMatch(/^[0-9a-f]{32}$/);
        expect(sent.map(({ form }) => [form.get('series'), form.has('newSeriesTitle')])).toEqual([[`ser_hampi-${count}`, false]]);
    });

    it('says the series was made when the approval is refused, and the next press uses it', async () => {
        render(item());
        choose('Hampi');
        await press('Approve into draft');
        expect(screen.getAllByText(/^Made Hampi, a draft\. It's chosen in the list now, but the approval didn't finish\. Another photograph has this place\.$/).length).toBeGreaterThan(0);
        expect(series()).toHaveValue(`ser_hampi-${count}`);
        expect(screen.queryByLabelText('Title of the new series')).toBeNull();
        await press('Approve into draft');
        expect(made).toHaveLength(1);
        expect(sent[1].form.get('series')).toBe(`ser_hampi-${count}`);
    });

    it('has it chosen when the approval got no answer at all', async () => {
        approve = null;
        render(item());
        choose('Hampi');
        await press('Approve into draft');
        expect(series()).toHaveValue(`ser_hampi-${count}`);
    });

    it('approves nothing without a title, and says so by the field, keeping the choice', async () => {
        create = { status: 'invalid', action: 'create', seriesId: null, field: 'title', message: 'A new series needs a title. Nothing was written.', serial: count };
        render(item());
        choose('');
        await press('Approve into draft');
        expect(sent).toHaveLength(0);
        expect(title()).toHaveFocus();
        expect(title()).toHaveAccessibleDescription(/^A new series needs a title/);
    });

    it('sends the same key after a lost answer, so no second series is made, and keeps what was typed', async () => {
        create = null;
        const page = render(item());
        choose('Hampi');
        await press('Approve into draft');
        expect(sent).toHaveLength(0);
        page.unmount();
        render(item());
        expect(title()).toHaveValue('Hampi');
        await press('Approve into draft');
        expect(made[1].get('key')).toBe(made[0].get('key'));
    });

    it('makes nothing on Decide later, moves a placed photograph rather than adding it, and says a title is taken', async () => {
        render(item({ placed: { alt: null, seriesIds: ['ser_kutch'] }, decisions: [{ action: 'approve' }] } as never));
        choose('monsoon ');
        expect(title()).toHaveAccessibleDescription('There’s already a series with this title. This makes another.');
        expect(screen.getByText('Approving moves it from Kutch to the new series.')).toBeInTheDocument();
        await press('Decide later');
        expect(made).toHaveLength(0);
        await press('Approve into draft');
        expect(sent.at(-1)?.form.get('moveFrom')).toBe('ser_kutch');
    });
});

describe('New series… for the ticked rows (curator-5)', () => {
    const open = async () => {
        render(
            <>
                <BulkActions base={null} rows={{}} canDefer canUnassign series={[]} firstPick={null} />
                <PickBox id="pick-1" value={`${EVT}:3`} />
            </>,
        );
        fireEvent.click(document.getElementById('pick-1')!);
        await press('Put in series');
        fireEvent.change(screen.getByLabelText('Series for the selected rows'), { target: { value: 'new' } });
        fireEvent.change(title(), { target: { value: 'Hampi' } });
    };

    it('makes it and puts them in it, on Enter in its title too, which never leaves them for later', async () => {
        bulkAnswer = { status: 'refused', message: 'Nothing was approved.' };
        await open();
        const { act } = await import('@testing-library/react');
        await act(async () => void fireEvent.keyDown(title(), { key: 'Enter' }));
        expect(bulk.map((form) => [form.get('intent'), form.get('series'), form.getAll('items')])).toEqual([['series', `ser_hampi-${count}`, [`${EVT}:3`]]]);
        expect(screen.getByText("Made Hampi, a draft. It's chosen in the list now, but the approval didn't finish. Nothing was approved.")).toBeInTheDocument();
        expect(screen.getByLabelText('Series for the selected rows')).toHaveValue(`ser_hampi-${count}`);
    });

    it('sends no rows when the series could not be made', async () => {
        create = { status: 'invalid', action: 'create', seriesId: null, field: 'title', message: 'A new series needs a title. Nothing was written.', serial: count };
        await open();
        await press('Approve selected into this series');
        expect(bulk).toHaveLength(0);
        expect(screen.getByRole('link', { name: 'The title of the new series' })).toHaveAttribute('href', '#bulk-new-series');
    });
});
