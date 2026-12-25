import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Answer, LedgerRow, PublishState, PublishWarning, ScreenView, WatchAnswer } from '@/lib/curation/publish-facts';
import { setDataDir } from '@/test/helpers/tempDataRoot';
import { BREAKWATER_TITLE, createPublishFixture, type PublishFixture } from '@/test/helpers/publishFixture';

// #16's Publish screen (16-3): the client screen rendered from a real page
// read, for the markup the browser tests and shots can't see. One live region,
// present and empty; the bar's form; the badge before the review state; the
// summary as the row's focus target; and the frame out of the Tab order with
// no second "Visitor preview" region. Test values only.

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));

let fixture: PublishFixture;
let restore: () => void;
let view: ScreenView;

beforeAll(async () => {
    fixture = await createPublishFixture();
    restore = setDataDir(fixture.root);
    const { loadPublishPage } = await import('../load');
    const page = await loadPublishPage();
    if (page.state !== 'ready') throw new Error(`The page is ${page.state}`);
    view = page.view;
}, 60_000);

afterAll(async () => {
    restore();
    await fixture.cleanup();
});

const action = async (previous: PublishState) => previous;

describe('PublishScreen', () => {
    it('renders the draft with one empty live region, the bar in a form, and the frame out of the Tab order', async () => {
        const { default: PublishScreen } = await import('../PublishScreen');
        const { container } = render(<PublishScreen view={view} previewHref="/curation/preview/x" openFix={null} action={action} />);
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Review revision 3');
        const regions = container.querySelectorAll('[role="status"]');
        expect(regions).toHaveLength(1);
        expect(regions[0].parentElement?.tagName).toBe('MAIN');
        expect(regions[0]).toHaveTextContent('');
        const form = container.querySelector('form[data-sticky-bar]');
        expect(form).not.toBeNull();
        expect(within(form as HTMLElement).getByRole('button', { name: 'Check it' })).toBeInTheDocument();
        expect(within(form as HTMLElement).getByRole('button', { name: 'Publish revision 3' })).toHaveAttribute('aria-disabled', 'true');
        expect(within(form as HTMLElement).getByRole('button', { name: 'Publish revision 3' })).toHaveAttribute('aria-describedby', 'publish-reason');
        expect(container.querySelector('iframe')).toHaveAttribute('inert');
        expect(screen.queryAllByRole('region', { name: 'Visitor preview' })).toHaveLength(1);
    });

    it('puts Blocks publishing first in a blocking row, and makes the summary its focus target described by that line', async () => {
        const { default: PublishScreen } = await import('../PublishScreen');
        const { container } = render(<PublishScreen view={view} previewHref="/curation/preview/x" openFix={null} action={action} />);
        const summary = screen.getByText(`Add ${BREAKWATER_TITLE} to Low Tide Hours after photograph 04`);
        expect(summary).toHaveAttribute('tabindex', '-1');
        const meta = container.querySelector(`#${summary.getAttribute('aria-describedby')}`);
        expect(meta?.textContent?.replace(/\s+/g, ' ').trim()).toMatch(/^Blocks publishing, Generated · not reviewed, New$/);
        expect(container.querySelectorAll('li[data-blocks="true"]')).toHaveLength(2);
    });

    it('opens the description review from the URL without JavaScript, with the row compare hidden and the Inbox link', async () => {
        const { default: PublishScreen } = await import('../PublishScreen');
        const row = [...view.ledger.authored, ...view.ledger.derived].find((entry) => entry.fix?.type === 'description');
        if (!row) throw new Error('No description row');
        const { container } = render(<PublishScreen view={view} previewHref="/curation/preview/x" openFix={row.id} action={action} />);
        expect(screen.getByRole('heading', { level: 4, name: `Review the description of ${BREAKWATER_TITLE}` })).toBeInTheDocument();
        expect(within(container.querySelector(`#${row.id}`) as HTMLElement).queryByText('This draft')).toBeNull();
        expect(screen.getByRole('link', { name: 'edit it in the Inbox' })).toHaveAttribute('href', `/curation/inbox?item=${fixture.breakwaterEvent}#item`);
        expect(screen.getByText(/^photos edit ph_[0-9a-f-]{36}$/)).toBeInTheDocument();
        expect(screen.getByText(/^Suggested by the Inbox on 25 October\. Nobody has reviewed it\.$/)).toBeInTheDocument();
    });

    it('lists on load what blocks and is none of the changes, and nothing when there is none', async () => {
        const { default: PublishScreen } = await import('../PublishScreen');
        const other = { key: 'issue:x', rowId: null, record: 'Winter Lights', field: 'Work order', message: 'It has no place.', link: { type: 'none' as const }, ways: [{ label: 'Put it on Work', name: 'Winter Lights', href: '/curation/series#put-on-work-heading' }] };
        const { unmount } = render(<PublishScreen view={{ ...view, blockers: [...view.blockers, other] }} previewHref="/curation/preview/x" openFix={null} action={action} />);
        const region = screen.getByRole('region', { name: 'Also blocks publishing' });
        expect(within(region).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Winter Lights · Work orderIt has no place.Put it on Work: Winter Lights']);
        expect(within(region).getByRole('link', { name: 'Put it on Work: Winter Lights' })).toHaveAttribute('href', '/curation/series#put-on-work-heading');
        expect(screen.getByRole('link', { name: '3 block publishing' })).toBeInTheDocument();
        unmount();
        render(<PublishScreen view={view} previewHref="/curation/preview/x" openFix={null} action={action} />);
        expect(screen.queryByRole('region', { name: 'Also blocks publishing' })).toBeNull();
    });

    it('links what blocks publishing, at the top and under the bar, to the first of it', async () => {
        const { default: PublishScreen } = await import('../PublishScreen');
        const show = (over: Partial<ScreenView>) => render(<PublishScreen view={{ ...view, ...over }} previewHref="/curation/preview/x" openFix={null} action={action} />);
        const first = [...view.ledger.authored, ...view.ledger.derived].find((row) => row.blocks) as LedgerRow;
        const { container, unmount } = show({});
        for (const name of ['2 block publishing', '2 changes block publishing']) expect(screen.getByRole('link', { name })).toHaveAttribute('href', `#${first.id}-summary`);
        expect(container.querySelector('#publish-reason')).toHaveTextContent('2 changes block publishing. Fix them, then check it.');
        const target = container.querySelector(`#${first.id}-summary`) as HTMLElement;
        target.scrollIntoView = () => undefined;
        fireEvent.click(screen.getByRole('link', { name: '2 changes block publishing' }));
        expect(target).toHaveFocus();
        unmount();
        // Nothing in the changes blocks, only a rule beside them.
        const clear = (rows: LedgerRow[]) => rows.map((row) => ({ ...row, blocks: false }));
        show({ ledger: { ...view.ledger, authored: clear(view.ledger.authored), derived: clear(view.ledger.derived) }, blockers: [{ key: 'issue:x', rowId: null, record: 'Home', field: 'featured series', message: 'It features none.', link: { type: 'none' } }] });
        expect(screen.getByRole('link', { name: '1 blocks publishing' })).toHaveAttribute('href', '#others-heading');
    });

    it('leaves a review button on after a refusal that passes, and turns it off once the change moved', async () => {
        const { default: PublishScreen } = await import('../PublishScreen');
        const row = [...view.ledger.authored, ...view.ledger.derived].find((entry) => entry.fix?.type === 'restamp') as LedgerRow;
        const answers = [
            { kind: 'fix-refused' as const, rowId: row.id, text: 'Try again in a moment.', retry: true as const },
            { kind: 'fix-refused' as const, rowId: row.id, text: 'The order changed since the page loaded, so nothing was written.' },
        ];
        const press = vi.fn(async (previous: PublishState): Promise<PublishState> => ({ ...previous, serial: previous.serial + 1, intent: 'mark-reviewed', answer: answers[previous.serial] }));
        const { container } = render(<PublishScreen view={view} previewHref="/curation/preview/x" openFix={null} action={press} />);
        const button = () => container.querySelector(`#${row.id} form:has(input[value="mark-reviewed"]) button`) as HTMLButtonElement;
        await act(async () => fireEvent.click(button()));
        const strip = await screen.findByText('Try again in a moment.');
        expect(strip.parentElement?.querySelector('a')).toBeNull();
        expect(button()).not.toHaveAttribute('aria-disabled');
        expect(button()).not.toHaveAttribute('data-off');
        await act(async () => fireEvent.click(button()));
        await screen.findByText(/^The order changed since/);
        expect(press).toHaveBeenCalledTimes(2);
        expect(button()).toHaveAttribute('aria-disabled', 'true');
        expect(screen.getByRole('link', { name: 'Load the latest changes' })).toBeInTheDocument();
    });

    it('offers to finish a restore that stopped halfway, and says why when it is refused', async () => {
        const { default: PublishScreen } = await import('../PublishScreen');
        const press = vi.fn(async (previous: PublishState, form: FormData): Promise<PublishState> => ({ ...previous, serial: 1, intent: 'finish', answer: { kind: 'finish-refused', text: `Refused ${String(form.get('intent'))}.` } }));
        render(<PublishScreen view={{ ...view, kind: 'nothing', unfinished: 'rollback' }} previewHref="/curation/preview/x" openFix={null} action={press} />);
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Finish the restore');
        expect(screen.getByText("Revision 2 is live, but the restore didn't finish.")).toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'Open the Inbox' })).toBeNull();
        await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Finish restoring' })));
        const notice = await screen.findByText('Refused finish.');
        expect(notice).toHaveAttribute('id', 'finish-notice');
        expect(screen.getByRole('button', { name: 'Finish restoring' })).not.toHaveAttribute('aria-disabled');
    });

    // A9 (#182).
    it('shows a text change with <del> and <ins>, each with a hidden word a screen reader says', async () => {
        const { default: PublishScreen } = await import('../PublishScreen');
        const { container } = render(<PublishScreen view={view} previewHref="/curation/preview/x" openFix={null} action={action} />);
        const row = [...view.ledger.authored].find((entry) => entry.summary === 'Low Tide Hours: the short statement changes') as LedgerRow;
        const item = container.querySelector(`#${row.id}`) as HTMLElement;
        const removed = item.querySelector('del');
        const added = item.querySelector('ins');
        expect(removed?.textContent).toBe('removed: Five');
        expect(added?.textContent).toBe('added: Six');
        expect(removed?.querySelector('span')?.className).toMatch(/visuallyHidden/);
    });

    it('offers Use the published value as a native button named for the record, in a form the action reads', async () => {
        const { default: PublishScreen } = await import('../PublishScreen');
        render(<PublishScreen view={view} previewHref="/curation/preview/x" openFix={null} action={action} />);
        const button = screen.getByRole('button', { name: /^Use the published value\s*: the order of Salt Roads, from Pier lamps' move$/ });
        expect(button).toHaveAttribute('type', 'submit');
        const formElement = button.closest('form') as HTMLFormElement;
        expect(new FormData(formElement).get('intent')).toBe('use-published');
        expect(new FormData(formElement).get('field')).toBe('photoIds');
        expect(screen.getByText('This puts back the whole published order of Salt Roads.')).toBeInTheDocument();
    });

    it('keeps Put it back through other answers, with nothing left to publish too, until it is used or refused for good (left-3)', async () => {
        const { default: PublishScreen } = await import('../PublishScreen');
        Element.prototype.scrollIntoView = () => undefined;
        const undo = { kind: 'series' as const, id: 'ser_salt', field: 'photoIds', version: 9, valueHash: 'a'.repeat(64), active: view.active.revisionId, record: 'order of Salt Roads', text: 'The published order of Salt Roads took the place of yours.' };
        const answers: PublishState['answer'][] = [
            { kind: 'reverted', text: 'The published order is back. Check it again before you publish.', undo },
            { kind: 'fix-refused', rowId: '', text: 'Try again in a moment.', retry: true },
            { kind: 'finished', text: 'Finished.' },
            { kind: 'reverted', text: 'Your order is back.' },
        ];
        const sent: Record<string, unknown>[] = [];
        const press = async (previous: PublishState, form: FormData): Promise<PublishState> => {
            sent.push(Object.fromEntries(form));
            return { ...previous, serial: previous.serial + 1, intent: form.get('intent') as PublishState['intent'], answer: answers[previous.serial] };
        };
        const page = (now: ScreenView) => <PublishScreen view={now} previewHref="/curation/preview/x" openFix={null} action={press} />;
        const { rerender } = render(page(view));
        const back = () => screen.queryByRole('button', { name: /^Put it back\s*: your order of Salt Roads$/ });
        const click = (button: HTMLElement | null) => act(async () => void fireEvent.click(button!));
        expect(back()).toBeNull();
        await click(screen.getByRole('button', { name: /^Use the published value/ }));
        expect(back()).not.toBeNull();
        // It was the one change, so the ledger is gone; what was done and its way back are still said, and focused.
        rerender(page({ ...view, kind: 'nothing' }));
        const notice = screen.getByText('The published order is back.');
        await vi.waitFor(() => expect(notice).toHaveFocus(), 10_000);
        await click(back());
        expect(screen.getByText('Try again in a moment.')).toBeInTheDocument();
        expect(sent[1]).toEqual({ intent: 'undo-published', kind: 'series', id: 'ser_salt', field: 'photoIds', version: '9', valueHash: 'a'.repeat(64), active: view.active.revisionId });
        rerender(page({ ...view, unfinished: 'rollback' }));
        await click(screen.getByRole('button', { name: 'Finish restoring' }));
        expect(back()).not.toBeNull();
        // Another revision live is another published value.
        rerender(page({ ...view, active: { ...view.active, revisionId: `rev_${'d'.repeat(64)}` } }));
        expect(back()).toBeNull();
        rerender(page(view));
        await click(back());
        expect(screen.getByText('Your order is back.')).toBeInTheDocument();
        expect(back()).toBeNull();
    });

    it('collapses a group of more than 50 rows into a native disclosure, and leaves 50 open', async () => {
        const { default: PublishScreen } = await import('../PublishScreen');
        const many = (n: number): ScreenView => {
            const base = view.ledger.derived[0];
            const rows = Array.from({ length: n }, (_, index) => ({ ...base, id: `chg-${index.toString(16).padStart(16, '0')}`, summary: `Recalculated row ${index}` }));
            return { ...view, ledger: { ...view.ledger, derived: rows } };
        };
        const { container, unmount } = render(<PublishScreen view={many(51)} previewHref="/curation/preview/x" openFix={null} action={action} />);
        const group = container.querySelector('section[data-group="derived"]') as HTMLElement;
        const details = group.querySelector('details');
        expect(details).not.toBeNull();
        expect(details?.open).toBe(false);
        expect(within(group).getByText('Show all 51 changes in this group')).toBeInTheDocument();
        unmount();
        const fifty = render(<PublishScreen view={many(50)} previewHref="/curation/preview/x" openFix={null} action={action} />);
        expect(fifty.container.querySelector('section[data-group="derived"] details')).toBeNull();
    });

    it("folds a series' settled photographs into one row, and never one that asks for something (r5 curator-6)", async () => {
        const { default: PublishScreen } = await import('../PublishScreen');
        const base = { ...(view.ledger.authored.find((row) => !row.blocks) as LedgerRow), compare: undefined, review: 'reviewed' as const };
        const rowAt = (n: number, over: Partial<LedgerRow> = {}): LedgerRow => ({ ...base, id: `chg-set${n}`, summary: `Add number ${n}`, ...over });
        const blocking = rowAt(3, { blocks: true, review: 'not-reviewed' });
        const set = { id: 'set-1', kind: 'new' as const, series: 'Harvest', head: 'chg-set0', summary: '', rows: [1, 2, 3, 4, 5].map((n) => `chg-set${n}`), strip: [{ at: 1, src: '/a.webp' }, { at: 2, src: null }], after: 3 };
        const shown = (third: LedgerRow): ScreenView => ({ ...view, blockers: [], warnings: [{ key: 'w', record: 'Four', field: 'description', message: 'Long.', hint: null, link: null, rows: ['chg-set4'] }], ledger: { authored: [rowAt(0, { summary: 'Harvest is published, with 5 photographs' }), rowAt(1), rowAt(2), third, rowAt(4), rowAt(5)], derived: [], health: [], sets: [set] } });
        const page = (screenView: ScreenView) => <PublishScreen view={screenView} previewHref="/curation/preview/x" openFix={null} action={action} />;
        const { container, rerender } = render(page(shown(blocking)));
        const group = container.querySelector('section[data-group="authored"]') as HTMLElement;
        expect(within(group).getByRole('heading', { level: 3 })).toHaveTextContent('Your changes (6)');
        const details = group.querySelector('details') as HTMLDetailsElement;
        expect(details.open).toBe(false);
        expect(details.querySelector('summary')).toHaveTextContent('Show the other 3 photographs: Harvest');
        const folded = () => [1, 2, 3, 4, 5].filter((n) => container.querySelector(`#chg-set${n}`)?.closest('details'));
        expect(folded()).toEqual([1, 2, 5]);
        expect(group.querySelectorAll('[aria-hidden="true"] img[alt=""]')).toHaveLength(1);
        // Settled on this page, it stays where it was pressed.
        rerender(page(shown(rowAt(3))));
        expect(folded()).toEqual([1, 2, 5]);
        // A link to a folded row opens the fold.
        const { jumpTo } = await import('../jump');
        const target = container.querySelector('#chg-set5-summary') as HTMLElement;
        target.scrollIntoView = () => undefined;
        jumpTo({ preventDefault: () => undefined } as never, 'chg-set5-summary');
        expect(details.open).toBe(true);
        expect(target).toHaveFocus();
    });

    it('opens a collapsed group when a link jumps to a row inside it', async () => {
        const { jumpTo } = await import('../jump');
        document.body.innerHTML = '<details><summary>Show</summary><p id="chg-target-summary" tabindex="-1">Row</p></details>';
        const details = document.querySelector('details') as HTMLDetailsElement;
        // jsdom lays nothing out, so it has no scrollIntoView.
        (document.getElementById('chg-target-summary') as HTMLElement).scrollIntoView = () => undefined;
        jumpTo({ preventDefault: () => undefined } as never, 'chg-target-summary');
        expect(details.open).toBe(true);
        expect(document.activeElement?.id).toBe('chg-target-summary');
    });

    it('says Base moved when the watch finds another revision live, in the one live region and on the ledger', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
            const { default: PublishScreen } = await import('../PublishScreen');
            const live = { revisionId: `rev_${'c'.repeat(64)}`, number: 3, hash: 'cccccccc' };
            const watch = vi.fn(async (): Promise<WatchAnswer> => ({ kind: 'base-moved', live }));
            const { container } = render(<PublishScreen view={view} previewHref="/curation/preview/x" openFix={null} action={action} watch={watch} />);
            expect(watch).not.toHaveBeenCalled();
            await act(async () => {
                await vi.advanceTimersByTimeAsync(60_000);
            });
            expect(watch).toHaveBeenCalledTimes(1);
            expect(watch).toHaveBeenCalledWith({ draftId: view.draftId, active: view.active.revisionId });
            const regions = container.querySelectorAll('[role="status"]');
            expect(regions).toHaveLength(1);
            expect(regions[0]).toHaveTextContent('Base moved. Revision 3 went live after this page loaded. Load the latest changes.');
            expect(screen.getByText(/^Base moved\. Revision 3 went live after this page loaded, so this compares/)).toBeInTheDocument();
            expect(screen.getByRole('link', { name: 'Load the latest changes' })).toHaveAttribute('href', '/curation/publish');
            expect(container.querySelector('button[value="validate"]')).toBeNull();
            void fireEvent;
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('the warnings on the Publish screen', () => {
    // In the rules' own words, as the CLI prints them. A series is named with its slug and links to its page.
    const warnings: PublishWarning[] = [
        { key: 'description.camera-tokens photo a alt.text', record: BREAKWATER_TITLE, field: 'description', message: 'The description mentions camera details.', hint: 'Screen readers read the description aloud. The camera details are stored separately.', link: null },
        { key: 'description.length photo a alt.text', record: BREAKWATER_TITLE, field: 'description', message: 'The description runs 301 characters, past 250.', hint: 'Keep it to what the photograph shows.', link: null },
        { key: 'series.duplicate-title series b title', record: 'Low Tide Hours (low-tide-hours)', field: 'title', message: 'The series low-tide-hours and salt-roads share this title, so Work shows 2 links with the same name.', hint: 'Give each series its own title. This is a warning only; nothing is blocked.', link: { type: 'series', href: '/curation/series/ser_low-tide', name: 'Low Tide Hours (low-tide-hours)' } },
    ];
    const validated = (list: PublishWarning[]) => {
        const valid: Answer = { kind: 'valid', stakes: 'Publishing makes these changes live on every page.', warnings: list };
        return async (previous: PublishState): Promise<PublishState> => ({ serial: previous.serial + 1, intent: 'validate', answer: valid, result: valid });
    };

    it("lists all three under a heading that says they don't block, in the change tone with an icon, and Publish opens after Validate as ever", async () => {
        const { default: PublishScreen } = await import('../PublishScreen');
        render(<PublishScreen view={{ ...view, blockers: [] }} previewHref="/curation/preview/x" openFix={null} action={validated(warnings)} />);
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Check it' }));
        });
        const section = screen.getByRole('region', { name: "3 warnings, which don't block publishing" });
        // A warning, not an error: the change tone, never the alert's, and an icon with the words, never colour alone.
        expect(section).toHaveAttribute('data-tone', 'change');
        expect(section.closest('[data-tone="alert"]')).toBeNull();
        expect(within(section).getByRole('heading', { name: "3 warnings, which don't block publishing" }).querySelector('svg[aria-hidden="true"]')).not.toBeNull();
        const items = within(section).getAllByRole('listitem');
        expect(items).toHaveLength(3);
        warnings.forEach((warning, index) => {
            expect(items[index]).toHaveTextContent(`${warning.record} · ${warning.field}`);
            expect(items[index]).toHaveTextContent(warning.message);
            expect(items[index]).toHaveTextContent(warning.hint ?? '');
        });
        expect(within(items[2]).getByRole('link', { name: 'Edit the series: Low Tide Hours (low-tide-hours)' })).toHaveAttribute('href', '/curation/series/ser_low-tide');
        expect(within(items[0]).queryByRole('link')).toBeNull();
        // The focus lands on the answer, below the list, which says the list is there.
        const result = screen.getByRole('region', { name: 'Ready to publish' });
        expect(within(result).getByText("3 warnings, listed above, which don't block publishing.")).toBeInTheDocument();
        // Publish stays open, with no confirm and nothing more to press.
        const publishButton = screen.getByRole('button', { name: /^Publish revision \d+$/ });
        expect(publishButton).not.toHaveAttribute('aria-disabled');
        expect(publishButton).not.toHaveAttribute('data-off');
    });

    it('says one warning in the singular, in the heading and in the answer', async () => {
        const { default: PublishScreen } = await import('../PublishScreen');
        render(<PublishScreen view={{ ...view, blockers: [] }} previewHref="/curation/preview/x" openFix={null} action={validated([warnings[2]])} />);
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Check it' }));
        });
        expect(screen.getByRole('heading', { name: "1 warning, which doesn't block publishing" })).toBeInTheDocument();
        expect(screen.getByText("1 warning, listed above, which doesn't block publishing.")).toBeInTheDocument();
    });

    it("lists the page's warnings on load, and renders nothing for them when there are none", async () => {
        const { default: PublishScreen } = await import('../PublishScreen');
        const { unmount } = render(<PublishScreen view={{ ...view, warnings }} previewHref="/curation/preview/x" openFix={null} action={action} />);
        expect(within(screen.getByRole('region', { name: "3 warnings, which don't block publishing" })).getAllByRole('listitem')).toHaveLength(3);
        unmount();
        render(<PublishScreen view={{ ...view, warnings: [] }} previewHref="/curation/preview/x" openFix={null} action={action} />);
        expect(screen.queryByRole('region', { name: /warnings?, which/ })).toBeNull();
        expect(screen.queryByText(/which (?:don't|doesn't) block publishing/)).toBeNull();
    });
});
