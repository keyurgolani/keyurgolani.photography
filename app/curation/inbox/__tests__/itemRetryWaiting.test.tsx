import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxDetail, InboxView } from '@/lib/curation/inbox-view';
import { CAN, detail, EVT, freshPage, SERIES } from './itemHarness';

vi.mock('../actions', async () => (await import('./itemHarness')).doneActions());
const { default: InboxDetailView } = await import('../InboxDetailView');

beforeEach(freshPage);

const show = (overrides: Partial<InboxDetail>) => {
    const selected = detail({
        status: 'open', group: 'judgment', observedAt: '2026-02-01T00:00:00.000Z', lastObservedAt: '2026-02-01T00:00:00.000Z', identity: 'In the library', derivatives: 'None', facts: [], candidates: [], references: [],
        failure: null, failureCode: null, waiting: null, placedBy: null, unplacedSeries: null, bindWaiting: null, reviewedAt: null, reviewedBy: null, resolvedBy: null, assetRevision: null, capturedDate: null, previewUrl: null, fromPath: null,
        retryWaiting: '2026-02-03T12:00:00.000Z',
        ...overrides,
    } as Partial<InboxDetail>);
    const view = { state: 'ready', items: [selected], problems: [], series: SERIES, seriesProblem: null, selected, missingSelection: null, activeRevisionId: null, readAt: '2026-02-04T00:00:00.000Z', cursor: 0, library: null, watcher: { state: 'running' } };
    render(<InboxDetailView view={view as unknown as Extract<InboxView, { state: 'ready' }>} />);
};
const ASKED = /^You asked for another try on .*2026.*\. The watcher does it on its next pass\.$/;

describe('a retry the watcher has not made yet (m-415)', () => {
    it('is said in the failure strip in place of the advice to press Retry, with no button', () => {
        show({ id: EVT, type: 'processing-failure', status: 'failed', failure: "The file couldn't be decoded.", failureCode: 'undecodable', can: { ...CAN, approve: false, edit: false } });
        const strip = document.querySelector('[data-state="failure"]') as HTMLElement;
        expect(within(strip).getByText((_, node) => node?.tagName === 'P' && ASKED.test(node.textContent ?? ''))).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Retry processing' })).toBeNull();
        expect(screen.queryByText('Retry waiting')).toBeNull();
    });

    it('says a try that failed again did, and keeps Retry folded under what the owner can do (gc-5)', () => {
        show({ id: EVT, type: 'processing-failure', status: 'failed', failure: "The file couldn't be decoded.", failureCode: 'undecodable', retryWaiting: null, retried: '2026-02-03T12:00:00.000Z', can: { ...CAN, approve: false, edit: false, retry: true } });
        const strip = document.querySelector('[data-state="failure"]') as HTMLElement;
        expect(within(strip).getByText((_, node) => node?.tagName === 'P' && /^You asked for another try on .*2026.*: it still can't be read\.$/.test(node.textContent ?? ''))).toBeInTheDocument();
        const retry = screen.getByRole('button', { name: 'Retry processing', hidden: true });
        expect(retry.closest('details')?.querySelector('summary')).toHaveTextContent('Try the same file again');
        expect(retry).toHaveAccessibleDescription('A damaged file fails the same way each time.');
    });

    it('is said among the facts of any other item', () => {
        show({});
        expect(screen.getByText('Retry waiting').nextElementSibling?.textContent).toMatch(ASKED);
    });

    it('gives way to the newer version of the file, with a link to its item (fc-15)', () => {
        show({ id: EVT, type: 'processing-failure', status: 'failed', failure: "The file couldn't be decoded.", failureCode: 'undecodable', retryWaiting: null, newer: { itemId: 'evt_newer' }, can: { ...CAN, approve: false, edit: false } });
        const strip = document.querySelector('[data-state="failure"]') as HTMLElement;
        expect(strip).toHaveTextContent('A newer version of this file is in the library.');
        expect(within(strip).getByRole('link', { name: 'Open the newer version' })).toHaveAttribute('href', '/curation/inbox?item=evt_newer#item');
    });
});

describe('a match the watcher settled (fc-16)', () => {
    it('never says nothing was made from the file once a photograph has it', () => {
        const settled = { id: EVT, type: 'ambiguous', status: 'resolved', group: 'settled', photoId: null, resolvedBy: { kind: 'identified' }, retryWaiting: null, previewUrl: null, can: { ...CAN, approve: false, edit: false } } as Partial<InboxDetail>;
        show({ ...settled, identified: { name: 'Pier lamps', series: ['Harbor'], own: false } });
        expect(screen.getByText('This is Pier lamps, in Harbor.')).toBeInTheDocument();
        expect(screen.queryByText(/nothing was made from this file/)).toBeNull();
        expect(screen.getByText(/^No preview yet/)).toBeInTheDocument();
    });
});

describe('a new photograph that copies one the library has (fc-18)', () => {
    it('says so at the top, with its small picture', () => {
        show({ retryWaiting: null, copyOf: { name: 'Two camels', series: ['Winter Lights'], match: 'file', thumbnailUrl: '/api/curation/media/a/w400.webp' } });
        const line = screen.getByText('The same file as Two camels, in Winter Lights.');
        expect(line.parentElement?.querySelector('img')).toHaveAttribute('src', '/api/curation/media/a/w400.webp');
        expect(line.compareDocumentPosition(screen.getByRole('form', { name: 'Review' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
});

describe('a replacement of a photograph visitors see (fc-27)', () => {
    it('shows the one that is live beside the new file, each under its name', () => {
        show({ type: 'replacement', retryWaiting: null, versions: { live: '/live.webp', next: null }, can: { ...CAN, approve: false, edit: false } });
        const pictures = within(screen.getByRole('region', { name: 'Same photograph, new file' })).getAllByRole('listitem');
        expect(pictures.map((entry) => [entry.textContent, entry.querySelector('img')?.getAttribute('src') ?? null])).toEqual([['Live now', '/live.webp'], ['No picture yetNew file', null]]);
    });
});
