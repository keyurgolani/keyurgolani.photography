import { StrictMode } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCurationFixture } from '@/lib/curation/__tests__/curationFixtures';
import { eventIdOf, eventKey } from '@/lib/curation/events';
import { loadInbox } from '@/lib/curation/inbox';
import {
    ARCHIVE_TAKEDOWN,
    ARCHIVE_UNSEEN,
    archiveQuestion,
    bindAnswer,
    CONFIRM_UNAVAILABLE,
    humanTime,
    LIBRARY_PATH_HINT,
    MISSING_HINT,
    REPLACEMENT_HINT,
    type InboxActionState,
    type InboxDetail,
    type InboxItem,
    type InboxView,
    type SeriesOption,
} from '@/lib/curation/inbox-view';
import { ITEM_CHANGED_EVENT } from '@/lib/curation/inbox-watch';
import { createCurationSink } from '@/lib/curation/sink';
import { setDataDir } from '@/test/helpers/tempDataRoot';

// The Inbox's pieces as the curator sees them: the list and its states, the
// detail by type, and the forms, with the server actions stood in for, so
// what each form sends is checked here and what each action does is
// lib/curation/__tests__/inbox.test.ts's.

// `urls` is the page's URL as each action was called, so a test can tell what the URL said when the action went.
// `hold`, when set, keeps every action pending until the test lets it go.
const sent = vi.hoisted(() => ({ forms: [] as { action: string; fields: Record<string, string> }[], urls: [] as string[], answer: null as InboxActionState | null, hold: null as Promise<void> | null }));

vi.mock('../actions', () => {
    const make = (action: string) => async (_previous: InboxActionState, form: FormData): Promise<InboxActionState> => {
        sent.forms.push({ action, fields: Object.fromEntries([...form.entries()].map(([name, value]) => [name, String(value)])) });
        sent.urls.push(window.location.pathname + window.location.search + window.location.hash);
        if (sent.hold) await sent.hold;
        return sent.answer ?? { status: 'done', action: action as 'approve', eventId: String(form.get('eventId')), message: 'Done.', serial: sent.forms.length };
    };
    return {
        approveItem: make('approve'),
        editItem: make('edit'),
        deferItem: make('defer'),
        dismissItem: make('dismiss'),
        retryItem: make('retry'),
        reopenItem: make('reopen'),
        confirmItem: make('confirm'),
        bindItem: make('bind'),
        archiveItem: make('archive'),
        restoreItem: make('restore'),
        releaseItem: make('release'),
        resolveItem: make('resolve'),
        leaveOutItem: make('leaveOut'),
        listAgainItem: make('listAgain'),
        // #14's A8: the list's bulk form. InboxScreen.test.tsx checks what it sends.
        bulkItems: async () => ({ status: 'idle' }),
    };
});

const { default: InboxList } = await import('../InboxList');
const { default: InboxDetailView } = await import('../InboxDetailView');
const { keepPage } = await import('../../keepPage');
const { default: WatcherNotice } = await import('../WatcherNotice');
const { navigation, rememberedRow, rememberRow } = await import('../journey');

beforeEach(() => {
    sent.forms = [];
    sent.urls = [];
    sent.answer = null;
    sent.hold = null;
    window.sessionStorage.clear();
    // A submit names its item in the URL (#item and all) when the URL doesn't, so each test starts from a plain one.
    window.history.replaceState(null, '', '/');
});

// jsdom has no scrollIntoView, which LandOnItem calls once the URL says #item, as it does after a submit. Tests that check it put their own in.
if (typeof Element.prototype.scrollIntoView !== 'function') Element.prototype.scrollIntoView = () => undefined;
// Nor a working scrollTo, which a finished action from a URL that didn't name the item calls to put the scroll back, as every test's '/' is.
window.scrollTo = (() => undefined) as typeof window.scrollTo;

const P = (n: number) => `ph_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const EVT = (n: number) => `evt_${String(n).padStart(24, '0')}`;
const REV = `sha256-${'a'.repeat(64)}`;
const ACTIVE = `rev_${'b'.repeat(64)}`;

const THUMB = (n: number) => `/api/curation/media/${P(n)}/${REV}/p_${'c'.repeat(16)}/w400.webp`;
const SHORT = (n: number) => `ph_0000…${String(n).padStart(4, '0')}`;
const SERIES: SeriesOption[] = [
    { id: 'ser_harbor', label: 'Harbor', visibility: 'published', members: [{ photoId: P(1), shortId: SHORT(1) }, { photoId: P(2), shortId: SHORT(2) }] },
    { id: 'ser_draft', label: 'Draft series', visibility: 'draft', members: [] },
];

function item(overrides: Partial<InboxItem> = {}): InboxItem {
    return { id: EVT(1), version: 3, type: 'new', status: 'open', group: 'judgment', title: 'Uncurated photograph', photoId: P(9), shortId: SHORT(9), sourcePath: 'trips/harbor-1.jpg', thumbnailUrl: THUMB(9), waiting: null, placedBy: null, unplacedSeries: null, observedAt: '2026-02-01T00:00:00.000Z', seriesChosen: false, held: false, ...overrides };
}

function detail(overrides: Partial<InboxDetail> = {}): InboxDetail {
    return {
        ...item(),
        assetRevision: REV,
        observedAt: '2026-02-01T00:00:00.000Z',
        lastObservedAt: '2026-02-01T00:00:00.000Z',
        capturedDate: '2024-06-01',
        fromPath: null,
        identity: 'In the library',
        derivatives: 'p_1 ready',
        previewUrl: `/api/curation/media/${P(9)}/${REV}/p_${'c'.repeat(16)}/w800.webp`,
        facts: [{ label: 'Capture date', value: '1 June 2024', dateTime: '2024-06-01' }],
        failure: null,
        failureCode: null,
        candidates: [],
        references: [],
        suggestions: {
            series: { value: 'ser_harbor', confidence: 'high', producedBy: 'rules@abc', producedAt: '2026-02-01T00:00:00.000Z', evidence: ['folder trips'] },
            placement: { value: { after: P(1) }, confidence: 'low', producedBy: 'rules@abc', producedAt: '2026-02-01T00:00:00.000Z', evidence: [] },
        },
        edits: null,
        placed: null,
        lastApprovedSeries: null,
        decisions: [],
        reviewedAt: null,
        reviewedBy: null,
        can: { approve: true, edit: true, defer: true, dismiss: true, retry: false, reopen: false, confirm: false, bind: false, archive: false },
        primaryUnavailable: null,
        confirmUnavailable: null,
        linkedFiles: [],
        replacement: null,
        resolvedBy: null,
        bindWaiting: null,
        suggestedFiles: [],
        arrivalPaths: [],
        restores: null,
        release: false,
        ...overrides,
    };
}

function view(overrides: Partial<Extract<InboxView, { state: 'ready' }>> = {}): Extract<InboxView, { state: 'ready' }> {
    return { state: 'ready', watcher: { state: 'running' }, readAt: '2026-02-01T00:00:00.000Z', cursor: 0, activeRevisionId: ACTIVE, needsJudgment: 1, held: 0, library: null, waiting: 0, placed: 0, unplaced: 0, placementUnknown: false, items: [item()], problems: [], series: SERIES, seriesProblem: null, selected: detail(), missingSelection: null, ...overrides };
}

const tree = (v: ReturnType<typeof view>, listView = false) => (
    <main>
        <InboxList view={v} listView={listView} />
        <InboxDetailView view={v} />
    </main>
);
const renderInbox = (v = view(), listView = false) => render(tree(v, listView));

describe('the list', () => {
    it('says how many items need judgment, links each, and marks the open one', () => {
        renderInbox(view({ items: [item(), item({ id: EVT(2), type: 'replacement', group: 'waiting', title: 'Replacement building', waiting: 'its new derivatives are still building' })], waiting: 1 }));
        expect(screen.getByRole('heading', { level: 1, name: 'Curation inbox' })).toBeInTheDocument();
        expect(screen.getByText('1 of 2 items needs a decision, 1 waiting')).toBeInTheDocument();
        // A phone's way back lands on the open item's row.
        expect(screen.getByRole('link', { name: 'Back to inbox' })).toHaveAttribute('href', `/curation/inbox#row-${EVT(1)}`);
        const links = screen.getAllByRole('link', { name: /photograph|Replacement/ });
        // Each lands on the item itself, past the list, on a phone and for a keyboard alike.
        expect(links.map((link) => link.getAttribute('href'))).toEqual([`/curation/inbox?item=${EVT(1)}#item`, `/curation/inbox?item=${EVT(2)}#item`]);
        expect(document.getElementById('item')).toHaveAttribute('aria-labelledby', 'item-heading');
        expect(links[0]).toHaveAttribute('aria-current', 'true');
        expect(links[1]).not.toHaveAttribute('aria-current');
        expect(screen.getByRole('heading', { name: 'Waiting' })).toBeInTheDocument();
        expect(screen.getByText('Waiting: its new derivatives are still building')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Refresh inbox' }).closest('form')).toHaveAttribute('method', 'get');
    });

    it('brings the item into view, and its heading into focus, when the URL asks for it, as a row link does', () => {
        const scrolled = vi.fn();
        const original = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = scrolled;
        window.location.hash = '#item';
        try {
            renderInbox();
            const target = document.getElementById('item')!;
            expect(scrolled).toHaveBeenCalledTimes(1);
            expect(scrolled.mock.contexts[0]).toBe(target);
            // The heading names the photograph, so a screen reader says which one opened.
            const heading = screen.getByRole('heading', { level: 2, name: 'harbor-1.jpg' });
            expect(heading).toHaveFocus();
            expect(heading).toHaveAttribute('tabindex', '-1');
            expect(target).not.toHaveAttribute('tabindex');
        } finally {
            window.location.hash = '';
            Element.prototype.scrollIntoView = original;
        }
    });

    it('leaves the scroll and focus alone without #item', () => {
        const scrolled = vi.fn();
        const original = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = scrolled;
        try {
            renderInbox();
            expect(scrolled).not.toHaveBeenCalled();
            expect(screen.getByRole('heading', { level: 2, name: 'harbor-1.jpg' })).not.toHaveFocus();
        } finally {
            Element.prototype.scrollIntoView = original;
        }
    });

    it('leads each row with its file name, and says the folder its rows share once, above them (m-252)', () => {
        renderInbox(view({ items: [item(), item({ id: EVT(2), photoId: P(10), shortId: SHORT(10), sourcePath: 'trips/harbor-2.jpg' }), item({ id: EVT(3), photoId: P(11), shortId: SHORT(11), sourcePath: 'top.jpg' }), item({ id: EVT(4), photoId: P(12), shortId: SHORT(12), sourcePath: 'returned/one.jpg' })] }));
        const links = screen.getAllByRole('link', { name: /New photograph/ });
        // The bold slot is what tells the rows apart. The type's title would only say the badge again, so it isn't there.
        expect(links.map((link) => link.querySelector('strong')?.textContent)).toEqual(['harbor-1.jpg', 'harbor-2.jpg', 'top.jpg', 'one.jpg']);
        expect(within(links[0]).queryByText('Uncurated photograph')).toBeNull();
        const shared = within(screen.getByRole('region', { name: 'Curation inbox' })).getByText('trips/');
        expect(links.some((link) => link.contains(shared))).toBe(false);
        expect(within(screen.getByRole('list', { name: 'Needs a decision, trips' })).getAllByRole('link')).toEqual(links.slice(0, 2));
        // A row on its own says its folder itself, and so does a file at the top of the library, which no heading above is about.
        expect(within(links[2]).getByText('Top folder')).toBeInTheDocument();
        expect(within(links[3]).getByText('returned/')).toBeInTheDocument();
        // An ID tells nobody which photograph it is: the item shows it in full.
        expect(links.map((link) => link.textContent).join()).not.toContain('ph_');
        // The name, then the type, which only shows where it isn't a new photograph: a screen reader still hears both.
        expect(links[0]).toHaveAccessibleName(/^harbor-1\.jpg\s*New photograph/);
        expect(links[0].querySelector('[data-tone]')).toBeNull();
    });

    it("keeps a row's title where it says more than the type", () => {
        renderInbox(view({ items: [item({ type: 'replacement', title: 'Replacement building', waiting: 'derivatives' }), item({ id: EVT(2), type: 'missing', status: 'approved', group: 'settled', title: 'Photograph archived' }), item({ id: EVT(3), type: 'missing', title: 'Source file missing' })] }));
        expect(screen.getByText('Replacement building')).toBeInTheDocument();
        expect(screen.getByText('Photograph archived')).toBeInTheDocument();
        expect(screen.queryByText('Source file missing')).toBeNull();
    });

    it('says an empty inbox is empty once, in one wording, with where photographs go in', () => {
        renderInbox(view({ items: [], needsJudgment: 0, selected: null }));
        expect(screen.getByRole('heading', { name: 'Nothing needs a decision' })).toBeInTheDocument();
        // No count above it, and nothing on the detail side, so "nothing" is said once.
        expect(screen.queryByText(/items? requires? judgment/)).toBeNull();
        expect(screen.queryByRole('region', { name: 'Item' })).toBeNull();
        expect(screen.queryByText(/Nothing to review/)).toBeNull();
        expect(screen.getAllByText(/library folder/)).toHaveLength(1);
        expect(screen.queryByText(/its suggestion shows here/)).toBeNull();
        expect(screen.queryByRole('form')).toBeNull();
        expect(screen.getAllByText(/Nothing needs a decision/)).toHaveLength(1);
        // What's next, once the last photograph is decided (m-255).
        expect(screen.getByRole('link', { name: 'Preview & publish' })).toHaveAttribute('href', '/curation/publish');
    });

    it('keeps the count and the quiet line on the detail side once items are listed but none needs judgment', () => {
        renderInbox(view({ items: [item({ status: 'approved', group: 'settled' })], needsJudgment: 0, selected: null }));
        expect(screen.getByText('0 of 1 item needs a decision')).toBeInTheDocument();
        expect(screen.getByRole('region', { name: 'Item' })).toHaveTextContent('Nothing left to decide. Pick an item from the list to look at it again.');
    });

    it('names the total beside the count needing judgment once settled items are listed too', () => {
        renderInbox(view({ items: [item(), item({ id: EVT(2), status: 'approved', group: 'settled' }), item({ id: EVT(3), status: 'dismissed', group: 'settled' })] }));
        expect(screen.getByText('1 of 3 items needs a decision')).toBeInTheDocument();
    });

    it('shows a source name with control, bidi, and zero-width characters escaped, in its row and its heading', async () => {
        const f = await createCurationFixture();
        const restore = setDataDir(f.root);
        try {
            // A synced library file can carry any name; #10 doesn't filter them.
            const name = 'evil\u202egpj.exe\u0007\u200b\u2066.jpg';
            const fact = f.fact('new', f.fresh[0], { path: `trips/${name}`, folder: 'trips' });
            await createCurationSink({ root: f.root, logger: { log: () => undefined, warn: () => undefined, error: () => undefined } })([fact]);
            const loaded = await loadInbox(eventIdOf(eventKey('new', fact)));
            if (loaded.state !== 'ready') throw new Error(`The inbox is ${loaded.state}`);
            renderInbox(loaded);
            const escaped = 'evil\\u202egpj.exe\\u0007\\u200b\\u2066.jpg';
            const row = screen.getByRole('link', { name: /New photograph/ });
            const heading = screen.getByRole('heading', { level: 2, name: escaped });
            for (const shown of [row, heading]) {
                expect(shown.textContent).toContain(escaped);
                // eslint-disable-next-line no-control-regex
                expect(shown.textContent).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u);
            }
            expect(within(row).getByText(escaped)).toBeInTheDocument();
            expect(within(row).getByText('trips/')).toBeInTheDocument();
        } finally {
            restore();
            await f.cleanup();
        }
    });

    it('lists an unreadable item by ID', () => {
        renderInbox(view({ problems: [{ id: EVT(7), message: 'invalid-json: its newest version is not a JSON object' }] }));
        expect(screen.getByRole('heading', { name: "1 item can't be read" })).toBeInTheDocument();
        expect(screen.getByText(EVT(7))).toBeInTheDocument();
    });
});

describe('the detail', () => {
    it('leads with the file name, its folder and capture date, and the photograph, then the form; the photo ID and the revision are in Source facts, each once in full', () => {
        renderInbox();
        expect(screen.getByRole('img', { name: 'Candidate photograph harbor-1.jpg' })).toHaveAttribute('src', expect.stringMatching(/^\/api\/curation\/media\//));
        // A larger copy of the same set, from the same curator-only route.
        expect(screen.getByRole('link', { name: 'Open larger' })).toHaveAttribute('href', `/api/curation/media/${P(9)}/${REV}/p_${'c'.repeat(16)}/w1920.webp`);
        expect(screen.getByRole('heading', { level: 2, name: 'harbor-1.jpg' })).toBeInTheDocument();
        expect(screen.getByText('In trips, captured 1 June 2024')).toBeInTheDocument();
        // A new photograph's form comes straight after its name: nothing the curator has to read past.
        const form = screen.getByRole('heading', { level: 2, name: 'harbor-1.jpg' }).closest('header')!.nextElementSibling as HTMLElement;
        expect(within(form).getByLabelText('Draft description')).toBeInTheDocument();
        expect(screen.queryByText('What happened')).toBeNull();
        const facts = screen.getByRole('region', { name: 'Source facts' });
        // The whole value is one text node, so a copy takes it whole, with no line break inside.
        for (const [label, full] of [['Photo ID', P(9)], ['File version', REV]] as const) {
            const cell = within(facts).getByText(label).nextElementSibling as HTMLElement;
            expect(cell.childNodes).toHaveLength(1);
            expect(cell.firstChild?.nodeType).toBe(Node.TEXT_NODE);
            expect(cell.textContent).toBe(full);
            expect(cell).not.toHaveAttribute('title');
        }
        expect(screen.getByText('Not placed yet')).toBeInTheDocument();
        // The top keeps to human facts: no ID or hash there. Source facts sit apart from the suggestion.
        expect(form).not.toHaveTextContent(REV);
        expect(form).not.toHaveTextContent(P(9));
        // Which file it is shows at once, and the IDs and the rest open on a press.
        const more = within(facts).getByText('More about this file').closest('details')!;
        expect(more).not.toHaveAttribute('open');
        expect([...facts.querySelectorAll('dt')].filter((term) => !more.contains(term)).map((term) => term.textContent)).toEqual(['Source file', 'Capture date']);
        expect(more.querySelector('dt')).toHaveTextContent('Photo ID');
        expect(within(facts).getByText('Photo ID').parentElement!.nextElementSibling).toHaveTextContent(/^File version/);
        expect(within(facts).getByText('File status').nextElementSibling).toHaveTextContent('In the library');
        expect(within(facts).getByText('Used in').nextElementSibling).toHaveTextContent('Nothing');
        // One date format: the capture date and the observed time in words, each with its stored value in <time>.
        expect(within(facts).getByText('Capture date').nextElementSibling!.querySelector('time')).toHaveAttribute('dateTime', '2024-06-01');
        expect(within(facts).getByText('Capture date').nextElementSibling).toHaveTextContent('1 June 2024');
        const observed = within(facts).getByText('Observed').nextElementSibling!.querySelector('time')!;
        // In the browser's own zone once the page runs; the server sends UTC.
        expect(observed).toHaveTextContent(humanTime('2026-02-01T00:00:00.000Z', Intl.DateTimeFormat().resolvedOptions().timeZone));
        expect(observed).toHaveTextContent(/^\d{1,2} [A-Z][a-z]+ 202[56], \d{2}:\d{2} \S+$/);
        expect(observed).toHaveAttribute('dateTime', '2026-02-01T00:00:00.000Z');
        expect(observed).not.toHaveAttribute('title');
        expect(screen.queryByText(/\d{4}-\d{2}-\d{2}T/)).toBeNull();
        expect(screen.getByRole('heading', { name: 'Place it' })).toBeInTheDocument();
        expect(screen.getByText(/high confidence/)).toBeInTheDocument();
        // On a phone, a way back to the list from the top of the detail, to this item's row.
        expect(screen.getByRole('link', { name: 'Back to inbox' })).toHaveAttribute('href', `/curation/inbox#row-${EVT(1)}`);
        expect(screen.getByRole('link', { name: 'Back to inbox' }).compareDocumentPosition(screen.getByRole('img', { name: /^Candidate photograph/ })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(document.getElementById('inbox-list')).toBeInTheDocument();
    });

    it('drops the failure strip once a processing failure is settled, and keeps its reason in Source facts', () => {
        renderInbox(view({
            selected: detail({
                type: 'processing-failure', status: 'dismissed', group: 'settled', title: 'Processing failed', photoId: null, shortId: 'no photo ID', assetRevision: null, previewUrl: null, identity: 'None yet. This file has no photo ID.',
                sourcePath: 'inbox/raw-frame.heic', facts: [], failure: 'The file is not a format the watcher reads.', failureCode: 'unsupported-format',
                can: { approve: false, edit: false, defer: false, dismiss: false, retry: false, reopen: true, confirm: false, bind: false, archive: false },
            }),
        }));
        expect(document.querySelector('[data-state="failure"]')).toBeNull();
        expect(screen.queryByText(/watcher doesn't read/)).toBeNull();
        const facts = screen.getByRole('region', { name: 'Source facts' });
        expect(within(facts).getByText('Failure').nextElementSibling).toHaveTextContent('The file is not a format the watcher reads.');
    });

    it('says why a file failed, and what to do, at the top of the item in the refusal tone, and not again in Source facts', () => {
        renderInbox(view({
            selected: detail({
                type: 'processing-failure', status: 'failed', title: 'Processing failed', photoId: null, shortId: 'no photo ID', assetRevision: null, previewUrl: null, identity: 'None yet. This file has no photo ID.',
                sourcePath: 'inbox/raw-frame.heic', facts: [], failure: 'The file is not a format the watcher reads.', failureCode: 'unsupported-format',
                can: { approve: false, edit: true, defer: true, dismiss: true, retry: false, reopen: false, confirm: false, bind: false, archive: false },
            }),
        }));
        const strip = screen.getByText("This is a HEIC file, which the watcher doesn't read.").closest('[data-state="failure"]') as HTMLElement;
        expect(strip).toHaveAttribute('data-tone', 'alert');
        expect(strip).toHaveTextContent(/Export the photograph as one of those into the library/);
        expect(strip).toHaveTextContent(/Decide later keeps it here meanwhile\.$/);
        // Above the facts and the actions, right under the file's name.
        const heading = screen.getByRole('heading', { level: 2, name: 'raw-frame.heic' });
        expect(heading.closest('header')!.nextElementSibling).toBe(strip);
        const facts = screen.getByRole('region', { name: 'Source facts' });
        expect(within(facts).queryByText('Failure')).toBeNull();
        expect(screen.getAllByText(/watcher doesn't read|not a format the watcher reads/)).toHaveLength(1);
        expect(screen.queryByText('What happened')).toBeNull();
        // "No photo ID", as a value, in the detail.
        expect(screen.getByText('Photo ID').nextElementSibling).toHaveTextContent(/^No photo ID$/);
    });

    it('names series by title and keeps the live revision apart, for a replacement and in Source facts', () => {
        renderInbox(view({ selected: detail({ type: 'replacement', photoId: P(2), shortId: SHORT(2), references: [{ kind: 'revision', id: ACTIVE }, { kind: 'series', id: 'ser_harbor' }, { kind: 'series', id: 'ser_draft' }], can: { approve: false, edit: true, defer: true, dismiss: false, retry: false, reopen: false, confirm: false, bind: false, archive: false }, primaryUnavailable: 'Not yet.' }) }));
        expect(screen.getByText('Series', { selector: 'dt' }).nextElementSibling).toHaveTextContent('Harbor, position 02; Draft series');
        expect(screen.getByText('Its title, description and story stay with it')).toBeInTheDocument();
        expect(screen.getByText('Used in').nextElementSibling).toHaveTextContent('The live site; series Harbor and Draft series (draft)');
        expect(screen.queryByText(/ser_harbor/)).toBeNull();
    });

    it('names a series deleted since, never by its ID, in what happened, what to do and what the rules suggest', () => {
        const gone = [{ id: 'ser_monsoon', label: 'Monsoon' }];
        const { unmount } = renderInbox(view({ gone, selected: detail({ status: 'approved', group: 'unplaced', unplacedSeries: 'ser_monsoon', lastApprovedSeries: 'ser_monsoon', placed: { alt: null, seriesIds: [] }, can: { approve: false, edit: false, defer: false, dismiss: false, retry: false, reopen: true, confirm: false, bind: false, archive: false } }) }));
        expect(screen.getByText('What happened').nextElementSibling).toHaveTextContent('It was in Monsoon, which you deleted. No series holds it now, so it sits in the draft unassigned.');
        expect(screen.getByText('No longer placed').nextElementSibling).toHaveTextContent('Reopen it to put it in another series.');
        expect(document.body.innerHTML).not.toContain('ser_monsoon');
        unmount();
        renderInbox(view({ gone, selected: detail({ suggestions: { ...detail().suggestions, series: { value: 'ser_monsoon', confidence: 'high', evidence: [], producedBy: 'rules@1' } } as never }) }));
        expect(screen.getByText('The rules suggested Monsoon, which you deleted. Choose another.')).toBeInTheDocument();
        expect(screen.queryByText(/in the draft any more/)).toBeNull();
        expect(document.body.innerHTML).not.toContain('ser_monsoon');
    });

    it('never calls an approval no longer placed approved', () => {
        renderInbox(view({ selected: detail({ status: 'approved', group: 'unplaced', unplacedSeries: 'ser_draft', lastApprovedSeries: 'ser_draft', placed: { alt: null, seriesIds: [] }, can: { approve: false, edit: false, defer: false, dismiss: false, retry: false, reopen: true, confirm: false, bind: false, archive: false } }) }));
        expect(screen.queryByText('Approved')).toBeNull();
        expect(screen.getByText('Approved, no longer placed')).toBeInTheDocument();
        expect(screen.getByText('What happened').nextElementSibling).toHaveTextContent(/approved into Draft series, but no series holds it now/);
        expect(screen.queryByText(/waits here as a draft suggestion/)).toBeNull();
    });

    it('says once that an approval is in the draft, and where', () => {
        renderInbox(view({ selected: detail({ status: 'approved', group: 'settled', placed: { alt: null, seriesIds: ['ser_draft'] }, lastApprovedSeries: 'ser_draft', can: { approve: false, edit: false, defer: false, dismiss: false, retry: false, reopen: true, confirm: false, bind: false, archive: false } }) }));
        expect(screen.getByText('Approved')).toBeInTheDocument();
        expect(screen.getByText('What happened').nextElementSibling).toHaveTextContent('In the draft, in Draft series. Nothing publishes until you publish.');
        expect(screen.queryAllByText(/Approved into the draft/)).toHaveLength(0);
    });

    it('says an approved photograph has no description, and leads to where one is written without reopening it', () => {
        const approved = { status: 'approved' as const, group: 'settled' as const, can: { approve: false, edit: false, defer: false, dismiss: false, retry: false, reopen: true, confirm: false, bind: false, archive: false } };
        const { unmount } = renderInbox(view({ selected: detail({ ...approved, placed: { alt: null, seriesIds: ['ser_draft'] } }) }));
        expect(screen.getByText('It has no description yet, so publishing it waits until one is added.')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Describe it' })).toHaveAttribute('href', `/curation/series/ser_draft?describe=${P(9)}`);
        unmount();
        // In no series there is no row to write one in.
        const alone = renderInbox(view({ selected: detail({ ...approved, placed: { alt: null, seriesIds: [] } }) }));
        expect(screen.getByText(/^It has no description yet.*Reopen it to write one\.$/)).toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'Describe it' })).toBeNull();
        alone.unmount();
        // Nothing to add with one written, one suggested, which Publish asks about, or none needed.
        for (const placed of [{ alt: { kind: 'described' as const, text: 'Boats' }, seriesIds: ['ser_draft'] }, { alt: { kind: 'decorative' as const }, seriesIds: ['ser_draft'] }, { alt: null, suggested: true as const, seriesIds: ['ser_draft'] }]) {
            const { unmount: gone } = renderInbox(view({ selected: detail({ ...approved, placed }) }));
            expect(screen.queryByText(/It has no description yet/)).toBeNull();
            gone();
        }
    });

    it('says what a confirmed replacement holds, with no Decide later hint and no series or description to change (#17)', () => {
        const live = [{ kind: 'revision' as const, id: ACTIVE }, { kind: 'series' as const, id: 'ser_harbor' }];
        renderInbox(view({ selected: detail({ type: 'replacement', status: 'approved', group: 'settled', references: live, replacement: { draft: 'new', live: false, decideLater: 'put-back' }, can: { approve: false, edit: false, defer: false, dismiss: false, retry: false, reopen: true, confirm: false, bind: false, archive: false }, primaryUnavailable: null }) }));
        expect(screen.getByText('New version chosen')).toBeInTheDocument();
        expect(screen.queryByText('Approved')).toBeNull();
        expect(screen.getByText('What happened').nextElementSibling).toHaveTextContent('The draft uses the new version. What visitors see stays the same until you publish.');
        expect(screen.queryByText(/^Live on the site/)).toBeNull();
        expect(screen.queryByRole('button', { name: 'Use the new version' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Decide later' })).toBeNull();
        expect(screen.queryByText(/choose Decide later/)).toBeNull();
        expect(screen.queryByText(/series or description/)).toBeNull();
        expect(screen.getByText('Reopen it to leave the new version out of the draft. Decide later then puts the earlier version back.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Reopen' })).toBeInTheDocument();
    });

    it('offers the suggested series, Leave unassigned, and the positions in that series', () => {
        renderInbox();
        const series = screen.getByRole('combobox', { name: 'Series' });
        expect(series).toHaveValue('ser_harbor');
        expect(within(series).getAllByRole('option').map((option) => option.textContent)).toEqual(['Harbor', 'Draft series (draft)', 'Leave unassigned', 'New series…']);
        const position = screen.getByRole('combobox', { name: 'Position in the series' });
        expect(position).toHaveValue(`after:${P(1)}`);
        expect(within(position).getAllByRole('option').map((option) => option.textContent)).toEqual([
            'At the start',
            'At the end',
            `After photograph 01 (${SHORT(1)})`,
            `After photograph 02 (${SHORT(2)})`,
            'Choose in sequence editor',
        ]);
    });

    it('says on the page why a replacement\'s new version can\'t be used', () => {
        renderInbox(view({ selected: detail({ type: 'replacement', title: 'Replacement', can: { approve: false, edit: true, defer: true, dismiss: true, retry: false, reopen: false, confirm: false, bind: false, archive: false }, confirmUnavailable: CONFIRM_UNAVAILABLE.failed }) }));
        expect(screen.getByText('New version').nextElementSibling).toHaveTextContent(CONFIRM_UNAVAILABLE.failed);
    });

    it('shows a replacement with Confirm in the primary place, and a missing source with Bind and Archive (#118)', () => {
        const open = { approve: false, edit: true, defer: true, dismiss: true, retry: false, reopen: false };
        const { unmount } = renderInbox(view({ selected: detail({ type: 'replacement', title: 'Replacement ready', can: { ...open, confirm: true, bind: false, archive: false }, primaryUnavailable: REPLACEMENT_HINT.keeps }) }));
        expect(screen.getByRole('heading', { name: 'Same photograph, new file' })).toBeInTheDocument();
        // Ready, so there's nothing to say about it.
        expect(screen.queryByText('New version')).toBeNull();
        const confirm = screen.getByRole('button', { name: 'Use the new version' });
        expect(confirm).toBeEnabled();
        expect(confirm).toHaveAttribute('type', 'submit');
        // The live primary action comes last, after Decide later, as Approve does.
        const row = screen.getByRole('button', { name: 'Decide later' }).parentElement!;
        expect(within(row).getAllByRole('button').map((button) => button.textContent)).toEqual(['Decide later', 'Use the new version']);
        expect(screen.getByText(REPLACEMENT_HINT.keeps)).toBeInTheDocument();
        expect(screen.queryByRole('combobox', { name: 'Series' })).toBeNull();
        expect(screen.queryByText(/inbox yet/)).toBeNull();
        unmount();
        renderInbox(view({ selected: detail({ type: 'missing', references: [{ kind: 'revision', id: ACTIVE }], can: { ...open, confirm: false, bind: true, archive: true }, primaryUnavailable: MISSING_HINT.open }) }));
        expect(screen.getByRole('heading', { name: 'Still on the site' })).toBeInTheDocument();
        // Each way to settle it is a control or the hint by Decide later, never a list that only looks like one.
        expect(within(screen.getByRole('region', { name: 'Still on the site' })).queryByRole('list')).toBeNull();
        expect(screen.getByText('Bind to the file that replaces it')).toBeInTheDocument();
        expect(screen.getByText('Archive and take it down')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Bind' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Archive' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Use the new version' })).toBeNull();
        expect(screen.queryByText(/inbox yet/)).toBeNull();
    });

    it("shows Decide later disabled, with the hint as its reason, where the page knows it would refuse, and Confirm disabled with its own reason", () => {
        const open = { approve: false, edit: true, defer: true, dismiss: true, retry: false, reopen: false, bind: false, archive: false };
        for (const [decideLater, hint] of [['refuses', REPLACEMENT_HINT.refuses], ['blocked', REPLACEMENT_HINT.blocked]] as const) {
            const { unmount } = renderInbox(view({ selected: detail({ type: 'replacement', title: 'Replacement ready', replacement: { draft: decideLater === 'refuses' ? 'other' : 'new', live: false, decideLater }, can: { ...open, confirm: true }, primaryUnavailable: hint }) }));
            const later = screen.getByRole('button', { name: 'Decide later' });
            expect(later).toBeDisabled();
            expect(later).toHaveAccessibleDescription(hint);
            expect(later).not.toHaveAttribute('type', 'submit');
            // Said once: no refusal can stack under it, since the button can't be pressed.
            expect(screen.getAllByText(hint)).toHaveLength(1);
            // Confirm can still work, so it's live, and the hint about Decide later doesn't describe it.
            expect(screen.getByRole('button', { name: 'Use the new version' })).toBeEnabled();
            expect(screen.getByRole('button', { name: 'Use the new version' })).not.toHaveAccessibleDescription(hint);
            unmount();
        }
        // While the new derivatives build, Confirm is there, disabled before the live actions, and says why.
        renderInbox(view({ selected: detail({ type: 'replacement', title: 'Replacement building', group: 'waiting', waiting: 'its new derivatives are still building', replacement: { draft: 'other', live: false, decideLater: 'keeps' }, can: { ...open, confirm: false }, primaryUnavailable: REPLACEMENT_HINT.keeps, confirmUnavailable: CONFIRM_UNAVAILABLE.building }) }));
        const confirm = screen.getByRole('button', { name: 'Use the new version' });
        expect(confirm).toBeDisabled();
        expect(confirm).toHaveAccessibleDescription(CONFIRM_UNAVAILABLE.building);
        expect(screen.getByRole('button', { name: 'Decide later' })).toBeEnabled();
        // The live one is described by the hint too, so a keyboard or screen reader hears what it does to the draft.
        expect(screen.getByRole('button', { name: 'Decide later' })).toHaveAccessibleDescription(REPLACEMENT_HINT.keeps);
        const row = confirm.parentElement!;
        expect(within(row).getAllByRole('button').map((button) => button.textContent)).toEqual(['Use the new version', 'Decide later']);
    });

    it("drops a settled missing item's recovery box, which #17's resolved or archived item no longer needs", () => {
        renderInbox(view({ selected: detail({ type: 'missing', status: 'resolved', group: 'settled', can: { approve: false, edit: false, defer: false, dismiss: false, retry: false, reopen: true, confirm: false, bind: false, archive: false }, primaryUnavailable: null }) }));
        expect(screen.queryByRole('heading', { name: 'Still on the site' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Bind' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Archive' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Reopen' })).toBeInTheDocument();
    });

    it('asks which photograph it is only while an ambiguous item is open, with no command to run (m-257)', () => {
        const none = { approve: false, edit: false, defer: false, dismiss: false, retry: false, reopen: false, confirm: false, bind: false, archive: false };
        const { unmount } = renderInbox(view({ selected: detail({ type: 'ambiguous', can: { ...none, dismiss: true }, primaryUnavailable: null, match: { candidates: [], open: true, note: null } }) }));
        const question = screen.getByRole('heading', { name: 'Which photograph is this?' }).closest('section') as HTMLElement;
        expect(within(question).getByRole('button', { name: 'It is a new photograph' })).toBeEnabled();
        expect(question).not.toHaveTextContent(/curation (bind|resolve)/);
        unmount();
        renderInbox(view({ selected: detail({ type: 'ambiguous', status: 'resolved', group: 'settled', resolvedBy: { kind: 'identified' }, can: none, primaryUnavailable: null }) }));
        expect(screen.queryByRole('heading', { name: 'Which photograph is this?' })).toBeNull();
        expect(screen.getByText("The watcher now knows whose file this is, so there's nothing left to decide here.")).toBeInTheDocument();
    });

    it("shows a missing item #17 archived as archived, with no hint about series or description", () => {
        renderInbox(view({ selected: detail({ type: 'missing', status: 'approved', group: 'settled', references: [], can: { approve: false, edit: false, defer: false, dismiss: false, retry: false, reopen: true, confirm: false, bind: false, archive: false }, primaryUnavailable: null }) }));
        expect(screen.getAllByText('Archived').length).toBeGreaterThan(0);
        expect(screen.getByText('Archived, and nothing shows it any more.')).toBeInTheDocument();
        expect(screen.queryByText('Reopen it to change its series, title or description.')).toBeNull();
        expect(screen.queryByRole('heading', { name: 'Still on the site' })).toBeNull();
        // Its Reopen says what it doesn't do (#17).
        expect(screen.getByText("Reopening doesn't undo the archive. The photograph stays archived and out of every series.")).toBeInTheDocument();
    });

    it("never says an archived item's photograph stays archived once its file is back", () => {
        renderInbox(view({ selected: detail({ type: 'missing', status: 'approved', group: 'settled', references: [], fileBack: true, can: { approve: false, edit: false, defer: false, dismiss: false, retry: false, reopen: false, confirm: false, bind: false, archive: false }, primaryUnavailable: null }) }));
        expect(screen.getByText('Back in the library')).toBeInTheDocument();
        expect(screen.queryByText(/stays archived/)).toBeNull();
        expect(screen.queryByRole('button', { name: 'Reopen' })).toBeNull();
    });

    it('words a resolved missing item by its cause, with no Reopen, and quiets its badge in the settled list', () => {
        const settled = item({ type: 'missing', status: 'resolved', group: 'settled', title: 'Source file back' });
        renderInbox(view({ items: [settled], needsJudgment: 0, selected: detail({ type: 'missing', status: 'resolved', group: 'settled', title: 'Source file back', resolvedBy: { kind: 'same-file' }, can: { approve: false, edit: false, defer: false, dismiss: false, retry: false, reopen: false, confirm: false, bind: false, archive: false }, primaryUnavailable: null }) }));
        expect(screen.getByText('The same file came back, so nothing a visitor sees changed.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Reopen' })).toBeNull();
        const row = screen.getByRole('link', { name: /Source file back/ });
        expect(within(row).getByText('Missing source')).toHaveAttribute('data-tone', 'settled');
        expect(within(row).queryByText('Source file missing')).toBeNull();
    });

    it("badges an open missing item by what shows it, and shows no badge when that can't be read", () => {
        const missing = (references: InboxDetail['references']) => detail({ type: 'missing', references, can: { approve: false, edit: true, defer: true, dismiss: false, retry: false, reopen: false, confirm: false, bind: false, archive: false }, primaryUnavailable: MISSING_HINT.open });
        const { unmount } = renderInbox(view({ selected: missing([{ kind: 'revision', id: ACTIVE }]) }));
        expect(screen.getByText('Still live')).toBeInTheDocument();
        expect(screen.queryByText('Draft only')).toBeNull();
        // An open alert stays an alert.
        expect(screen.getAllByText('Missing source').some((badge) => badge.getAttribute('data-tone') === 'alert')).toBe(true);
        unmount();
        renderInbox(view({ selected: missing(null) }));
        expect(screen.queryByText('Still live')).toBeNull();
        expect(screen.queryByText('Draft only')).toBeNull();
    });

    it("never calls a missing photograph published where the live site doesn't show it", () => {
        const can = { approve: false, edit: true, defer: true, dismiss: false, retry: false, reopen: false, confirm: false, bind: true, archive: true };
        renderInbox(view({ selected: detail({ type: 'missing', references: [{ kind: 'series', id: 'ser_draft' }], can, primaryUnavailable: MISSING_HINT.unseen }) }));
        expect(screen.getByText("Its file is missing from the library. Visitors don't see this photograph.")).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Still on the site' })).toBeNull();
        expect(screen.getByText('Archive it')).toBeInTheDocument();
        expect(screen.getByText(ARCHIVE_UNSEEN)).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('Reason for archiving'), { target: { value: 'Gone.' } });
        fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
        expect(screen.getByText('Archive harbor-1.jpg? It leaves every series in the draft.')).toHaveFocus();
        expect(document.querySelector('#item')!.textContent).not.toMatch(/keeps? serving|published photograph|off the public site/);
    });

    it('offers no approve while a pending bind merges the photograph, and says why before any click', () => {
        const hint = "A bind waiting for the watcher's next pass makes this file the new version of harbor/landscape.jpg. Refresh after the watcher runs: this item closes if the bind went through, and you can approve it if it didn't.";
        renderInbox(view({ selected: detail({ bindWaiting: { kind: 'merge', into: 'harbor/landscape.jpg' }, can: { approve: false, edit: true, defer: true, dismiss: true, retry: false, reopen: false, confirm: false, bind: false, archive: false }, primaryUnavailable: hint }) }));
        const approve = screen.getByRole('button', { name: 'Approve into draft' });
        expect(approve).toBeDisabled();
        expect(approve).toHaveAccessibleDescription(hint);
        expect(screen.getByRole('button', { name: 'Decide later' })).toBeEnabled();
        expect(screen.getByRole('button', { name: 'Save edits' })).toBeEnabled();
    });

    it('says on a missing item that a bind waits for the watcher', () => {
        renderInbox(view({ selected: detail({ type: 'missing', bindWaiting: { kind: 'bind', path: 'harbor/landscape.jpg' }, can: { approve: false, edit: true, defer: true, dismiss: false, retry: false, reopen: false, confirm: false, bind: false, archive: false }, primaryUnavailable: MISSING_HINT.open }) }));
        expect(screen.getByText('Bind waiting')).toBeInTheDocument();
        expect(screen.getByText("A bind waiting for the watcher's next pass gives this photograph the file at harbor/landscape.jpg. Refresh after the watcher runs: this item closes once the bind goes through.")).toBeInTheDocument();
    });

    it('says so when the URL names an item the inbox lacks', () => {
        renderInbox(view({ selected: null, missingSelection: EVT(4) }));
        expect(screen.getByText(/isn't in the inbox any more/)).toBeInTheDocument();
    });
});

/** Submit with `button` and wait for the action's answer. */
async function press(button: HTMLElement) {
    await act(async () => {
        fireEvent.click(button);
    });
}

describe('the forms', () => {
    it('send the item, its version, the active revision, and the shown series, and leave an untouched position out', async () => {
        renderInbox();
        await press(screen.getByRole('button', { name: 'Approve into draft' }));
        expect(sent.forms).toEqual([{ action: 'approve', fields: { eventId: EVT(1), version: '3', base: ACTIVE, series: 'ser_harbor', title: '', titleWas: '', descriptionWasText: '', description: '', decorative: 'off', intent: 'approve' } }]);
        expect(await screen.findByText('Done.')).toBeInTheDocument();
    });

    it('send only what the curator changed, and a typed description', async () => {
        renderInbox();
        fireEvent.change(screen.getByRole('combobox', { name: 'Series' }), { target: { value: 'ser_draft' } });
        fireEvent.change(screen.getByRole('textbox', { name: 'Draft description' }), { target: { value: 'Typed by me.' } });
        await press(screen.getByRole('button', { name: 'Save edits' }));
        expect(sent.forms[0]).toEqual({ action: 'edit', fields: { eventId: EVT(1), version: '3', base: ACTIVE, series: 'ser_draft', seriesTouched: '1', title: '', titleWas: '', descriptionWasText: '', description: 'Typed by me.', decorative: 'off', intent: 'edit' } });
    });

    it('name the photographs around each position, and show them, instead of their IDs', () => {
        const named = SERIES.map((option) => ({ ...option, members: option.members.map((member, index) => ({ ...member, name: ['Pier lamps', 'coast-road.jpg'][index], thumbnailUrl: index === 0 ? THUMB(1) : null })) }));
        renderInbox(view({ series: named }));
        const position = screen.getByRole('combobox', { name: 'Position in the series' });
        expect(within(position).getAllByRole('option').map((option) => option.textContent)).toEqual(['At the start', 'At the end', 'After 01, Pier lamps', 'After 02, coast-road.jpg', 'Choose in sequence editor']);
        // Mid-sentence, only the first letter is lowered: the name stays as written.
        expect(screen.getByText(/^Suggested after 01, Pier lamps,/)).toBeInTheDocument();
        fireEvent.change(position, { target: { value: 'editor' } });
        const editor = screen.getByRole('group', { name: 'Place it in Harbor' });
        expect(editor).toHaveTextContent('01 Pier lamps');
        expect(editor.querySelector('img')).toHaveAttribute('src', THUMB(1));
        expect(editor).not.toHaveTextContent('ph_');
    });

    it('send a position picked in the sequence editor', async () => {
        renderInbox();
        fireEvent.change(screen.getByRole('combobox', { name: 'Position in the series' }), { target: { value: 'editor' } });
        const editor = screen.getByRole('group', { name: 'Place it in Harbor' });
        fireEvent.click(within(editor).getByRole('radio', { name: 'At the start' }));
        await press(screen.getByRole('button', { name: 'Approve into draft' }));
        expect(sent.forms[0].fields).toMatchObject({ placement: 'start', series: 'ser_harbor', intent: 'approve' });
        expect(sent.forms[0].fields.seriesTouched).toBeUndefined();
    });

    it('send the decorative flag instead of text', async () => {
        renderInbox();
        fireEvent.click(screen.getByRole('checkbox', { name: /Decorative/ }));
        await press(screen.getByRole('button', { name: 'Approve into draft' }));
        expect(sent.forms[0].fields).toMatchObject({ decorative: 'on' });
        // The disabled field isn't sent; the flag stands for the description.
        expect(sent.forms[0].fields.description).toBeUndefined();
    });

    it('send an unchecked Decorative box as off, with the saved flag, so a saved flag can be cleared', async () => {
        renderInbox(view({ selected: detail({ edits: { description: { kind: 'decorative' }, editedAt: '2026-02-01T00:00:00.000Z', editedBy: 'curator:web' } }) }));
        const box = screen.getByRole('checkbox', { name: /Decorative/ });
        expect(box).toBeChecked();
        fireEvent.click(box);
        await press(screen.getByRole('button', { name: 'Save edits' }));
        expect(sent.forms[0].fields).toMatchObject({ decorative: 'off', descriptionWas: 'decorative', description: '' });
    });

    it('keep the shown series and the sent series the same after a refused answer', async () => {
        sent.answer = { status: 'invalid', action: 'approve', eventId: EVT(1), message: 'The description is plain text, so it can’t hold markup.', serial: 1 };
        renderInbox();
        const series = () => screen.getByRole('combobox', { name: 'Series' }) as HTMLSelectElement;
        fireEvent.change(series(), { target: { value: 'ser_draft' } });
        fireEvent.change(screen.getByRole('textbox', { name: 'Draft description' }), { target: { value: '<b>x</b>' } });
        await press(screen.getByRole('button', { name: 'Approve into draft' }));
        expect(await screen.findByText(/can’t hold markup/)).toBeInTheDocument();
        expect(series().value).toBe('ser_draft');
        sent.answer = null;
        fireEvent.change(screen.getByRole('textbox', { name: 'Draft description' }), { target: { value: 'Fixed.' } });
        await press(screen.getByRole('button', { name: 'Approve into draft' }));
        expect(sent.forms[1].fields.series).toBe(series().value);
    });

    it('send "Leave unassigned" when it is the shown default, as it is with no rules file', async () => {
        renderInbox(view({ selected: detail({ suggestions: { series: { value: null, confidence: 'low', producedBy: 'rules@none', producedAt: '2026-02-01T00:00:00.000Z', evidence: [] }, placement: null } }) }));
        expect(screen.getByRole('combobox', { name: 'Series' })).toHaveValue('unassigned');
        await press(screen.getByRole('button', { name: 'Approve, no series' }));
        expect(sent.forms[0].fields).toMatchObject({ series: 'unassigned', intent: 'approve' });
                expect(sent.forms[0].fields.seriesTouched).toBeUndefined();
    });

    it('name Approve for no series only while the Series list says so', () => {
        renderInbox();
        const choose = (value: string) => fireEvent.change(screen.getByRole('combobox', { name: 'Series' }), { target: { value } });
        choose('unassigned');
        expect(screen.getByRole('button', { name: 'Approve, no series' })).toBeInTheDocument();
        choose('ser_harbor');
        expect(screen.getByRole('button', { name: 'Approve into draft' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Approve, no series' })).toBeNull();
    });

    it('hold the position select disabled with no rules file, saying the photo is left unassigned', () => {
        renderInbox(view({ selected: detail({ suggestions: { series: { value: null, confidence: 'low', producedBy: 'rules@none', producedAt: '2026-02-01T00:00:00.000Z', evidence: [] }, placement: null } }) }));
        const position = screen.getByRole('combobox', { name: 'Position in the series' });
        expect(position).toBeDisabled();
        expect(position).toHaveTextContent('No position: left unassigned');
        expect(position).not.toHaveTextContent('Choose a series first');
    });

    it('fill a reopened item from its photo record and series, so unchecking the flag clears it', async () => {
        const noRules = { series: { value: null, confidence: 'low' as const, producedBy: 'rules@none', producedAt: '2026-02-01T00:00:00.000Z', evidence: [] }, placement: null };
        const approved = [{ action: 'approve', at: '2026-02-01T00:00:00.000Z', by: 'curator:web', detail: '' }, { action: 'reopen', at: '2026-02-01T00:01:00.000Z', by: 'curator:web', detail: '' }];
        renderInbox(view({ selected: detail({ suggestions: noRules, decisions: approved, placed: { alt: { kind: 'decorative' }, seriesIds: ['ser_harbor'] } }) }));
        expect(screen.getByRole('combobox', { name: 'Series' })).toHaveValue('ser_harbor');
        const box = screen.getByRole('checkbox', { name: /Decorative/ });
        expect(box).toBeChecked();
        fireEvent.click(box);
        await press(screen.getByRole('button', { name: 'Approve into draft' }));
        expect(sent.forms[0].fields).toMatchObject({ series: 'ser_harbor', decorative: 'off', descriptionWas: 'decorative', description: '' });
    });

    it('start a reopened item that is no longer placed on the series it was approved into, and send it', async () => {
        const noRules = { series: { value: null, confidence: 'low' as const, producedBy: 'rules@none', producedAt: '2026-02-01T00:00:00.000Z', evidence: [] }, placement: null };
        const approved = [{ action: 'approve', at: '2026-02-01T00:00:00.000Z', by: 'curator:web', detail: '' }, { action: 'reopen', at: '2026-02-01T00:01:00.000Z', by: 'curator:web', detail: '' }];
        renderInbox(view({ selected: detail({ suggestions: noRules, decisions: approved, placed: { alt: { kind: 'described', text: 'Harbor wall at dusk.' }, seriesIds: [] }, lastApprovedSeries: 'ser_harbor' }) }));
        expect(screen.getByRole('combobox', { name: 'Series' })).toHaveValue('ser_harbor');
        // The captions say what the form starts from, not the suggestion it no longer shows.
        expect(screen.getByText('Starts on Harbor, where it was approved.')).toBeInTheDocument();
        expect(screen.queryByText(/Suggested leaving it unassigned/)).toBeNull();
        expect(screen.getByRole('textbox', { name: 'Draft description' })).toHaveAccessibleDescription('The description the photograph has now. Clear it to withdraw it.');
        expect(screen.queryByText(/^Nothing is suggested/)).toBeNull();
        await press(screen.getByRole('button', { name: 'Approve into draft' }));
        expect(sent.forms[0].fields).toMatchObject({ series: 'ser_harbor', intent: 'approve' });
        expect(sent.forms[0].fields.seriesTouched).toBeUndefined();
    });

    it('say nothing of a suggestion where no series rule is set up', () => {
        renderInbox(view({ selected: detail({ suggestions: { series: { value: null, confidence: 'low', producedBy: 'rules@none', producedAt: '2026-02-01T00:00:00.000Z', evidence: ['There is no curation/rules.json, so no series is suggested.'] }, placement: null } }) }));
        expect(screen.queryByText(/series rule|suggested/i)).toBeNull();
        expect(screen.queryByText(/rules@none/)).toBeNull();
        expect(screen.queryByText(/There is no curation\/rules.json/)).toBeNull();
    });

    it('show a refused description by the description field, mark the field, and move focus to it', async () => {
        sent.answer = { status: 'invalid', action: 'approve', eventId: EVT(1), message: 'The description is plain text, so it can’t hold markup.', field: 'description', serial: 1 };
        renderInbox();
        const field = screen.getByRole('textbox', { name: 'Draft description' });
        fireEvent.change(field, { target: { value: '<b>x</b>' } });
        await press(screen.getByRole('button', { name: 'Approve into draft' }));
        expect(field).toHaveAttribute('aria-invalid', 'true');
        expect(field).toHaveAccessibleDescription(/can’t hold markup/);
        expect(field).toHaveFocus();
        // Shown once, by the field, and not again under the buttons.
        expect(screen.getAllByText(/can’t hold markup/)).toHaveLength(1);
        const error = screen.getByText(/can’t hold markup/);
        expect(error.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
        expect(error.compareDocumentPosition(screen.getByRole('checkbox', { name: /Decorative/ })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('put an answer right under the buttons that produced it, above Dismiss', async () => {
        sent.answer = { status: 'stale', action: 'approve', eventId: EVT(1), message: 'This item changed since the page loaded, so nothing was saved.', serial: 1 };
        renderInbox();
        await press(screen.getByRole('button', { name: 'Approve into draft' }));
        const notice = await screen.findByText(/changed since the page loaded/);
        const dismiss = screen.getByText('Dismiss with a reason');
        expect(notice.compareDocumentPosition(screen.getByRole('button', { name: 'Approve into draft' })) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
        expect(notice.compareDocumentPosition(dismiss) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('put a refused dismissal inside Dismiss, by its button', async () => {
        sent.answer = { status: 'refused', action: 'dismiss', eventId: EVT(1), message: 'Something still shows this photograph, so it can’t be dismissed.', serial: 1 };
        renderInbox();
        fireEvent.change(screen.getByRole('textbox', { name: 'Reason' }), { target: { value: 'A duplicate.' } });
        await press(screen.getByRole('button', { name: 'Dismiss' }));
        const notice = await screen.findByText(/can’t be dismissed/);
        expect(notice.closest('details')).not.toBeNull();
    });

    it('fill a reopened item with its reviewed description', () => {
        renderInbox(view({ selected: detail({ placed: { alt: { kind: 'described', text: 'Typed at the first approval.' }, seriesIds: [] } }) }));
        expect(screen.getByRole('textbox', { name: 'Draft description' })).toHaveValue('Typed at the first approval.');
    });

    it('post every form, so a click before hydration never puts the typed text in a URL', () => {
        renderInbox();
        for (const form of document.querySelectorAll('form')) {
            // Refresh and A8's filters are plain GETs of the page, which carry nothing typed.
            if (form.querySelector('[aria-label="Refresh inbox"]') || form.getAttribute('role') === 'search') continue;
            expect(form.getAttribute('method')).toBe('post');
        }
    });

    it('take the description in a box three lines tall that keeps it on one line, as the server stores it', () => {
        renderInbox();
        const field = screen.getByRole('textbox', { name: 'Draft description' });
        expect(field.tagName).toBe('TEXTAREA');
        expect(field).toHaveAttribute('rows', '3');
        // Enter adds no line break, and a pasted one becomes a space.
        expect(fireEvent.keyDown(field, { key: 'Enter' })).toBe(false);
        fireEvent.change(field, { target: { value: 'Harbor at dawn,\nfrom the pier. \r\n\r\n  Fog.' } });
        expect(field).toHaveValue('Harbor at dawn, from the pier. Fog.');
    });

    it('show a stale answer with a way to refresh, and keep what the curator typed', async () => {
        sent.answer = { status: 'stale', action: 'approve', eventId: EVT(1), message: 'This item changed since the page loaded, so nothing was saved.', serial: 1 };
        renderInbox();
        fireEvent.change(screen.getByRole('textbox', { name: 'Draft description' }), { target: { value: 'Still here.' } });
        await press(screen.getByRole('button', { name: 'Approve into draft' }));
        expect(await screen.findByText(/changed since the page loaded/)).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Refresh and review again' })).toHaveAttribute('href', `/curation/inbox?item=${EVT(1)}#item`);
        expect(screen.getByRole('textbox', { name: 'Draft description' })).toHaveValue('Still here.');
    });

    it('keep every button focusable while an action is out, say each is unavailable, and send nothing more', async () => {
        let release = () => undefined as void;
        sent.hold = new Promise<void>((resolve) => (release = resolve));
        try {
            renderInbox();
            const approve = screen.getByRole('button', { name: 'Approve into draft' });
            approve.focus();
            await press(approve);
            // aria-disabled, not disabled: a focused button that turns disabled drops focus to the page's body.
            // The one pressed says what it's doing; the others keep their names, dimmed.
            for (const name of ['Save edits', 'Decide later', 'Approving…', 'Dismiss']) {
                const button = screen.getByRole('button', { name });
                expect(button).toBeEnabled();
                expect(button).toHaveAttribute('aria-disabled', 'true');
                expect(button.hasAttribute('data-off')).toBe(button !== approve);
            }
            expect(approve).toHaveFocus();
            await press(screen.getByRole('button', { name: 'Decide later' }));
            await press(approve);
            expect(sent.forms.map((form) => form.action)).toEqual(['approve']);
        } finally {
            // Let it go even when a check failed, so no later test inherits a pending action.
            await act(async () => release());
        }
        expect(await screen.findByText('Done.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Save edits' })).not.toHaveAttribute('aria-disabled');
        expect(screen.getByRole('button', { name: 'Approve into draft' })).toHaveFocus();
    });

    it('dismiss with a reason, and offer reopen and retry only where they can work', async () => {
        const { unmount } = renderInbox();
        expect(screen.queryByRole('button', { name: 'Reopen' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Retry processing' })).toBeNull();
        fireEvent.change(screen.getByRole('textbox', { name: 'Reason' }), { target: { value: 'A duplicate.' } });
        await press(screen.getByRole('button', { name: 'Dismiss' }));
        expect(sent.forms[0].fields).toMatchObject({ intent: 'dismiss', reason: 'A duplicate.', eventId: EVT(1) });
        unmount();
        renderInbox(view({ selected: detail({ status: 'approved', can: { approve: false, edit: false, defer: false, dismiss: false, retry: false, reopen: true, confirm: false, bind: false, archive: false } }) }));
        expect(screen.getByText('Approved')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Approve into draft' })).toBeNull();
        await press(screen.getByRole('button', { name: 'Reopen' }));
        expect(sent.forms[1].fields).toMatchObject({ intent: 'reopen', version: '3' });
    });
});

describe('confirm, bind and archive (#118)', () => {
    const OPEN = { approve: false, edit: true, defer: true, dismiss: false, retry: false, reopen: false };
    const replacementItem = (overrides: Partial<InboxDetail> = {}) =>
        detail({ type: 'replacement', title: 'Replacement ready', replacement: { draft: 'other', live: false, decideLater: 'keeps' }, can: { ...OPEN, confirm: true, bind: false, archive: false }, primaryUnavailable: REPLACEMENT_HINT.keeps, ...overrides });
    const missingItem = (overrides: Partial<InboxDetail> = {}) =>
        detail({ type: 'missing', title: 'Source file missing', sourcePath: 'harbor/landscape.jpg', references: [{ kind: 'revision', id: ACTIVE }], can: { ...OPEN, confirm: false, bind: true, archive: true }, primaryUnavailable: MISSING_HINT.open, ...overrides });

    it('confirms a replacement from its primary button, with the item, its version and the active revision', async () => {
        renderInbox(view({ selected: replacementItem() }));
        await press(screen.getByRole('button', { name: 'Use the new version' }));
        expect(sent.forms).toEqual([{ action: 'confirm', fields: { eventId: EVT(1), version: '3', base: ACTIVE, intent: 'confirm' } }]);
        expect(await screen.findByText('Done.')).toBeInTheDocument();
    });

    it("moves focus to the answer once the refresh takes away the control that was pressed, so it isn't lost", async () => {
        sent.answer = { status: 'done', action: 'confirm', eventId: EVT(1), message: 'Confirmed the new version into the draft.', serial: 1 };
        const { rerender } = renderInbox(view({ selected: replacementItem() }));
        const confirm = screen.getByRole('button', { name: 'Use the new version' });
        confirm.focus();
        await press(confirm);
        // The refresh: the item is confirmed now, so it offers Reopen alone.
        rerender(tree(view({ selected: replacementItem({ version: 4, status: 'approved', group: 'settled', can: { approve: false, edit: false, defer: false, dismiss: false, retry: false, reopen: true, confirm: false, bind: false, archive: false }, primaryUnavailable: null }) })));
        expect(screen.queryByRole('button', { name: 'Use the new version' })).toBeNull();
        const notice = screen.getByText('Confirmed the new version into the draft.');
        expect(notice.closest('[role="status"]')).toHaveFocus();
    });

    it('binds the file linked at its last path by default, naming its item, not its path', async () => {
        renderInbox(view({ selected: missingItem({ linkedFiles: [{ id: EVT(7), path: 'harbor/landscape.jpg' }] }) }));
        const files = screen.getByRole('group', { name: 'File to bind' });
        const linked = within(files).getByRole('radio', { name: 'harbor/landscape.jpg, the new file at its last path' });
        expect(linked).toBeChecked();
        expect(within(files).getByRole('radio', { name: 'Another file in the library' })).not.toBeChecked();
        expect(screen.getByRole('textbox', { name: 'Library path' })).toHaveAccessibleDescription(LIBRARY_PATH_HINT);
        await press(screen.getByRole('button', { name: 'Bind' }));
        expect(sent.forms[0]).toEqual({ action: 'bind', fields: { eventId: EVT(1), version: '3', base: ACTIVE, bindTo: EVT(7), path: '', intent: 'bind' } });
    });

    it('binds a typed library path instead, choosing "Another file" as the curator types', async () => {
        renderInbox(view({ selected: missingItem({ linkedFiles: [{ id: EVT(7), path: 'harbor/landscape.jpg' }] }) }));
        fireEvent.change(screen.getByRole('textbox', { name: 'Library path' }), { target: { value: 'harbor/landscape-2.jpg' } });
        expect(screen.getByRole('radio', { name: 'Another file in the library' })).toBeChecked();
        await press(screen.getByRole('button', { name: 'Bind' }));
        expect(sent.forms[0].fields).toMatchObject({ bindTo: 'typed', path: 'harbor/landscape-2.jpg', intent: 'bind' });
    });

    it('asks for a path when no file is linked, and offers each of several linked files with none chosen', async () => {
        const { unmount } = renderInbox(view({ selected: missingItem() }));
        expect(screen.queryByRole('group', { name: 'File to bind' })).toBeNull();
        expect(screen.getByRole('textbox', { name: 'Library path' })).toBeRequired();
        fireEvent.change(screen.getByRole('textbox', { name: 'Library path' }), { target: { value: 'elsewhere/landscape.jpg' } });
        await press(screen.getByRole('button', { name: 'Bind' }));
        expect(sent.forms[0].fields).toMatchObject({ bindTo: 'typed', path: 'elsewhere/landscape.jpg' });
        unmount();
        // The page shows each path escaped, as the server gave it, and sends its item's ID, so the server binds the real path.
        renderInbox(view({ selected: missingItem({ linkedFiles: [{ id: EVT(7), path: 'harbor/back\\\\slash.jpg' }, { id: EVT(8), path: 'harbor/\\u202egpj.jpg' }] }) }));
        const radios = within(screen.getByRole('group', { name: 'File to bind' })).getAllByRole('radio');
        expect(radios.map((radio) => radio.getAttribute('value'))).toEqual([EVT(7), EVT(8), 'typed']);
        expect(screen.getByRole('radio', { name: 'harbor/back\\\\slash.jpg' })).toBeInTheDocument();
        expect(screen.getByRole('radio', { name: 'harbor/\\u202egpj.jpg' })).toBeInTheDocument();
        for (const radio of radios) expect(radio).not.toBeChecked();
        fireEvent.click(radios[1]);
        await press(screen.getByRole('button', { name: 'Bind' }));
        expect(sent.forms[1].fields).toMatchObject({ bindTo: EVT(8) });
    });

    it('shows a refused path by the path field, marks it, and moves focus there', async () => {
        sent.answer = { status: 'invalid', action: 'bind', eventId: EVT(1), message: "That isn't a path inside the library. Nothing was saved.", field: 'path', serial: 1 };
        renderInbox(view({ selected: missingItem() }));
        const field = screen.getByRole('textbox', { name: 'Library path' });
        fireEvent.change(field, { target: { value: '../outside.jpg' } });
        await press(screen.getByRole('button', { name: 'Bind' }));
        const error = await screen.findByText("That isn't a path inside the library. Nothing was saved.");
        expect(field).toHaveAttribute('aria-invalid', 'true');
        expect(field).toHaveAccessibleDescription(`That isn't a path inside the library. Nothing was saved. ${LIBRARY_PATH_HINT}`);
        expect(field).toHaveFocus();
        expect(error.closest('details')).not.toBeNull();
        // Said once, by the field.
        expect(screen.getAllByText("That isn't a path inside the library. Nothing was saved.")).toHaveLength(1);
        expect(field).toHaveValue('../outside.jpg');
    });

    it('shows a refusal about the linked files by the files, and moves focus to the first one, not the path field', async () => {
        const message = 'More than one file is linked to this photograph. Choose the one that replaces it. Nothing was saved.';
        sent.answer = { status: 'invalid', action: 'bind', eventId: EVT(1), message, field: 'bindTo', serial: 1 };
        renderInbox(view({ selected: missingItem({ linkedFiles: [{ id: EVT(7), path: 'harbor/a.jpg' }, { id: EVT(8), path: 'harbor/b.jpg' }] }) }));
        await press(screen.getByRole('button', { name: 'Bind' }));
        await screen.findByText(message);
        const files = screen.getByRole('group', { name: 'File to bind' });
        expect(files).toHaveAccessibleDescription(message);
        expect(within(files).getAllByRole('radio')[0]).toHaveFocus();
        expect(screen.getByRole('textbox', { name: 'Library path' })).not.toHaveAttribute('aria-invalid');
        expect(screen.getAllByText(message)).toHaveLength(1);
    });

    it("says after a bind that it's waiting for the watcher, not done, and once the page refreshes, shows the bind waiting with no Bind or Archive", async () => {
        const waiting = bindAnswer('harbor/landscape.jpg', false);
        sent.answer = { status: 'done', action: 'bind', eventId: EVT(1), message: waiting, serial: 1 };
        const { rerender } = renderInbox(view({ selected: missingItem({ linkedFiles: [{ id: EVT(7), path: 'harbor/landscape.jpg' }] }) }));
        const bind = screen.getByRole('button', { name: 'Bind' });
        bind.focus();
        await press(bind);
        const notice = (await screen.findByText(waiting)).closest('[data-state]')!;
        // The waiting tone, not the done one: nothing has changed yet.
        expect(notice).toHaveAttribute('data-tone', 'change');
        expect(notice.closest('details')).not.toBeNull();
        expect(screen.queryByText(/^Bound|^Done/)).toBeNull();
        // The refresh: the bind waits for the watcher, so the item stays open, with nothing more to bind or archive.
        rerender(tree(view({ selected: missingItem({ version: 4, bindWaiting: { kind: 'bind', path: 'harbor/landscape.jpg' }, linkedFiles: [], can: { ...OPEN, confirm: false, bind: false, archive: false }, primaryUnavailable: MISSING_HINT.bindWaiting }) })));
        expect(screen.getByText('Bind waiting')).toBeInTheDocument();
        expect(screen.getByText(MISSING_HINT.bindWaiting)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Bind' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Archive' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Decide later' })).toBeEnabled();
        // The answer stays up, under the buttons now, and takes the focus the vanished Bind had.
        const moved = screen.getByText(waiting);
        expect(moved.closest('details')).toBeNull();
        expect(moved.closest('[role="status"]')).toHaveFocus();
    });

    it('archives only with a reason and a second explicit confirm, saying plainly that it is a takedown at the next publish', async () => {
        renderInbox(view({ selected: missingItem() }));
        expect(screen.getByText(ARCHIVE_TAKEDOWN)).toBeInTheDocument();
        const archive = screen.getByRole('button', { name: 'Archive' });
        expect(archive).toHaveAttribute('type', 'button');
        expect(archive).toHaveAttribute('aria-expanded', 'false');
        expect(archive).toHaveAccessibleDescription(ARCHIVE_TAKEDOWN);
        // No reason: the field says so, and nothing is sent or asked.
        fireEvent.click(archive);
        const reason = screen.getByRole('textbox', { name: 'Reason for archiving' });
        expect(reason).toHaveAccessibleDescription('Archiving needs a reason.');
        expect(reason).toHaveAttribute('aria-invalid', 'true');
        expect(reason).toHaveFocus();
        expect(screen.queryByRole('button', { name: 'Yes, archive it' })).toBeNull();
        // With a reason, the second step asks about this file, by name.
        fireEvent.change(reason, { target: { value: 'Gone for good.' } });
        fireEvent.click(archive);
        expect(screen.queryByText('Archiving needs a reason.')).toBeNull();
        expect(archive).toHaveAttribute('aria-expanded', 'true');
        const question = screen.getByText(archiveQuestion('landscape.jpg'));
        expect(question).toHaveFocus();
        const step = screen.getByRole('group', { name: archiveQuestion('landscape.jpg') });
        expect(within(step).getAllByRole('button').map((button) => button.textContent)).toEqual(['Cancel', 'Yes, archive it']);
        expect(sent.forms).toEqual([]);
        await press(within(step).getByRole('button', { name: 'Yes, archive it' }));
        expect(sent.forms).toEqual([{ action: 'archive', fields: { eventId: EVT(1), version: '3', base: ACTIVE, reason: 'Gone for good.', confirmed: 'yes', intent: 'archive' } }]);
    });

    it('announces a missing reason in the polite live region, from the Archive button and from Enter in the empty field', () => {
        renderInbox(view({ selected: missingItem() }));
        const reason = screen.getByRole('textbox', { name: 'Reason for archiving' });
        const region = reason.closest('details')!.querySelector('[role="status"]')!;
        // Enter in the field, where focus already is, so only the live region can say it.
        reason.focus();
        fireEvent.keyDown(reason, { key: 'Enter' });
        expect(region).toHaveTextContent('Archiving needs a reason.');
        expect(reason).toHaveFocus();
        expect(reason).toHaveAccessibleDescription('Archiving needs a reason.');
        // Again from the Archive button: the field takes focus once the error describes it, and the region says it again.
        const first = region.firstElementChild;
        fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
        expect(region).toHaveTextContent('Archiving needs a reason.');
        expect(region.firstElementChild).not.toBe(first);
        expect(reason).toHaveFocus();
        // Said once on screen: the region's copy is for screen readers.
        expect(screen.getAllByText('Archiving needs a reason.').filter((node) => !node.closest('[role="status"]'))).toHaveLength(1);
    });

    it('cancels the second step, sending nothing, and puts focus back on Archive', () => {
        renderInbox(view({ selected: missingItem() }));
        fireEvent.change(screen.getByRole('textbox', { name: 'Reason for archiving' }), { target: { value: 'Gone for good.' } });
        const archive = screen.getByRole('button', { name: 'Archive' });
        fireEvent.click(archive);
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(archive).toHaveAttribute('aria-expanded', 'false');
        expect(archive).toHaveFocus();
        expect(screen.queryByRole('button', { name: 'Yes, archive it' })).toBeNull();
        // Pressing Archive again collapses the step too.
        fireEvent.click(archive);
        fireEvent.click(archive);
        expect(screen.queryByRole('button', { name: 'Yes, archive it' })).toBeNull();
        expect(sent.forms).toEqual([]);
    });

    it("names the archive's reason apart from Dismiss's, so both have names of their own", () => {
        renderInbox(view({ selected: missingItem({ references: [], can: { ...OPEN, dismiss: true, confirm: false, bind: true, archive: true } }) }));
        expect(screen.getByRole('textbox', { name: 'Reason' })).toBeInTheDocument();
        expect(screen.getByRole('textbox', { name: 'Reason for archiving' })).toBeInTheDocument();
    });

    it("shows a refused archive inside Archive, and keep each of its buttons focusable while it's out", async () => {
        let release = () => undefined as void;
        sent.hold = new Promise<void>((resolve) => (release = resolve));
        sent.answer = { status: 'refused', action: 'archive', eventId: EVT(1), message: "A bind waiting for the watcher's next pass gives this photograph a file, so it can't be archived yet.", serial: 1 };
        try {
            renderInbox(view({ selected: missingItem() }));
            fireEvent.change(screen.getByRole('textbox', { name: 'Reason for archiving' }), { target: { value: 'Gone for good.' } });
            fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
            const yes = screen.getByRole('button', { name: 'Yes, archive it' });
            yes.focus();
            await press(yes);
            for (const name of ['Archiving…', 'Bind']) expect(screen.getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true');
            expect(yes).toHaveFocus();
        } finally {
            await act(async () => release());
        }
        expect((await screen.findByText(/can't be archived yet/)).closest('details')).not.toBeNull();
    });
});

describe('thumbnails in the list', () => {
    it('show the ready set\'s w400 WebP at a fixed size, lazily, with an empty alt beside the file name', () => {
        renderInbox();
        const row = screen.getByRole('link', { name: /New photograph/ });
        const thumb = row.querySelector('img')!;
        expect(thumb).toHaveAttribute('src', THUMB(9));
        expect(thumb.getAttribute('src')).toMatch(/^\/api\/curation\/media\/.+\/w400\.webp$/);
        expect(thumb).toHaveAttribute('alt', '');
        expect(thumb).toHaveAttribute('loading', 'lazy');
        expect(thumb).toHaveAttribute('width', '56');
        expect(thumb).toHaveAttribute('height', '56');
        // The file name names the row, not the picture.
        expect(row).toHaveAccessibleName(/harbor-1\.jpg/);
        expect(within(row).queryByRole('img')).toBeNull();
    });

    it('hold the place with a neutral square when no set is ready', () => {
        renderInbox(view({ items: [item({ type: 'processing-failure', title: 'Processing failed', photoId: null, shortId: 'no photo ID', thumbnailUrl: null })], selected: null, needsJudgment: 1 }));
        const row = screen.getByRole('link', { name: /Processing failure/ });
        expect(row.querySelector('img')).toBeNull();
        const placeholder = row.querySelector('[data-thumb="none"]')!;
        expect(placeholder).toHaveAttribute('aria-hidden', 'true');
        expect(row.firstElementChild).toBe(placeholder);
    });
});

describe('one item at a time on a phone', () => {
    it('links every row to its item, and names each row for the way back', () => {
        renderInbox(view({ items: [item(), item({ id: EVT(2) })] }));
        const rows = screen.getAllByRole('link', { name: /New photograph/ });
        expect(rows.map((row) => row.id)).toEqual([`row-${EVT(1)}`, `row-${EVT(2)}`]);
        expect(rows.map((row) => row.dataset.row)).toEqual([EVT(1), EVT(2)]);
    });

    it('offers Back to inbox for an item the inbox no longer has', () => {
        renderInbox(view({ selected: null, missingSelection: EVT(4) }));
        expect(screen.getByRole('link', { name: 'Back to inbox' })).toHaveAttribute('href', '/curation/inbox');
    });

    it('remembers the row a tap leaves the list from, and how far down the list was', () => {
        renderInbox(view({ items: [item(), item({ id: EVT(2) })] }));
        window.scrollY = 640;
        try {
            const row = screen.getAllByRole('link', { name: /New photograph/ })[1];
            row.addEventListener('click', (event) => event.preventDefault(), { once: true });
            fireEvent.click(within(row).getByText('New photograph'));
            expect(JSON.parse(window.sessionStorage.getItem('curation-inbox:return')!)).toEqual({ id: EVT(2), scrollY: 640 });
        } finally {
            window.scrollY = 0;
        }
    });

    it('returns Back to inbox to the remembered scroll, with the row it came from focused', () => {
        const scrolledTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
        // In view once scrolled back, so nothing else moves it.
        const box = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: 200, bottom: 272, left: 0, right: 390, width: 390, height: 72, x: 0, y: 200, toJSON: () => ({}) });
        const scrolled = vi.fn();
        const original = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = scrolled;
        rememberRow(EVT(2), 640);
        window.location.hash = `#row-${EVT(2)}`;
        try {
            renderInbox(view({ items: [item(), item({ id: EVT(2) })] }), true);
            expect(scrolledTo).toHaveBeenCalledWith(0, 640);
            expect(scrolled.mock.contexts).not.toContain(document.getElementById(`row-${EVT(2)}`));
            expect(document.getElementById(`row-${EVT(2)}`)).toHaveFocus();
        } finally {
            window.location.hash = '';
            scrolledTo.mockRestore();
            box.mockRestore();
            Element.prototype.scrollIntoView = original;
        }
    });

    it('scrolls a row it has no memory of into view, and focuses it', () => {
        const scrolled = vi.fn();
        const original = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = scrolled;
        window.location.hash = `#row-${EVT(2)}`;
        try {
            renderInbox(view({ items: [item(), item({ id: EVT(2) })] }), true);
            const row = document.getElementById(`row-${EVT(2)}`)!;
            expect(scrolled.mock.contexts).toContain(row);
            expect(row).toHaveFocus();
        } finally {
            window.location.hash = '';
            Element.prototype.scrollIntoView = original;
        }
    });

    it('leaves a plain visit to the list alone', () => {
        const scrolledTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
        rememberRow(EVT(2), 640);
        try {
            renderInbox(view({ items: [item(), item({ id: EVT(2) })] }), true);
            expect(scrolledTo).not.toHaveBeenCalled();
            expect(document.getElementById(`row-${EVT(2)}`)).not.toHaveFocus();
        } finally {
            scrolledTo.mockRestore();
        }
    });
});

// #248: Back to inbox goes back to the list the item was opened from, its page and filters kept, and the row it came
// from focused. When that row isn't on the page any more, focus goes to the list's heading.
describe('Back to inbox keeps the list it came from', () => {
    /** 60 items, so the list runs to two pages of 50. */
    const sixty = () => Array.from({ length: 60 }, (_, index) => item({ id: EVT(index + 1), sourcePath: `trips/harbor-${index + 1}.jpg` }));
    const onPageTwo = (overrides: Partial<Extract<InboxView, { state: 'ready' }>> = {}) => view({ items: sixty(), needsJudgment: 60, selected: detail({ id: EVT(55) }), ...overrides });
    type Query = { status: 'open' | null; type: 'new' | null; page: number };
    const backHref = (v: ReturnType<typeof view>, query: Query) => {
        const { unmount } = render(
            <main>
                <InboxList view={v} query={query} />
                <InboxDetailView view={v} query={query} />
            </main>,
        );
        const href = screen.getByRole('link', { name: 'Back to inbox' }).getAttribute('href');
        unmount();
        return href;
    };

    it('keeps the page, from list page 2', () => {
        expect(backHref(onPageTwo(), { status: null, type: null, page: 2 })).toBe(`/curation/inbox?page=2#row-${EVT(55)}`);
    });

    it('keeps the filters, from a filtered list', () => {
        expect(backHref(view({ items: [item(), item({ id: EVT(2) })] }), { status: 'open', type: 'new', page: 1 })).toBe(`/curation/inbox?status=open&type=new#row-${EVT(1)}`);
    });

    it('keeps both, from page 2 of a filtered list, and a page past the end is the last page, as the list shows it', () => {
        expect(backHref(onPageTwo(), { status: 'open', type: 'new', page: 2 })).toBe(`/curation/inbox?status=open&type=new&page=2#row-${EVT(55)}`);
        expect(backHref(onPageTwo(), { status: 'open', type: 'new', page: 9 })).toBe(`/curation/inbox?status=open&type=new&page=2#row-${EVT(55)}`);
        // The filters keep 1 item, so the one page there is.
        expect(backHref(view({ items: [item(), item({ id: EVT(2), type: 'replacement' })] }), { status: null, type: 'new', page: 2 })).toBe(`/curation/inbox?type=new#row-${EVT(1)}`);
    });

    it('keeps them for an item the inbox no longer has, with no row to land on', () => {
        expect(backHref(onPageTwo({ selected: null, missingSelection: EVT(99) }), { status: 'open', type: null, page: 2 })).toBe('/curation/inbox?status=open&page=2');
    });

    it("focuses the list's heading when the row the URL names isn't on this page", () => {
        window.location.hash = `#row-${EVT(99)}`;
        try {
            renderInbox(view({ items: [item(), item({ id: EVT(2) })] }), true);
            const heading = screen.getByRole('heading', { level: 1, name: 'Curation inbox' });
            expect(heading).toHaveFocus();
            // Focusable by script only: it stays out of the tab order.
            expect(heading).toHaveAttribute('tabindex', '-1');
        } finally {
            window.location.hash = '';
        }
    });

    it("leaves the browser's Back alone when the row it remembers isn't on this page", () => {
        const entries = vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type: 'back_forward' } as unknown as PerformanceEntry]);
        rememberRow(EVT(99), 640);
        try {
            renderInbox(view({ items: [item(), item({ id: EVT(2) })] }), true);
            expect(document.activeElement).toBe(document.body);
        } finally {
            entries.mockRestore();
        }
    });
});

describe('moving on after a decision', () => {
    const three = () => [item(), item({ id: EVT(2), sourcePath: 'trips/harbor-2.jpg' }), item({ id: EVT(3), sourcePath: 'trips/harbor-3.jpg' })];
    /** The page as the refresh after a finished action shows it: the item decided, at its next version. */
    const decided = (items: InboxItem[], status: 'approved' | 'deferred', open: string[]) => {
        const group = status === 'approved' ? ('settled' as const) : ('deferred' as const);
        const refreshed = items.map((entry) => (entry.id === EVT(1) ? { ...entry, status, group, version: 4 } : open.includes(entry.id) ? entry : { ...entry, status: 'approved' as const, group: 'settled' as const }));
        return view({ items: refreshed, needsJudgment: open.length, selected: detail({ status, group, version: 4, can: { approve: false, edit: status === 'deferred', defer: false, dismiss: status === 'deferred', retry: false, reopen: true, confirm: false, bind: false, archive: false } }) });
    };

    it('opens the next item that needs a decision once the approval is in, and carries the answer there', async () => {
        const replace = vi.spyOn(navigation, 'replace').mockImplementation(() => undefined);
        try {
            const { rerender } = renderInbox(view({ items: three(), needsJudgment: 3 }));
            await press(screen.getByRole('button', { name: 'Approve into draft' }));
            // The answer alone doesn't move the page: the refresh that follows it says what's left.
            expect(replace).not.toHaveBeenCalled();
            await act(async () => rerender(tree(decided(three(), 'approved', [EVT(2), EVT(3)]))));
            expect(replace).toHaveBeenCalledTimes(1);
            expect(replace).toHaveBeenCalledWith(`/curation/inbox?item=${EVT(2)}#item`);
            // The answer names the file it decided, since the page it opens shows another.
            expect(JSON.parse(window.sessionStorage.getItem('curation-inbox:arrival')!)).toMatchObject({
                to: EVT(2),
                from: EVT(1),
                fromName: 'harbor-1.jpg',
                message: 'Approved harbor-1.jpg into the draft. Nothing is published until you publish.',
            });
            // Back to inbox from there returns to that item's row.
            expect(JSON.parse(window.sessionStorage.getItem('curation-inbox:return')!)).toMatchObject({ id: EVT(2) });
        } finally {
            replace.mockRestore();
        }
    });

    it('skips an item someone else decided meanwhile', async () => {
        const replace = vi.spyOn(navigation, 'replace').mockImplementation(() => undefined);
        try {
            const { rerender } = renderInbox(view({ items: three(), needsJudgment: 3 }));
            await press(screen.getByRole('button', { name: 'Decide later' }));
            // The CLI approved the second one while this one was open.
            await act(async () => rerender(tree(decided(three(), 'deferred', [EVT(3)]))));
            expect(replace).toHaveBeenCalledWith(`/curation/inbox?item=${EVT(3)}#item`);
            expect(sent.forms[0].fields.intent).toBe('defer');
        } finally {
            replace.mockRestore();
        }
    });

    it('opens the empty inbox when nothing else needs a decision', async () => {
        const replace = vi.spyOn(navigation, 'replace').mockImplementation(() => undefined);
        try {
            const { rerender } = renderInbox(view({ items: three(), needsJudgment: 3 }));
            await press(screen.getByRole('button', { name: 'Approve into draft' }));
            await act(async () => rerender(tree(decided(three(), 'approved', []))));
            expect(replace).toHaveBeenCalledWith('/curation/inbox');
            expect(JSON.parse(window.sessionStorage.getItem('curation-inbox:arrival')!)).toMatchObject({ to: null, from: EVT(1) });
        } finally {
            replace.mockRestore();
        }
    });

    it('stays on the item after Save edits, Reopen, or an answer that wrote nothing', async () => {
        const replace = vi.spyOn(navigation, 'replace').mockImplementation(() => undefined);
        try {
            const { rerender, unmount } = renderInbox(view({ items: three(), needsJudgment: 3 }));
            await press(screen.getByRole('button', { name: 'Save edits' }));
            await act(async () => rerender(tree(view({ items: three(), needsJudgment: 3, selected: detail({ version: 4 }) }))));
            unmount();
            sent.answer = { status: 'stale', action: 'approve', eventId: EVT(1), message: 'This item changed since the page loaded, so nothing was saved.', serial: 1 };
            const stale = renderInbox(view({ items: three(), needsJudgment: 3 }));
            await press(screen.getByRole('button', { name: 'Approve into draft' }));
            await act(async () => stale.rerender(tree(view({ items: three(), needsJudgment: 3, selected: detail({ version: 5, status: 'deferred' }) }))));
            stale.unmount();
            sent.answer = null;
            const approved = view({ items: three(), needsJudgment: 2, selected: detail({ status: 'approved', group: 'settled', can: { approve: false, edit: false, defer: false, dismiss: false, retry: false, reopen: true, confirm: false, bind: false, archive: false } }) });
            const reopen = renderInbox(approved);
            await press(screen.getByRole('button', { name: 'Reopen' }));
            await act(async () => reopen.rerender(tree(view({ items: three(), needsJudgment: 3, selected: detail({ version: 4 }) }))));
            expect(replace).not.toHaveBeenCalled();
            expect(await screen.findByText('Done.')).toBeInTheDocument();
        } finally {
            replace.mockRestore();
        }
    });

    /** An answer an approval or Decide later carried to the page it opens. */
    const carry = (to: string | null, fields: Partial<{ from: string; fromName: string; message: string; at: number; noSeries: boolean }> = {}) =>
        window.sessionStorage.setItem(
            'curation-inbox:arrival',
            JSON.stringify({ to, from: EVT(5), fromName: 'harbor-0.jpg', message: 'Approved harbor-0.jpg into the draft. Nothing is published until you publish.', at: Date.now(), ...fields }),
        );
    const strip = () => document.querySelector<HTMLElement>('#item [role="status"]')!;

    it('leads from an approval with no series back to its item, to put it in one', () => {
        carry(EVT(1), { noSeries: true });
        renderInbox();
        expect(within(strip()).getByRole('link', { name: 'Put harbor-0.jpg in a series' })).toHaveAttribute('href', `/curation/inbox?item=${EVT(5)}#item`);
        expect(strip().querySelector('[data-tone="change"]')).not.toBeNull();
    });

    it('says at the top of the next item what was done, naming the file, with the way back to it', () => {
        carry(EVT(1));
        renderInbox();
        const answer = strip();
        expect(answer).toHaveAttribute('aria-live', 'polite');
        expect(answer).toHaveTextContent(/^Approved harbor-0\.jpg into the draft\. Nothing is published until you publish\.Open harbor-0\.jpg again$/);
        expect(within(answer).getByRole('link', { name: 'Open harbor-0.jpg again' })).toHaveAttribute('href', `/curation/inbox?item=${EVT(5)}#item`);
        // Above the photograph and the form: right after Back to inbox, before anything else in the item.
        const item = document.getElementById('item')!;
        const children = [...item.children];
        expect(children.indexOf(answer)).toBe(children.indexOf(screen.getByRole('link', { name: 'Back to inbox' })) + 1);
        expect(answer.compareDocumentPosition(screen.getByRole('img', { name: /^Candidate photograph/ })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        // It's the only copy, so it's read once, and there's no "Next up": the heading under it names this item.
        expect(screen.getAllByText(/Approved harbor-0\.jpg/)).toHaveLength(1);
        expect(screen.queryByText(/Next up/)).toBeNull();
        // Read once.
        expect(window.sessionStorage.getItem('curation-inbox:arrival')).toBeNull();
    });

    it('lands on the item again once the strip is in it, so scroll anchoring never leaves the strip above the screen', () => {
        const scrolled = vi.fn();
        const original = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = scrolled;
        window.location.hash = '#item';
        carry(EVT(1));
        try {
            renderInbox();
            expect(strip()).toHaveTextContent(/^Approved harbor-0\.jpg/);
            // LandOnItem's landing, then the strip's, after it rendered.
            expect(scrolled.mock.contexts).toEqual([document.getElementById('item'), document.getElementById('item')]);
            expect(scrolled).toHaveBeenLastCalledWith({ block: 'start' });
        } finally {
            window.location.hash = '';
            Element.prototype.scrollIntoView = original;
        }
    });

    it('keeps the answer under Strict Mode, whose second effect run finds the storage already read', () => {
        carry(EVT(1));
        render(<StrictMode>{tree(view())}</StrictMode>);
        expect(strip()).toHaveTextContent(/^Approved harbor-0\.jpg into the draft\./);
    });

    it('leaves the answer up until the next action on the item, whose own answer shows by the buttons', async () => {
        carry(EVT(1));
        renderInbox();
        expect(strip()).toHaveTextContent(/^Approved harbor-0\.jpg/);
        await press(screen.getByRole('button', { name: 'Save edits' }));
        expect(strip()).toBeEmptyDOMElement();
        expect(await screen.findByText('Done.')).toBeInTheDocument();
    });

    it('ignores an answer meant for another item, or left over from an earlier visit', () => {
        carry(EVT(2), { fromName: 'x.jpg' });
        const { unmount } = renderInbox();
        expect(screen.queryByText(/x\.jpg/)).toBeNull();
        expect(strip()).toBeEmptyDOMElement();
        unmount();
        carry(EVT(1), { fromName: 'x.jpg', at: Date.now() - 60_000 });
        renderInbox();
        expect(screen.queryByText(/x\.jpg/)).toBeNull();
    });

    it('shows the empty state after the last decision, says what was done, and moves focus there', () => {
        carry(null, { from: EVT(1), fromName: 'harbor-1.jpg', message: 'Left harbor-1.jpg for later. Nothing in the draft changed.' });
        renderInbox(view({ items: [item({ status: 'deferred', group: 'deferred' })], needsJudgment: 0, selected: null }), true);
        // Said once: the line that takes focus already says nothing requires judgment.
        // A8's bulk form has its own named region, empty until a bulk action answers.
        expect(screen.getAllByRole('status').filter((region) => !region.hasAttribute('aria-label'))).toHaveLength(1);
        expect(screen.getAllByRole('status').find((region) => !region.hasAttribute('aria-label'))).toHaveTextContent(/^Left harbor-1\.jpg for later\. Nothing in the draft changed\.Open harbor-1\.jpg again$/);
        expect(screen.getByRole('status', { name: 'Bulk answer' })).toBeEmptyDOMElement();
        expect(screen.getByRole('link', { name: 'Open harbor-1.jpg again' })).toHaveAttribute('href', `/curation/inbox?item=${EVT(1)}#item`);
        expect(screen.getByText('Nothing needs a decision right now.')).toHaveFocus();
        // The wide screen's detail side says it quietly too, rather than opening an item nobody needs to decide.
        expect(screen.getByRole('region', { name: 'Item' })).toHaveTextContent('Nothing left to decide. Pick an item from the list to look at it again.');
        expect(screen.getByRole('heading', { name: 'Left for later' })).toBeInTheDocument();
    });

    it('still shows the last answer at the top of the list when a new item arrived before the page loaded', () => {
        carry(null, { from: EVT(5), fromName: 'harbor-0.jpg' });
        // The watcher opened EVT(1) in between, so something needs judgment and a wide screen selects it.
        renderInbox(view(), true);
        const answer = document.querySelector<HTMLElement>('#inbox-list [role="status"]')!;
        expect(answer).toHaveTextContent(/^Approved harbor-0\.jpg into the draft\./);
        expect(within(answer).getByRole('link', { name: 'Open harbor-0.jpg again' })).toBeInTheDocument();
        // Read once, and not by the selected item's own strip.
        expect(strip()).toBeEmptyDOMElement();
        expect(window.sessionStorage.getItem('curation-inbox:arrival')).toBeNull();
        // Focus isn't taken: the empty state it would go to isn't there.
        expect(document.body).toHaveFocus();
    });

    it('leaves an answer for the empty state alone on an item page', () => {
        carry(null);
        renderInbox();
        expect(screen.queryByText(/harbor-0\.jpg/)).toBeNull();
        expect(window.sessionStorage.getItem('curation-inbox:arrival')).not.toBeNull();
    });
});

describe('acting from the plain inbox URL', () => {
    const three = () => [item(), item({ id: EVT(2), sourcePath: 'trips/harbor-2.jpg' }), item({ id: EVT(3), sourcePath: 'trips/harbor-3.jpg' })];
    // As Next's router leaves the history entry: its own state, which its patched replaceState passes through unsynced.
    const at = (url: string) => window.history.replaceState({ __NA: true }, '', url);

    it("names the item in the URL before sending, so the refresh after the action shows it again and moving on runs", async () => {
        at('/curation/inbox');
        const replace = vi.spyOn(navigation, 'replace').mockImplementation(() => undefined);
        const pinned = vi.spyOn(window.history, 'replaceState');
        try {
            // A wide screen on /curation/inbox selects the first item that needs judgment.
            const { rerender } = renderInbox(view({ items: three(), needsJudgment: 3 }), true);
            await press(screen.getByRole('button', { name: 'Approve into draft' }));
            // Not Next's history state, so its router takes the new URL, the one the action posts to.
            expect(pinned).toHaveBeenCalledWith(null, '', `/curation/inbox?item=${EVT(1)}#item`);
            // Before the action is called, so it goes out from the URL that names the item.
            expect(sent.urls).toEqual([`/curation/inbox?item=${EVT(1)}#item`]);
            expect(window.location.search).toBe(`?item=${EVT(1)}`);
            expect(sent.forms).toHaveLength(1);
            // The refresh now shows the same item, at its next version, and the page moves on from it.
            const refreshed = three().map((entry) => (entry.id === EVT(1) ? { ...entry, status: 'approved' as const, group: 'settled' as const, version: 4 } : entry));
            await act(async () =>
                rerender(tree(view({ items: refreshed, needsJudgment: 2, selected: detail({ status: 'approved', group: 'settled', version: 4, can: { approve: false, edit: false, defer: false, dismiss: false, retry: false, reopen: true, confirm: false, bind: false, archive: false } }) }))),
            );
            expect(replace).toHaveBeenCalledWith(`/curation/inbox?item=${EVT(2)}#item`);
        } finally {
            pinned.mockRestore();
            replace.mockRestore();
            at('/');
        }
    });

    it('puts the scroll back once a finished action that stays has its answer and its refresh in', async () => {
        at('/curation/inbox');
        const scrolledTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
        const y = vi.spyOn(window, 'scrollY', 'get').mockReturnValue(457);
        try {
            const { rerender } = renderInbox(view({ items: three(), needsJudgment: 3 }), true);
            await press(screen.getByRole('button', { name: 'Save edits' }));
            expect(await screen.findByText('Done.')).toBeInTheDocument();
            // The answer alone moved nothing yet: the refresh, which is what scrolls the page, hasn't landed.
            expect(scrolledTo).not.toHaveBeenCalled();
            await act(async () => rerender(tree(view({ items: three(), needsJudgment: 3, selected: detail({ version: 4 }) }), true)));
            expect(scrolledTo).toHaveBeenCalledTimes(1);
            expect(scrolledTo).toHaveBeenCalledWith({ top: 457, behavior: 'instant' });
            // Once only: later renders leave the curator's scrolling alone.
            await act(async () => rerender(tree(view({ items: three(), needsJudgment: 3, selected: detail({ version: 4 }) }), true)));
            expect(scrolledTo).toHaveBeenCalledTimes(1);
        } finally {
            y.mockRestore();
            scrolledTo.mockRestore();
            at('/');
        }
    });

    it('leaves the scroll alone after an answer that wrote nothing, which refreshes nothing', async () => {
        at('/curation/inbox');
        const scrolledTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
        sent.answer = { status: 'stale', action: 'approve', eventId: EVT(1), message: 'This item changed since the page loaded, so nothing was saved.', serial: 1 };
        try {
            const { rerender } = renderInbox(view({ items: three(), needsJudgment: 3 }), true);
            await press(screen.getByRole('button', { name: 'Approve into draft' }));
            expect(await screen.findByText(/changed since the page loaded/)).toBeInTheDocument();
            // A later render, say from the curator's own refresh, is no reason to move the page either.
            await act(async () => rerender(tree(view({ items: three(), needsJudgment: 3, selected: detail({ version: 4 }) }), true)));
            expect(scrolledTo).not.toHaveBeenCalled();
        } finally {
            scrolledTo.mockRestore();
            at('/');
        }
    });

    it('leaves the URL alone when it already names the item', async () => {
        at(`/curation/inbox?item=${EVT(1)}`);
        const pinned = vi.spyOn(window.history, 'replaceState');
        try {
            renderInbox(view({ items: three(), needsJudgment: 3 }));
            await press(screen.getByRole('button', { name: 'Decide later' }));
            expect(pinned).not.toHaveBeenCalled();
            expect(sent.forms[0].fields.intent).toBe('defer');
        } finally {
            pinned.mockRestore();
            at('/');
        }
    });
});

describe("a phone's list view", () => {
    /** The stylesheet's phone width, matched or not, for this test's matchMedia. */
    const width = (phone: boolean) => {
        const listeners = new Set<() => void>();
        const list = { matches: phone, media: '(max-width: 767px), (max-width: 1023px) and (max-height: 29.99rem)', addEventListener: (_: string, fn: () => void) => listeners.add(fn), removeEventListener: (_: string, fn: () => void) => listeners.delete(fn) };
        const spy = vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => (query === '(max-width: 767px), (max-width: 1023px) and (max-height: 29.99rem)' ? list : { matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }) as unknown as MediaQueryList);
        return {
            spy,
            resize(next: boolean) {
                list.matches = next;
                for (const fn of listeners) fn();
            },
        };
    };

    it("marks no row current, since no item is open there, and a wide screen keeps the selected item's mark", () => {
        const media = width(true);
        try {
            renderInbox(view({ items: [item(), item({ id: EVT(2) })] }), true);
            const rows = screen.getAllByRole('link', { name: /New photograph/ });
            expect(rows.filter((row) => row.hasAttribute('aria-current'))).toHaveLength(0);
            // Widened, the item shows beside the list again, and so does its mark.
            act(() => media.resize(false));
            expect(rows[0]).toHaveAttribute('aria-current', 'true');
        } finally {
            media.spy.mockRestore();
        }
    });

    it('refreshes the list view as the list, and an item page as that item', () => {
        const refreshed = () => new FormData(screen.getByRole('button', { name: 'Refresh inbox' }).closest('form')!).get('item');
        const list = renderInbox(view({ items: [item(), item({ id: EVT(2) })] }), true);
        // The server still selects the first item for a wide screen, but a phone's list opens none, so Refresh mustn't open it.
        expect(refreshed()).toBeNull();
        list.unmount();
        renderInbox(view({ items: [item(), item({ id: EVT(2) })] }));
        expect(refreshed()).toBe(EVT(1));
    });

    it('keeps the mark on an item page, where the item is open', () => {
        const media = width(true);
        try {
            renderInbox(view({ items: [item(), item({ id: EVT(2) })] }));
            expect(screen.getAllByRole('link', { name: /New photograph/ })[0]).toHaveAttribute('aria-current', 'true');
        } finally {
            media.spy.mockRestore();
        }
    });

    it('trusts no remembered row whose ID is not an event ID', () => {
        window.sessionStorage.setItem('curation-inbox:return', JSON.stringify({ id: 'evt_<img>', scrollY: 40 }));
        expect(rememberedRow()).toBeNull();
        window.sessionStorage.setItem('curation-inbox:return', JSON.stringify({ id: EVT(2), scrollY: 40 }));
        expect(rememberedRow()).toEqual({ id: EVT(2), scrollY: 40 });
    });
});

// #145: on the wide layout the list and the item's form scroll on their own, so each is a named region a keyboard can
// reach and scroll, even where nothing focusable is in view. The stylesheet makes them scroll; Playwright checks that.
describe('the two scrolling panels', () => {
    it('makes the list a named region in the Tab order', () => {
        renderInbox();
        const list = screen.getByRole('region', { name: 'Curation inbox' });
        expect(list).toHaveAttribute('id', 'inbox-list');
        expect(list).toHaveAttribute('tabindex', '0');
    });

    it("makes the item's form a named region in the Tab order, apart from the photograph", () => {
        renderInbox();
        const form = screen.getByRole('region', { name: 'Item details' });
        expect(form).toHaveAttribute('tabindex', '0');
        expect(within(form).getByRole('heading', { level: 2 })).toBeInTheDocument();
        expect(within(form).queryByRole('img', { name: /^Candidate photograph / })).toBeNull();
        // The phone's small copy by the description says nothing of its own.
        expect(within(form).getByLabelText('Draft description').closest('label')!.previousElementSibling).toHaveAttribute('alt', '');
    });

    it('names each region once, so neither repeats the other', () => {
        renderInbox();
        expect(screen.getAllByRole('region', { name: 'Curation inbox' })).toHaveLength(1);
        expect(screen.getAllByRole('region', { name: 'Item details' })).toHaveLength(1);
    });
});

describe('the watcher notice (#14)', () => {
    const AT = '2026-02-01T00:00:00.000Z';
    /** In the browser's own zone, as LocalTime shows it once the page runs. */
    const local = () => humanTime(AT, Intl.DateTimeFormat().resolvedOptions().timeZone);

    it('shows nothing while the watcher checks in', () => {
        const { container } = render(<WatcherNotice watcher={{ state: 'running' }} />);
        expect(container).toBeEmptyDOMElement();
    });

    it('warns, with the time, when the heartbeat is over 5 minutes old', () => {
        render(<WatcherNotice watcher={{ state: 'stale', heartbeatAt: AT, ageMs: 12 * 60_000 }} />);
        const notice = screen.getByRole('region', { name: 'Watcher' });
        expect(notice).toHaveTextContent(`The watcher last checked in 12 min ago, at ${local()}. New photographs won't appear here until it runs again.`);
        expect(within(notice).getByText(local())).toHaveAttribute('dateTime', AT);
    });

    it('says when the heartbeat is stamped ahead of the clock, which hides whether the watcher runs', () => {
        render(<WatcherNotice watcher={{ state: 'stale', heartbeatAt: AT, ageMs: -10 * 60_000 }} />);
        expect(screen.getByRole('region', { name: 'Watcher' })).toHaveTextContent(`The watcher's last check-in, ${local()}, is ahead of this server's clock, so the Inbox can't tell whether it runs. New photographs won't appear here until it does.`);
    });

    it('warns when there is no heartbeat at all', () => {
        render(<WatcherNotice watcher={{ state: 'missing' }} />);
        expect(screen.getByRole('region', { name: 'Watcher' })).toHaveTextContent("The watcher hasn't checked in, so it may not be running. New photographs won't appear here until it runs.");
    });

    it('takes the id the item view points at, so a phone on a deep link can reach it (review)', () => {
        render(<WatcherNotice watcher={{ state: 'missing' }} />);
        expect(screen.getByRole('region', { name: 'Watcher' })).toHaveAttribute('id', 'watcher');
        expect(screen.getByRole('region', { name: 'Watcher' })).not.toHaveAttribute('aria-live');
    });

    it("points at the warning from inside the item, which a phone's #item link scrolls to past it (review)", () => {
        render(<InboxDetailView view={view({ watcher: { state: 'stale', heartbeatAt: AT, ageMs: 12 * 60_000 } })} />);
        const item = document.getElementById('item')!;
        const pointer = within(item).getByRole('link', { name: "The watcher isn't checking in" });
        expect(pointer).toHaveAttribute('href', '#watcher');
        expect(pointer.closest('p')).toHaveTextContent("The watcher isn't checking in, so new photographs won't appear here until it runs.");
        expect(pointer.closest('[aria-live]')).toBeNull();
    });

    it('says nothing about the watcher inside the item while it checks in', () => {
        render(<InboxDetailView view={view()} />);
        expect(within(document.getElementById('item')!).queryByRole('link', { name: /watcher/ })).toBeNull();
    });
});

describe("the poll's word that the open item changed", () => {
    it('blames another tab or the command line, unless a press here got no answer: then it may be that one (m-424)', async () => {
        const changed = (id: string) => act(async () => void window.dispatchEvent(new CustomEvent(ITEM_CHANGED_EVENT, { detail: { id, version: 3 } })));
        const mine = view({ items: [item({ id: EVT(77) })], selected: detail({ id: EVT(77) }) });
        const first = renderInbox(mine);
        await changed(EVT(77));
        expect(screen.getByText(/somewhere else or by the watcher/)).toBeInTheDocument();
        first.unmount();
        vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
        const form = new FormData();
        form.set('eventId', EVT(77));
        form.set('version', '3');
        await keepPage<null, FormData>(async () => Promise.reject(new TypeError('Failed to fetch')))(null, form);
        vi.unstubAllGlobals();
        renderInbox(mine);
        await changed(EVT(77));
        expect(screen.getByText(/Your earlier press, the one that got no answer, may have been saved/)).toBeInTheDocument();
        expect(screen.queryByText(/from the command line/)).toBeNull();
    });
});
