import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxDetail, SeriesOption } from '@/lib/curation/inbox-view';
import { freshPage, itemOf, P, press, sent, SERIES } from './itemHarness';

vi.mock('../actions', async () => (await import('./itemHarness')).doneActions());
const item = itemOf((await import('../ItemActions')).default);

const member = (n: number, name: string) => ({ photoId: P(n), shortId: `ph_${n}`, name, thumbnailUrl: null });
const KUTCH = SERIES[0] as SeriesOption;
const members = KUTCH.members;

describe('the position of a photograph its series already holds (fc-4)', () => {
    beforeEach(() => {
        freshPage();
        // The item's own photograph, P(9), is second of three.
        KUTCH.members = [member(1, 'Salt'), member(9, 'Dust'), member(2, 'Blue door')];
        return () => void (KUTCH.members = members);
    });
    const reopened = (overrides: Partial<InboxDetail> = {}) => item({ placed: { alt: null, seriesIds: ['ser_kutch'] }, decisions: [{ action: 'approve', at: '', by: '', detail: '' }, { action: 'reopen', at: '', by: '', detail: '' }], ...overrides });
    const position = () => screen.getByLabelText('Position in the series') as HTMLSelectElement;
    const shown = () => position().selectedOptions[0].textContent;

    it('starts on the place it keeps, and sends no position', async () => {
        render(reopened());
        expect(shown()).toBe('Stay at 02');
        expect([...position().options].map((option) => option.textContent)).toEqual(['Stay at 02', 'At the start', 'At the end', 'After 01, Salt', 'After 03, Blue door', 'Choose in sequence editor']);
        await press('Approve into draft');
        expect(sent[0].form.get('placement')).toBeNull();
    });

    it('can be sent to the end, and changed back', async () => {
        render(reopened());
        fireEvent.change(position(), { target: { value: 'end' } });
        await press('Save edits');
        expect(sent[0].form.get('placement')).toBe('end');
        fireEvent.change(position(), { target: { value: 'editor' } });
        const slots = within(screen.getByRole('group', { name: 'Place it in Kutch' }));
        fireEvent.click(slots.getByRole('radio', { name: 'Stay at 02' }));
        expect(slots.getByRole('radio', { name: 'Stay at 02' })).toBeChecked();
        await press('Save edits');
        expect(sent[1].form.get('placement')).toBeNull();
    });

    it('shows a position saved on the item, which an approval moves it to, and the end in a series that has not got it', () => {
        const { unmount } = render(reopened({ edits: { seriesId: 'ser_kutch', placement: 'start', editedAt: '', editedBy: '' } }));
        expect(shown()).toBe('At the start');
        expect([...position().options].map((option) => option.textContent)).not.toContain('Stay at 02');
        unmount();
        render(reopened());
        fireEvent.change(screen.getByLabelText('Series'), { target: { value: 'ser_monsoon' } });
        expect(shown()).toBe('At the end');
    });
});
