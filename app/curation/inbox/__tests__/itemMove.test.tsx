import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxDetail } from '@/lib/curation/inbox-view';
import { freshPage, itemOf, press, sent } from './itemHarness';

vi.mock('../actions', async () => (await import('./itemHarness')).doneActions());
const item = itemOf((await import('../ItemActions')).default);

beforeEach(freshPage);

describe('a reopened photograph put in another series (m-377)', () => {
    const inKutch = { placed: { alt: null, seriesIds: ['ser_kutch'] }, decisions: [{ action: 'approve' }] } as unknown as Partial<InboxDetail>;

    it('says it moves before the press, and sends the series it leaves', async () => {
        render(item(inKutch));
        expect(screen.queryByText(/^Approving moves it/)).toBeNull();
        fireEvent.change(screen.getByLabelText('Suggested series'), { target: { value: 'ser_monsoon' } });
        expect(screen.getByText('Approving moves it from Kutch to Monsoon.')).toBeInTheDocument();
        await press('Approve into draft');
        expect(sent[0].form.get('series')).toBe('ser_monsoon');
        expect(sent[0].form.get('moveFrom')).toBe('ser_kutch');
    });

    it('sends no such thing while it stays where it is', async () => {
        render(item(inKutch));
        await press('Approve into draft');
        expect(sent[0].form.has('moveFrom')).toBe(false);
    });

    it('offers the last series as a move, not as a second place', () => {
        window.sessionStorage.setItem('curation-inbox:last-series', '"ser_monsoon"');
        render(item(inKutch));
        expect(screen.getByRole('button', { name: 'Move it to Monsoon' })).toBeInTheDocument();
    });
});
