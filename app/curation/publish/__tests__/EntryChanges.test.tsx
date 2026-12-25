import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ChangedView } from '@/lib/curation/publish-facts';
import { PublishAnswerContext, type PublishFixes } from '../HistoryContext';
import EntryChanges from '../EntryChanges';

// r5 curator-7 on the live entry: closed until asked, each button named for
// what goes back, a refusal under the button that was pressed. Test values only.

const HASH = 'a'.repeat(64);
const old = { kind: 'series' as const, id: 'ser_monsoon', valueHash: HASH, oldHash: HASH, before: `rev_${HASH}`, live: `rev_${HASH}` };
const changed: ChangedView = {
    items: [
        { key: 'other-1', summary: 'Add Dust to Monsoon at the start' },
        { key: 'old-series-ser_monsoon-statement', summary: 'Monsoon: the statement changes', compare: { type: 'text', before: 'Rain.', after: 'Sun.' }, old: { ...old, field: 'statement', record: 'the statement of Monsoon' } },
        { key: 'old-series-ser_monsoon-cover', summary: 'Monsoon: the cover changes', why: 'The old one is back in the draft. Publish it for visitors to see it.', back: true },
    ],
    more: 1,
};
const show = (over: Partial<PublishFixes> = {}) => {
    const fixes: PublishFixes = { dispatch: vi.fn(), busy: false, refusal: null, guard: vi.fn(), ...over };
    return { fixes, ...render(<PublishAnswerContext.Provider value={{ result: null, pending: false, sent: null, zone: 'UTC', fixes }}><EntryChanges changed={changed} /></PublishAnswerContext.Provider>) };
};

describe('What it changed', () => {
    it('is closed until asked, and lists what can go back before the rest', () => {
        const { container } = show();
        const details = container.querySelector('details') as HTMLDetailsElement;
        expect(details.open).toBe(false);
        expect(details.querySelector('summary')).toHaveTextContent('What it changed');
        details.open = true;
        expect(within(details).getAllByRole('listitem').map((item) => item.querySelector('p')?.textContent)).toEqual(['Monsoon: the statement changes', 'Monsoon: the cover changes', 'Add Dust to Monsoon at the start', 'And 1 more change.']);
        expect(within(details).getByText('Now live')).toBeInTheDocument();
        expect(within(details).getAllByRole('button').map((button) => button.textContent)).toEqual(['Put the old one back: the statement of Monsoon']);
    });

    it('names what goes back for a photograph the revision added to a series', () => {
        const place: ChangedView = { items: [{ key: 'old-photo-ph_1-series', summary: 'Add Dust to Monsoon at the start', old: { ...old, kind: 'photo', id: 'ph_1', field: 'series', record: 'Dust', label: 'Take it out of Monsoon' } }], more: 0 };
        const fixes: PublishFixes = { dispatch: vi.fn(), busy: false, refusal: null, guard: vi.fn() };
        const { container } = render(<PublishAnswerContext.Provider value={{ result: null, pending: false, sent: null, zone: 'UTC', fixes }}><EntryChanges changed={place} /></PublishAnswerContext.Provider>);
        (container.querySelector('details') as HTMLDetailsElement).open = true;
        expect(screen.getByRole('button', { name: 'Take it out of Monsoon: Dust' })).toBeInTheDocument();
    });

    it('says why under the button that was refused, and turns that button off', () => {
        const { container, fixes } = show({ refusal: { rowId: 'old-series-ser_monsoon-statement', text: 'It changed again since the page loaded, so nothing was written.', intent: 'put-old-back', retry: false } });
        (container.querySelector('details') as HTMLDetailsElement).open = true;
        const button = screen.getByRole('button', { name: 'Put the old one back: the statement of Monsoon' });
        expect(button).toHaveAttribute('aria-disabled', 'true');
        expect(button).toHaveAccessibleDescription(expect.stringContaining('It changed again since the page loaded'));
        fireEvent.click(button);
        expect(fixes.guard).not.toHaveBeenCalled();
    });
});
