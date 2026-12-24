import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxDetail } from '@/lib/curation/inbox-view';
import { CAN, freshPage, itemOf, press, sent } from './itemHarness';

vi.mock('../actions', async () => (await import('./itemHarness')).doneActions());
const series = vi.hoisted(() => ({ answer: {} as Record<string, unknown> }));
vi.mock('../../series/actions', () => ({ createSeries: async () => series.answer }));
const item = itemOf((await import('../ItemActions')).default);
const { default: NewSeriesForm } = await import('../../series/NewSeriesForm');
const { forgetDrafts } = await import('../journey');

beforeEach(freshPage);

const NOTE = 'Not saved yet. Kept in this tab.';
const field = (id: string) => document.getElementById(id) as HTMLInputElement;
const type = (id: string, value: string) => fireEvent.change(field(id), { target: { value } });
const missing = { type: 'missing', can: { ...CAN, approve: false, edit: false, bind: true, archive: true }, linkedFiles: [{ id: 'evt_linked', path: 'trips/new.jpg' }] } as unknown as Partial<InboxDetail>;

describe('a reason or a path typed and not sent (m-413)', () => {
    it.each([
        ['dismiss-reason', {}],
        ['archive-reason', missing],
        ['bind-path', missing],
        ['release-reason', { ...missing, release: true }],
    ])('is in %s again when the item is opened again, in sight, and says it is kept', (id, overrides) => {
        const { unmount } = render(item(overrides as Partial<InboxDetail>));
        type(id, 'trips/other.jpg');
        expect(screen.getByText(NOTE)).toBeInTheDocument();
        unmount();
        render(item(overrides as Partial<InboxDetail>));
        expect(field(id)).toHaveValue('trips/other.jpg');
        expect(field(id).closest('details')?.open ?? true).toBe(true);
        expect(screen.getByText(NOTE)).toBeInTheDocument();
        forgetDrafts();
        expect(window.sessionStorage).toHaveLength(0);
    });

    it('chooses the typed file again, so Bind sends the path and not the linked file', async () => {
        const { unmount } = render(item(missing));
        type('bind-path', 'trips/other.jpg');
        unmount();
        render(item(missing));
        await press('Bind');
        expect([sent[0].form.get('bindTo'), sent[0].form.get('path')]).toEqual(['typed', 'trips/other.jpg']);
        expect(window.sessionStorage).toHaveLength(0);
    });

    it('stays through another action, and goes with the dismissal', async () => {
        const { rerender } = render(item({ can: { ...CAN, retry: true } }));
        type('dismiss-reason', 'A test frame.');
        await press('Retry processing');
        rerender(item({ version: 4 }));
        expect(field('dismiss-reason')).toHaveValue('A test frame.');
        await press('Dismiss');
        expect(window.sessionStorage).toHaveLength(0);
    });
});

describe('a required field sent empty', () => {
    it.each([
        ['Dismiss', 'dismiss-reason', {}, 'Dismissing needs a reason.'],
        ['Bind', 'bind-path', { ...missing, linkedFiles: [] }, 'Type the library path of the file that replaces it.'],
    ])('%s says so under the field, and sends nothing', async (name, id, overrides, message) => {
        render(item(overrides as Partial<InboxDetail>));
        await press(name);
        expect(screen.getByText(message)).toHaveAttribute('role', 'alert');
        expect(field(id)).toHaveFocus();
        expect(field(id)).toHaveAttribute('aria-invalid', 'true');
        expect(field(id)).toHaveAccessibleDescription(expect.stringContaining(message));
        expect(sent).toHaveLength(0);
        type(id, 'trips/other.jpg');
        expect(screen.queryByText(message)).toBeNull();
        await press(name);
        expect(sent).toHaveLength(1);
    });
});

describe("a new series' title and address (m-413)", () => {
    const title = () => screen.getByLabelText('Title');
    const slug = () => screen.getByLabelText('Web address (optional)');

    it('are there again after leaving the page, and go once the series is made', async () => {
        const { unmount } = render(<NewSeriesForm activeRevisionId={null} />);
        fireEvent.change(title(), { target: { value: 'Winter harbour' } });
        fireEvent.change(slug(), { target: { value: 'winter' } });
        unmount();
        render(<NewSeriesForm activeRevisionId={null} />);
        expect(title()).toHaveValue('Winter harbour');
        expect(slug()).toHaveValue('winter');
        expect(screen.getByText(NOTE)).toBeInTheDocument();
        series.answer = { status: 'invalid', action: 'create', field: 'title', message: 'Another series has it.', serial: 1 };
        await press('Make series');
        expect(title()).toHaveValue('Winter harbour');
        series.answer = { status: 'done', action: 'create', seriesId: 'ser_winter', message: 'Made.', serial: 2 };
        await press('Make series');
        expect(title()).toHaveValue('');
        expect(screen.queryByText(NOTE)).toBeNull();
        expect(window.sessionStorage).toHaveLength(0);
    });
});
