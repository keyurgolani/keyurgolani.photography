import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxDetail } from '@/lib/curation/inbox-view';
import { CAN, freshPage, itemOf, P } from './itemHarness';

vi.mock('../actions', async () => (await import('./itemHarness')).doneActions());
const item = itemOf((await import('../ItemActions')).default);

beforeEach(freshPage);

describe('Dismiss on a photograph a series holds (gc-1)', () => {
    const inKutch: Partial<InboxDetail> = { references: [{ kind: 'series', id: 'ser_kutch' }] };
    const href = `/curation/series/ser_kutch#row-${P(9)}`;

    it('says it stays, beside the button, with the way to take it out', () => {
        render(item(inKutch));
        expect(screen.getByRole('button', { name: 'Dismiss', hidden: true })).toHaveAccessibleDescription(/^Dismissing leaves it in Kutch, and it goes live with it\./);
        expect(screen.getByRole('link', { name: 'Open it in Kutch', hidden: true })).toHaveAttribute('href', href);
    });

    it('keeps the way there once it is dismissed', () => {
        render(item({ ...inKutch, status: 'dismissed', group: 'settled', can: { ...CAN, approve: false, edit: false, defer: false, dismiss: false, reopen: true } }));
        expect(screen.getByText('To keep it off the site, take it out of Kutch.')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Open it in Kutch' })).toHaveAttribute('href', href);
    });

    it('says nothing of it for a photograph in no series', () => {
        render(item());
        expect(screen.queryByText(/^Dismissing leaves/)).toBeNull();
    });
});
