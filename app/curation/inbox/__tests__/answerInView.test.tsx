import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxActionState } from '@/lib/curation/inbox-view';
import { EVT, freshPage, itemOf, press } from './itemHarness';

let answer: Partial<InboxActionState> = {};
vi.mock('../actions', () => {
    const make = (action: string) => async () => ({ action, eventId: EVT, message: 'Said.', serial: 1, ...answer });
    return Object.fromEntries(['approve', 'edit', 'defer', 'dismiss', 'retry', 'reopen', 'confirm', 'bind', 'archive', 'restore', 'release', 'resolve', 'leaveOut', 'listAgain'].map((name) => [`${name}Item`, make(name)]));
});
const item = itemOf((await import('../ItemActions')).default);

const scrolled: { text: string | null; how: unknown }[] = [];
const before = Element.prototype.scrollIntoView;

/** jsdom lays nothing out, so this holds that the answer is asked for; e2e measures that it's on the screen. */
describe('the answer under the buttons (fc-10)', () => {
    beforeEach(() => {
        freshPage();
        window.history.replaceState(null, '', `/curation/inbox?item=${EVT}`);
        scrolled.length = 0;
        Element.prototype.scrollIntoView = function (this: Element, how) {
            scrolled.push({ text: this.textContent, how });
        };
    });
    afterEach(() => void (Element.prototype.scrollIntoView = before));

    it.each([
        ['that it saved', { status: 'done' }],
        ['that it was refused', { status: 'refused' }],
        ['that the item changed', { status: 'stale' }],
    ] as const)('comes into view once when it says %s, and focus stays on the button', async (_, said) => {
        answer = said as Partial<InboxActionState>;
        const { rerender } = render(item());
        const button = screen.getByRole('button', { name: 'Save edits' });
        button.focus();
        await press('Save edits');
        expect(scrolled).toEqual([{ text: expect.stringContaining('Said.'), how: { block: 'nearest', behavior: 'instant' } }]);
        expect(button).toHaveFocus();
        rerender(item());
        expect(scrolled).toHaveLength(1);
    });

    it('waits for the refresh that puts the scroll back, on the plain inbox address', async () => {
        window.history.replaceState(null, '', '/curation/inbox');
        answer = { status: 'done' };
        const { rerender } = render(item());
        await press('Save edits');
        expect(scrolled).toHaveLength(0);
        rerender(item({ version: 4 }));
        expect(scrolled).toHaveLength(1);
    });

    it('leaves a refused field in view, and an approval to the next item', async () => {
        answer = { status: 'invalid', field: 'title' };
        const { unmount } = render(item());
        await press('Save edits');
        unmount();
        answer = { status: 'done' };
        render(item());
        await press('Approve into draft');
        expect(scrolled).toHaveLength(0);
    });
});
