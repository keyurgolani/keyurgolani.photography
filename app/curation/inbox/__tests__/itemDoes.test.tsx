import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LIBRARY_PATH_HINT, type InboxDetail } from '@/lib/curation/inbox-view';
import ArrivalStrip, { ArrivalNote } from '../ArrivalStrip';
import { CAN, freshPage, itemOf, P, press, sent } from './itemHarness';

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

describe('Archive says where the photograph is now', () => {
    const missing = (references: InboxDetail['references']) => item({ type: 'missing', can: { ...CAN, approve: false, edit: false, archive: true }, references });
    const LIVE = { kind: 'revision', id: 'rev_live' } as const;
    const inSeries = (id: string) => ({ kind: 'series', id }) as const;

    it.each([
        [[LIVE, inSeries('ser_kutch')], 'Now in Kutch, and live on the site.'],
        [[LIVE, inSeries('ser_kutch'), inSeries('ser_monsoon')], 'Now in Kutch and Monsoon (draft), and live on the site.'],
        [[inSeries('ser_monsoon')], 'Now in Monsoon (draft), not live yet.'],
        [[LIVE], 'Now in no series in the draft, but still live on the site.'],
        [[], 'Now in no series, and not live.'],
    ])('%#: %s', (references, said) => {
        render(missing(references));
        expect(within(screen.getByRole('form', { name: 'Archive' })).getByText(said)).toBeInTheDocument();
    });

    it("claims nothing when what holds it can't be read", () => {
        render(missing(null));
        expect(screen.queryByText(/^Now in/)).toBeNull();
    });
});

describe("Bind's library path", () => {
    const missing = (arrivalPaths: string[]) => item({ type: 'missing', can: { ...CAN, approve: false, edit: false, bind: true }, arrivalPaths });
    const path = () => screen.getByLabelText('Library path') as HTMLInputElement;

    it('offers the new files nothing has placed, and sends the one picked', async () => {
        render(missing(['2026/12 Kutch/DSC_1.jpg', '2026/12 Kutch/DSC_2.jpg']));
        expect([...path().list!.options].map((option) => option.value)).toEqual(['2026/12 Kutch/DSC_1.jpg', '2026/12 Kutch/DSC_2.jpg']);
        expect(path()).toHaveAccessibleDescription(/New files waiting in the inbox are offered here\.$/);
        fireEvent.change(path(), { target: { value: '2026/12 Kutch/DSC_2.jpg' } });
        await press('Bind');
        expect(sent[0].form.get('path')).toBe('2026/12 Kutch/DSC_2.jpg');
    });

    it('still takes any other path, and offers nothing when nothing waits', () => {
        render(missing([]));
        expect(path().list).toBeNull();
        expect(path()).toHaveAccessibleDescription(LIBRARY_PATH_HINT);
    });
});

describe('a description pasted from a document', () => {
    const box = () => screen.getByLabelText('Draft description') as HTMLTextAreaElement;
    const paste = (value: string) => fireEvent.change(box(), { target: { value } });

    it('has each tab, as each line break, as one space', () => {
        render(item());
        paste('Boats\tdrawn up \r\n\t on the sand.');
        expect(box()).toHaveValue('Boats drawn up on the sand.');
    });

    it('says how long it is once it nears the most it can be, and how much is too many', () => {
        render(item());
        paste('x'.repeat(900));
        expect(screen.queryByText(/characters/)).toBeNull();
        paste('x'.repeat(901));
        expect(box()).toHaveAccessibleDescription(/^901 of 1,000 characters\. /);
        paste('x'.repeat(1020));
        expect(box()).toHaveAccessibleDescription(/^1,020 of 1,000 characters, 20 too many\. /);
    });
});

describe('the last series, offered in the strip that says where the last one went', () => {
    const FROM = `evt_${'1'.padStart(24, '0')}`;
    const NEXT = `evt_${'2'.padStart(24, '0')}`;
    const NEXT_NAME = 'IMG_2.jpg';
    const arrival = { to: NEXT, at: Date.now(), from: FROM, fromName: 'IMG_1.jpg', message: 'Approved IMG_1.jpg into draft.' };
    const page = () => (
        <>
            <ArrivalStrip itemId={NEXT} />
            {item({ id: NEXT, sourcePath: `trips/${NEXT_NAME}` })}
        </>
    );
    const strip = () => within(screen.getByText(arrival.message).closest<HTMLElement>('[role="status"]')!);

    beforeEach(() => {
        window.sessionStorage.setItem('curation-inbox:last-series', '"ser_monsoon"');
    });

    it('is there once, chooses the series, and then says where it goes', async () => {
        window.sessionStorage.setItem('curation-inbox:arrival', JSON.stringify(arrival));
        render(page());
        const offer = strip().getByRole('button', { name: 'Put this next one in Monsoon too' });
        expect(screen.getAllByRole('button', { name: 'Put this next one in Monsoon too' })).toEqual([offer]);
        expect(strip().getByRole('link', { name: 'Open IMG_1.jpg again' })).toBeInTheDocument();
        await press('Put this next one in Monsoon too');
        expect(screen.getByLabelText('Series')).toHaveValue('ser_monsoon');
        expect(screen.getByLabelText('Series')).toHaveFocus();
        expect(strip().getByText(`${NEXT_NAME} goes in Monsoon when you approve it.`)).toBeInTheDocument();
        expect(sent).toHaveLength(0);
        // Another choice, and the strip says nothing untrue.
        fireEvent.change(screen.getByLabelText('Series'), { target: { value: '' } });
        expect(screen.queryByText(`${NEXT_NAME} goes in Monsoon when you approve it.`)).toBeNull();
    });

    it('stays by the list of series when no strip shows, and never in the empty list', () => {
        render(page());
        expect(screen.getByRole('button', { name: 'Put it in Monsoon too' }).closest('form')).not.toBeNull();
        const { container } = render(<ArrivalNote arrival={arrival} />);
        expect(container.querySelector('button, span')).toBeNull();
    });
});

describe('a title, given with the approval', () => {
    const title = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Title (optional)' });
    const type = (value: string) => fireEvent.change(title(), { target: { value } });

    it('is optional, opens on what is saved, and is sent with what it opened on', async () => {
        render(item({ placed: { alt: null, title: 'Low tide', seriesIds: ['ser_kutch'] } }));
        expect(title()).toHaveValue('Low tide');
        type('Ebb\ttide');
        await press('Approve into draft');
        expect(Object.fromEntries(sent[0].form)).toMatchObject({ title: 'Ebb tide', titleWas: 'Low tide' });
    });

    it('is kept in the tab until it is saved, and offered above the field when the item changed since', async () => {
        const { unmount } = render(item());
        type('Ebb tide');
        expect(screen.getByText(/^Not saved yet/)).toBeInTheDocument();
        unmount();
        const again = render(item());
        expect(title()).toHaveValue('Ebb tide');
        again.unmount();
        render(item({ version: 5, edits: { title: 'Low tide', editedAt: '2026-12-01T00:00:00.000Z', editedBy: 'curator:web' } }));
        expect(title()).toHaveValue('Low tide');
        fireEvent.click(within(screen.getByRole('group', { name: 'The title typed before the item changed' })).getByRole('button', { name: /^Use these words/ }));
        expect(title()).toHaveValue('Ebb tide');
        expect(title()).toHaveFocus();
    });

    it('says how long it is once it nears the most it can be', () => {
        render(item());
        type('a'.repeat(203));
        expect(screen.getByText(/^203 of 200 characters, 3 too many\./)).toBeInTheDocument();
    });
});

describe('an ambiguous match', () => {
    const NONE = { ...CAN, approve: false, edit: false };
    const candidates = [
        { photoId: P(1), name: 'Pier lamps', path: 'harbor/a.jpg', series: ['Kutch', 'Monsoon'], thumbnailUrl: '/api/curation/media/a/w400.webp', unavailable: null },
        { photoId: P(2), name: 'b.jpg', path: 'harbor/b.jpg', series: [], thumbnailUrl: null, unavailable: null },
        { photoId: P(3), name: 'c.jpg', path: 'harbor/c.jpg', series: [], thumbnailUrl: null, unavailable: 'That photograph is archived.' },
    ];
    const asked = (overrides: Partial<InboxDetail> = {}) => item({ type: 'ambiguous', photoId: null, can: NONE, match: { candidates, open: true, note: null }, ...overrides });

    it('shows each photograph it may be, with its series and file, and one press answers', async () => {
        const { container } = render(asked());
        const choices = screen.getAllByRole('button', { name: 'It is this one' });
        expect(choices.map((choice) => choice.getAttribute('aria-describedby')).map((id) => document.getElementById(id!)?.textContent)).toEqual(['Pier lampsIn Kutch and MonsoonIts file was harbor/a.jpg', 'b.jpgIn no seriesIts file was harbor/b.jpg']);
        expect(container.querySelectorAll('li img')).toHaveLength(1);
        expect(screen.getByText('That photograph is archived.')).toBeInTheDocument();
        await act(async () => void fireEvent.click(choices[1]));
        expect(sent.map(({ action, form }) => [action, form.get('answer')])).toEqual([['resolve', P(2)]]);
    });

    it('takes a new photograph as the answer', async () => {
        render(asked());
        await press('It is a new photograph');
        expect(sent.map(({ action, form }) => [action, form.get('answer')])).toEqual([['resolve', 'new']]);
    });

    it('then says it waits, offers nothing to press twice, and has the focus', async () => {
        const { rerender } = render(asked());
        screen.getByRole('button', { name: 'It is a new photograph' }).focus();
        await press('It is a new photograph');
        rerender(asked({ version: 4, match: { candidates, open: false, note: 'Recorded.' } }));
        expect(screen.queryByRole('button', { name: /^It is/ })).toBeNull();
        expect(screen.getByText('Done.').closest('[role="status"]')).toHaveFocus();
        // Said once: the note takes over at the next load.
        expect(screen.queryByText('Recorded.')).toBeNull();
    });

    it('says what waits on a later visit', () => {
        render(asked({ match: { candidates, open: false, note: 'Recorded.' } }));
        expect(screen.getByText('Recorded.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^It is/ })).toBeNull();
    });
});
