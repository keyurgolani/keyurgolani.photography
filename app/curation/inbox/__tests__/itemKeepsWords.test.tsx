import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxDetail } from '@/lib/curation/inbox-view';
import { CAN, freshPage, itemOf, press } from './itemHarness';

vi.mock('../actions', async () => (await import('./itemHarness')).doneActions());
const item = itemOf((await import('../ItemActions')).default);
const { navigation } = await import('../journey');

beforeEach(freshPage);

const description = () => screen.getByLabelText('Draft description');
const type = (text: string) => fireEvent.change(description(), { target: { value: text } });
const closed = (version: number, status: string) => ({ version, status, can: { ...CAN, approve: false, edit: false, defer: false, dismiss: false, reopen: true } }) as unknown as Partial<InboxDetail>;

describe('words typed and not saved, through an action that saves none of them (m-429)', () => {
    it('are still there after Decide later, then Reopen', async () => {
        const move = vi.spyOn(navigation, 'replace').mockImplementation(() => undefined);
        try {
            const first = render(item());
            type('Boats on sand.');
            await press('Decide later');
            first.rerender(item({ version: 4, status: 'deferred', can: { ...CAN, reopen: true } }));
            expect(move).toHaveBeenCalledTimes(1);
            first.unmount();
            const again = render(item({ version: 4, status: 'deferred', can: { ...CAN, reopen: true } }));
            expect(description()).toHaveValue('Boats on sand.');
            await press('Reopen');
            again.rerender(item({ version: 5 }));
            expect(description()).toHaveValue('Boats on sand.');
            expect(screen.getByText('Not saved yet. Kept in this tab.')).toBeInTheDocument();
        } finally {
            move.mockRestore();
        }
    });

    it('are still there after Dismiss, then Reopen', async () => {
        const { rerender } = render(item());
        type('Boats on sand.');
        fireEvent.change(document.getElementById('dismiss-reason')!, { target: { value: 'A test frame.' } });
        await press('Dismiss');
        rerender(item(closed(4, 'dismissed')));
        expect(screen.queryByLabelText('Draft description')).toBeNull();
        await press('Reopen');
        rerender(item({ version: 5 }));
        expect(description()).toHaveValue('Boats on sand.');
    });

    it('are not moved on to a version someone else made since', async () => {
        const { rerender } = render(item({ can: { ...CAN, reopen: true } }));
        type('Boats on sand.');
        await press('Reopen');
        await act(async () => rerender(item({ version: 7 })));
        expect(description()).toHaveValue('');
    });
});
