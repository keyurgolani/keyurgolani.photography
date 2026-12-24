import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxBulkState } from '@/lib/curation/inbox-view';
import { freshPage, press } from './itemHarness';

/** What the server does with the next press: null loses its answer. */
let answer: InboxBulkState | null = null;
vi.mock('../actions', () => ({
    bulkItems: async (): Promise<InboxBulkState> => {
        if (answer === null) throw new Error('An unexpected response was received from the server.');
        return answer;
    },
}));
const { default: BulkActions, PickBox } = await import('../BulkActions');

const id = (n: number) => `evt_${String(n).padStart(24, '0')}`;
const STALE = 'This item changed since the page loaded, so nothing was written for it.';
const answerOf = (status: 'refused' | 'partial', message: string, results: ['done' | 'stale' | 'refused', string][], serial = 1) =>
    ({ status, kind: 'unassigned', message, results: results.map(([is, text], index) => ({ eventId: id(index + 1), status: is, message: text })), serial }) as unknown as InboxBulkState;
const box = (n: number) => document.getElementById(`pick-${n}`) as HTMLInputElement;

let version = 0;
describe('a bulk press after one that got no answer (fc-6)', () => {
    beforeEach(() => {
        freshPage();
        // Its own version each time: the records an unanswered press named are kept for the page's life.
        version += 1;
        vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
        const rows = Object.fromEntries([1, 2].map((n) => [id(n), { label: `photo-${n}.jpg`, href: `/curation/inbox?item=${id(n)}` }]));
        render(
            <>
                <BulkActions base={null} rows={rows} canDefer canUnassign series={[]} firstPick={null} />
                {[1, 2].map((n) => <PickBox key={n} id={`pick-${n}`} value={`${id(n)}:${version}`} />)}
            </>,
        );
    });
    afterEach(() => vi.unstubAllGlobals());
    const lose = async (...rows: number[]) => {
        for (const n of rows) fireEvent.click(box(n));
        answer = null;
        await press('Leave unassigned: selected rows');
    };

    it('says once that the earlier press may have gone through, and never that nothing was approved', async () => {
        await lose(1, 2);
        answer = answerOf('refused', 'Nothing was approved.', [['stale', STALE], ['stale', STALE]]);
        await press('Leave unassigned: selected rows');
        expect(screen.queryByText('Nothing was approved.')).toBeNull();
        const summary = screen.getByRole('region', { name: 'Your earlier press may have gone through. Refresh to see.' });
        expect(summary).toHaveFocus();
        expect(within(summary).getAllByRole('listitem').map((row) => row.textContent)).toEqual(['photo-1.jpg', 'photo-2.jpg']);
    });

    it('offers an approval only while a new photograph is ticked, and says why (gc-10)', async () => {
        render(<PickBox id="pick-3" value={`${id(3)}:${version}`} approvable={false} />);
        const approve = () => screen.getByRole('button', { name: 'Leave unassigned: selected rows' });
        fireEvent.click(box(3));
        expect(approve()).toHaveAttribute('aria-disabled', 'true');
        expect(approve()).toHaveAccessibleDescription('Only new photographs are approved, and none is ticked.');
        expect(screen.getByRole('button', { name: 'Decide later on selected' })).not.toHaveAttribute('aria-disabled');
        answer = answerOf('partial', 'Sent.', [['done', '']]);
        await press('Leave unassigned: selected rows');
        expect(screen.queryByText('Sent.')).toBeNull();
        fireEvent.click(box(1));
        expect(approve()).not.toHaveAttribute('aria-disabled');
        await press('Leave unassigned: selected rows');
        expect(screen.getByText('Sent.')).toBeInTheDocument();
    });

    it("keeps each row's own reason where only some are the earlier press's", async () => {
        await lose(1);
        fireEvent.click(box(2));
        answer = answerOf('refused', 'Nothing was approved.', [['stale', STALE], ['refused', 'It is retired.']]);
        await press('Leave unassigned: selected rows');
        expect(screen.queryByText('Nothing was approved.')).toBeNull();
        const summary = screen.getByRole('region', { name: '2 items were left as they are' });
        expect(within(summary).getAllByRole('listitem').map((row) => row.textContent)).toEqual([expect.stringMatching(/^photo-1\.jpg: Your earlier press.*may have been saved/), 'photo-2.jpg: It is retired.']);
    });

    it('still says nothing was approved when the change was someone else’s', async () => {
        fireEvent.click(box(1));
        answer = answerOf('refused', 'Nothing was approved.', [['stale', STALE]]);
        await press('Leave unassigned: selected rows');
        expect(screen.getByText('Nothing was approved.')).toBeInTheDocument();
        expect(screen.getByRole('region', { name: '1 item was left as it is' })).toHaveTextContent(STALE);
    });
});
