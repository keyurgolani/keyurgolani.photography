import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CAN, EVT, freshPage, itemOf } from './itemHarness';
import { ITEM_CHANGED_EVENT } from '@/lib/curation/inbox-watch';

vi.mock('../actions', async () => (await import('./itemHarness')).doneActions());
const item = itemOf((await import('../ItemActions')).default);

const type = (value: string) => fireEvent.input(screen.getByLabelText('Draft description'), { target: { value } });
const changed = () => act(async () => void window.dispatchEvent(new CustomEvent(ITEM_CHANGED_EVENT, { detail: { id: EVT, version: 3 } })));
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))));
/** The item as another tab approved it, with its own words. */
const approved = (text = 'Theirs.') => item({ version: 4, status: 'approved', group: 'settled', placed: { alt: { kind: 'described', text }, seriesIds: ['ser_kutch'] }, can: { ...CAN, approve: false, edit: false, defer: false, dismiss: false, reopen: true } });
const NOTE = /^Words you typed here and didn’t save are kept in this tab\. Reopen it to use them\.$/;

describe('words typed on an item that changed elsewhere (fc-20)', () => {
    beforeEach(freshPage);
    afterEach(() => vi.restoreAllMocks());

    it('are said to be kept, on the alert and on the settled item, and offered once it is reopened', async () => {
        const { unmount } = render(item());
        type('Mine, unsaved.');
        await changed();
        expect(screen.getByRole('alert')).toHaveTextContent('Your words are kept in this tab.');
        expect(screen.getByRole('alert')).not.toHaveTextContent('copy anything');
        unmount();
        const settled = render(approved());
        expect(screen.getByText(NOTE)).toBeInTheDocument();
        settled.unmount();
        render(item({ version: 5, placed: { alt: { kind: 'described', text: 'Theirs.' }, seriesIds: ['ser_kutch'] } }));
        expect(screen.getByText('Mine, unsaved.')).toBeInTheDocument();
        expect(screen.queryByText(NOTE)).toBeNull();
    });

    it('are to be copied by hand when the browser keeps none', async () => {
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new DOMException('Full', 'QuotaExceededError');
        });
        render(item());
        type('Mine, unsaved.');
        await changed();
        expect(screen.getByRole('alert')).toHaveTextContent('copy anything you want to keep before you refresh');
    });

    it('are counted as they are typed under the alert, and none is claimed where there are none', async () => {
        render(item());
        await changed();
        expect(screen.getByRole('alert')).not.toHaveTextContent(/kept|copy/);
        type('Typed since.');
        await settle();
        expect(screen.getByRole('alert')).toHaveTextContent('Your words are kept in this tab.');
        // A browser sends both for a list; jsdom sends the one it's asked for.
        fireEvent.change(screen.getByLabelText('Series'), { target: { value: 'ser_monsoon' } });
        fireEvent.input(screen.getByLabelText('Series'));
        await settle();
        expect(screen.getByRole('alert')).toHaveTextContent('You may have to pick the series or position again.');
    });

    it('are not mentioned on an item that was approved with them', async () => {
        const { unmount } = render(item());
        type('Mine, and saved.');
        unmount();
        render(approved('Mine, and saved.'));
        await settle();
        expect(screen.queryByText(NOTE)).toBeNull();
    });
});
