import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxBulkState } from '@/lib/curation/inbox-view';
import { CAN, EVT, freshPage, itemOf, press, sent } from './itemHarness';

const bulkSent: FormData[] = [];
vi.mock('../actions', async () => ({
    ...(await import('./itemHarness')).doneActions(),
    bulkItems: async (_previous: InboxBulkState, form: FormData): Promise<InboxBulkState> => {
        bulkSent.push(form);
        const results = form.getAll('items').map((value) => ({ eventId: String(value).split(':')[0], status: 'done' as const, message: 'Done.' }));
        return { status: 'done', kind: 'leaveOut', message: 'Left 1 photograph out on purpose.', results, serial: bulkSent.length };
    },
}));
const item = itemOf((await import('../ItemActions')).default);
const { default: BulkActions, PickBox } = await import('../BulkActions');

beforeEach(() => {
    freshPage();
    bulkSent.length = 0;
});

const approved = { status: 'approved' as const, group: 'settled' as const, can: { ...CAN, approve: false, edit: false, defer: false, dismiss: false, reopen: true } };

describe('leaving an approved photograph out on purpose (r5 cm-leave-out)', () => {
    it("is on the item in no series alone, and its undo in its place once it's left out", async () => {
        const shown = render(item({ ...approved, noSeries: true }));
        expect(screen.queryByRole('button', { name: 'List it again' })).toBeNull();
        screen.getByRole('button', { name: 'Leave out on purpose' }).focus();
        await press('Leave out on purpose');
        expect(sent.map((one) => [one.action, one.form.get('eventId'), one.form.get('version')])).toEqual([['leaveOut', EVT, '3']]);
        shown.rerender(item({ ...approved, leftOut: true }));
        // The focus the first held goes to the answer, never to the button that would undo it.
        expect(screen.getByRole('button', { name: 'List it again' })).not.toHaveFocus();
        await press('List it again');
        expect(sent.at(-1)?.action).toBe('listAgain');
        shown.rerender(item(approved));
        expect(screen.queryByRole('button', { name: /Leave out|List it/ })).toBeNull();
    });

    const EVT2 = `evt_${'2'.padStart(24, '0')}`;
    const list = (first: 'leaveOut' | 'listAgain') => (
        <>
            <BulkActions base={null} rows={{}} canDefer canUnassign series={[]} firstPick={null} />
            <div key={first}>
                <PickBox id="pick-1" value={`${EVT}:3`} takes={first} />
            </div>
            <PickBox id="pick-2" value={`${EVT2}:1`} takes="approve" />
        </>
    );
    const box = (n: number) => document.getElementById(`pick-${n}`) as HTMLInputElement;

    it('offers ticked rows only what one of them can take', () => {
        render(list('leaveOut'));
        fireEvent.click(box(1));
        expect(screen.getByRole('button', { name: 'Leave out on purpose: selected rows' })).toBeVisible();
        expect(screen.queryByRole('button', { name: /Decide later|Leave unassigned|Put in series/ })).toBeNull();
        fireEvent.click(box(2));
        expect(screen.getByRole('button', { name: 'Decide later on selected' })).toBeInTheDocument();
        fireEvent.click(box(1));
        expect(screen.queryByRole('button', { name: /Leave out on purpose/ })).toBeNull();
    });

    it("isn't ticked again in the group it moved to, though its version is the same", async () => {
        const shown = render(list('leaveOut'));
        fireEvent.click(box(1));
        await press('Leave out on purpose: selected rows');
        expect(bulkSent.map((form) => [form.get('intent'), form.getAll('items')])).toEqual([['leaveOut', [`${EVT}:3`]]]);
        shown.rerender(list('listAgain'));
        expect(box(1).checked).toBe(false);
    });
});
