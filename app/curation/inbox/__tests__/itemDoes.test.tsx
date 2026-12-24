import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxDetail } from '@/lib/curation/inbox-view';
import { CAN, freshPage, itemOf, press } from './itemHarness';

vi.mock('../actions', async () => (await import('./itemHarness')).doneActions());
const item = itemOf((await import('../ItemActions')).default);

beforeEach(freshPage);

describe('the keyboard after a press that takes its own button away', () => {
    const OFF = { ...CAN, approve: false, edit: false, defer: false, dismiss: false };
    const settled = (overrides: Partial<InboxDetail>) => ({ version: 4, group: 'settled' as const, can: { ...OFF, reopen: true }, ...overrides });

    it('goes to the answer after Reopen, whose button is gone', async () => {
        const { rerender } = render(item(settled({ status: 'dismissed', version: 3 })));
        screen.getByRole('button', { name: 'Reopen' }).focus();
        await press('Reopen');
        rerender(item({ version: 4 }));
        expect(screen.queryByRole('button', { name: 'Reopen' })).toBeNull();
        expect(screen.getByText('Done.').closest('[role="status"]')).toHaveFocus();
    });

    it('goes to the answer after Dismiss, whose form is gone', async () => {
        const { rerender } = render(item());
        fireEvent.change(screen.getByRole('textbox', { name: 'Reason' }), { target: { value: 'A duplicate.' } });
        screen.getByRole('button', { name: 'Dismiss' }).focus();
        await press('Dismiss');
        rerender(item(settled({ status: 'dismissed' })));
        expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
        expect(screen.getByText('Done.').closest('[role="status"]')).toHaveFocus();
    });

    it('stays where the curator went meanwhile, and on Save edits, which stays', async () => {
        const { rerender } = render(item());
        const save = screen.getByRole('button', { name: 'Save edits' });
        save.focus();
        await press('Save edits');
        rerender(item({ version: 4 }));
        expect(save).toHaveFocus();
    });
});
