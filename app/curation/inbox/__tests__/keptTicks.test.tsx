import { fireEvent, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxBulkState } from '@/lib/curation/inbox-view';
import { EVT, freshPage, press } from './itemHarness';

vi.mock('../actions', () => ({
    bulkItems: async (_previous: InboxBulkState, form: FormData): Promise<InboxBulkState> => {
        const results = form.getAll('items').map((value) => ({ eventId: String(value).split(':')[0], status: String(value).startsWith(EVT) ? ('done' as const) : ('stale' as const), message: 'It changed.' }));
        return { status: 'partial', kind: 'defer', message: 'Kept 1 of 2.', results, serial: 1 } as unknown as InboxBulkState;
    },
}));
const { default: BulkActions, PickBox } = await import('../BulkActions');
const { forgetDrafts } = await import('../journey');

beforeEach(freshPage);

const EVT2 = `evt_${'2'.padStart(24, '0')}`;
const list = (...values: string[]) => (
    <>
        <BulkActions base={null} rows={{}} canDefer canUnassign series={[]} firstPick={null} />
        {values.map((value) => <PickBox key={value} id={`pick-${value.split(':')[0]}`} value={value} />)}
    </>
);
const box = (id: string) => document.getElementById(`pick-${id}`) as HTMLInputElement;

describe('rows ticked for a bulk action (m-248)', () => {
    it('are ticked again after opening an item and coming back, unless the item changed', () => {
        const first = render(list(`${EVT}:3`, `${EVT2}:1`));
        fireEvent.click(box(EVT));
        fireEvent.click(box(EVT2));
        first.unmount();
        const second = render(list(`${EVT}:3`, `${EVT2}:2`));
        expect([box(EVT).checked, box(EVT2).checked]).toEqual([true, false]);
        fireEvent.click(box(EVT));
        second.unmount();
        render(list(`${EVT}:3`));
        expect(box(EVT).checked).toBe(false);
    });

    it('stay ticked only where the action left the item as it is, and all go at sign-out', async () => {
        const first = render(list(`${EVT}:3`, `${EVT2}:1`));
        fireEvent.click(box(EVT));
        fireEvent.click(box(EVT2));
        await press('Decide later on selected');
        first.unmount();
        const second = render(list(`${EVT}:3`, `${EVT2}:1`));
        expect([box(EVT).checked, box(EVT2).checked]).toEqual([false, true]);
        second.unmount();
        forgetDrafts();
        expect(window.sessionStorage).toHaveLength(0);
    });
});
