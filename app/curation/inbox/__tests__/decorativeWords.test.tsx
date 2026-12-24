import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxDetail } from '@/lib/curation/inbox-view';
import { freshPage, itemOf, press, sent } from './itemHarness';

vi.mock('../actions', async () => (await import('./itemHarness')).doneActions());
const item = itemOf((await import('../ItemActions')).default);
const { forgetDrafts } = await import('../journey');

beforeEach(freshPage);

const description = () => screen.getByLabelText('Draft description');
const box = () => screen.getByRole('checkbox', { name: /^Decorative/ });
const type = (text: string) => fireEvent.change(description(), { target: { value: text } });
const decorative = { version: 4, edits: { description: { kind: 'decorative' }, editedAt: '', editedBy: '' } } as unknown as Partial<InboxDetail>;
const described = { version: 5, edits: { description: { kind: 'described', text: 'New words.' }, editedAt: '', editedBy: '' } } as unknown as Partial<InboxDetail>;

describe('a description typed, then Decorative ticked (m-430)', () => {
    it('is said to stay in the tab, and is back once the box is unticked after a save', async () => {
        const first = render(item());
        type('Boats on sand.');
        fireEvent.click(box());
        expect(screen.getByText(/^It’s saved without the description above, which stays in this tab/)).toBeInTheDocument();
        await press('Save edits');
        expect(sent[0].form.has('description')).toBe(false);
        first.rerender(item(decorative));
        first.unmount();
        render(item(decorative));
        expect(box()).toBeChecked();
        expect(description()).toHaveValue('');
        fireEvent.click(box());
        expect(description()).toHaveValue('Boats on sand.');
        expect(screen.getByText('Not saved yet. Kept in this tab.')).toBeInTheDocument();
    });

    it('is let go once another description is saved, and at sign-out', async () => {
        const { rerender } = render(item());
        type('Boats on sand.');
        fireEvent.click(box());
        await press('Save edits');
        rerender(item(decorative));
        fireEvent.click(box());
        type('New words.');
        await press('Save edits');
        rerender(item(described));
        expect(window.sessionStorage).toHaveLength(0);
        fireEvent.click(box());
        await press('Save edits');
        expect(window.sessionStorage).toHaveLength(1);
        forgetDrafts();
        expect(window.sessionStorage).toHaveLength(0);
    });
});
