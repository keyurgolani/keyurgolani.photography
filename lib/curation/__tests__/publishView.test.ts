import { describe, expect, it } from 'vitest';
import type { CatalogChange, CatalogDiff } from '../../catalog/diff';
import type { FieldReviewReason, FieldReviewState, InboxItem, ReviewContext } from '../../catalog/review';
import type { CandidateContent, Issue, RevisionContent, WorkingLayer } from '../../catalog/types';
import type { Registry } from '../../identity/types';
import { actorPhrase, countLine, displayFacts, keptBackLine, orderRuns, resultCopy, rollbackStakes, rollbackWarning, timeOf, type Ledger, type PublishWarning, type ScreenView } from '../publish-facts';
import { localize } from '../publish-history';
import { buildLedger, Names, panelLines, revisionPhotoNames } from '../publish-view';

// #16's Publish screen (16-3): the join over 16-1's reason list, and the
// facts each state shows, on hand-made inputs. The real data roots are in
// app/curation/publish/__tests__/publish.test.ts. Test values only.

const PHOTO = 'ph_00000000-0000-4000-8000-000000000001';
const SERIES = 'ser_view-test';
const REV = (n: number) => `rev_${String(n).repeat(64).slice(0, 64)}`;

const content: RevisionContent = {
    site: { featuredSeriesIds: [SERIES] },
    series: [{ id: SERIES, slug: 'view-test', slugAliases: [], title: 'View test', statement: 'S', shortStatement: 'S', photoIds: [PHOTO], chapters: [], cover: { photoId: PHOTO }, derived: { photoCount: 1 } }],
    photos: [],
};
const layer = {
    site: { kind: 'site', featuredSeriesIds: [SERIES], seriesOrder: [SERIES], version: 1 },
    // A real record always has `cover` (the schema's default is null), which the review reads.
    series: [{ kind: 'series', id: SERIES, title: 'View test', version: 3, photoIds: [PHOTO], statement: 'S', cover: null }],
    photos: [{ kind: 'photo', id: PHOTO, title: 'Pier lamps', version: 2, alt: { kind: 'described', text: 'Words', reviewed: false } }],
} as unknown as WorkingLayer;
const review: ReviewContext = { bases: new Map(), inbox: new Map(), unreadable: new Set() };

function change(reason: FieldReviewReason, overrides: Partial<CatalogChange> = {}): CatalogChange {
    const entry: FieldReviewState =
        reason === 'generated'
            ? { record: { kind: 'photo', id: PHOTO }, field: 'alt', state: 'unreviewed', reason, at: '2026-10-25T08:30:00.000Z' }
            : { record: { kind: 'series', id: SERIES }, field: 'statement', state: reason.startsWith('item') || reason === 'newer-item' || ['active-moved', 'base-unreadable', 'asset-replaced', 'cover-replaced', 'inbox-unread'].includes(reason) ? 'stale' : 'unreviewed', reason, ...(reason.startsWith('item') || reason === 'newer-item' ? { eventId: 'evt_0123456789abcdef01234567' } : {}) };
    return {
        id: `0000${reason.length.toString(16).padStart(12, '0')}`,
        record: entry.record,
        field: entry.field,
        category: 'authored',
        before: 'Was',
        after: 'Now',
        visible: true,
        surfaces: ['series'],
        provenance: reason === 'generated' ? 'generated' : 'authored',
        review: { state: entry.state, fields: [entry] },
        stale: entry.state === 'stale',
        summary: 'raw',
        ...overrides,
    };
}

const ledgerFor = (changes: CatalogChange[], issues: Parameters<typeof buildLedger>[0]['issues'] = null, diagnostics: readonly Issue[] | null = null) => {
    const diff: CatalogDiff = { activeRevisionId: REV(2), empty: false, changes };
    return buildLedger({ diff, layer, active: content, candidate: content as CandidateContent, registry: null, review, activations: [], issues, diagnostics, media: { draft: (url) => `/draft${url}`, live: (url) => url } });
};

describe('the join, over 16-1 reasons', () => {
    const cases: [FieldReviewReason, string][] = [
        ['generated', 'description'],
        ['active-moved', 'restamp'],
        ['base-unreadable', 'restamp'],
        ['asset-replaced', 'restamp'],
        ['cover-replaced', 'restamp'],
        ['edited', 'restamp'],
        ['no-stamp', 'restamp'],
        ['item-reopened', 'inbox'],
        ['newer-item', 'inbox'],
        ['item-unreadable', 'inbox'],
        ['no-record', 'hint'],
        ['backfill-unreadable', 'hint'],
        ['inbox-unread', 'hint'],
    ];
    it.each(cases)('gives a %s row the %s fix, marks exactly that row, and lists one blocker for it', (reason, fix) => {
        const { ledger, blockers } = ledgerFor([change(reason)]);
        const rows = [...ledger.authored, ...ledger.derived];
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ blocks: true, fix: { type: fix } });
        expect(blockers.map((blocker) => blocker.rowId)).toEqual([rows[0].id]);
        const link = blockers[0].link.type;
        expect(link).toBe({ description: 'description', restamp: 'restamp', inbox: 'inbox', hint: 'row' }[fix]);
    });

    it('blames only the photograph whose Inbox item was reopened, and names it on the rows that rest on the same order', () => {
        const eventId = 'evt_0123456789abcdef01234567';
        const other = 'ph_00000000-0000-4000-8000-000000000002';
        const order: FieldReviewState = { record: { kind: 'series', id: SERIES }, field: 'photoIds', state: 'stale', reason: 'item-reopened', eventId };
        const adds = (id: string, digit: string) => change('item-reopened', { id: digit.repeat(16), record: { kind: 'photo', id }, field: '', category: 'new', review: { state: 'stale', fields: [order] } });
        const moves = (id: string, digit: string) => change('item-reopened', { id: digit.repeat(16), record: { kind: 'series', id: SERIES }, field: `photoIds[${id}]`, category: 'moved', before: { position: 1 }, after: { position: 2 }, review: { state: 'stale', fields: [order] } });
        const twoPhotos = { ...layer, photos: [...layer.photos, { ...layer.photos[0], id: other, title: 'Salt lines' }] } as unknown as WorkingLayer;
        const inbox = new Map([[eventId, { id: eventId, type: 'new', photoId: PHOTO, status: 'open', lastObservedAt: '2026-10-25T08:30:00.000Z' }]]);
        const diff: CatalogDiff = { activeRevisionId: REV(2), empty: false, changes: [adds(PHOTO, 'a'), adds(other, 'b'), moves(PHOTO, 'c'), moves(other, 'd')] };
        const { ledger, blockers } = buildLedger({ diff, layer: twoPhotos, active: content, candidate: content as CandidateContent, registry: null, review: { ...review, inbox }, activations: [], issues: null, media: { draft: (url) => url, live: (url) => url } });
        const own = 'Its Inbox item needs a decision again.';
        const waits = 'Waits for Pier lamps, whose Inbox item needs a decision again.';
        expect(ledger.authored.map((row) => row.detail)).toEqual([own, waits, own, waits]);
        // They all still block, and each link says whose item it opens.
        expect(ledger.authored.every((row) => row.blocks)).toBe(true);
        expect(blockers.map((blocker) => blocker.message)).toEqual([own, waits, own, waits].map((text) => `Stale review: ${text.charAt(0).toLowerCase()}${text.slice(1)}`));
        expect([ledger.authored[1].fix, ledger.authored[3].fix, blockers[1].link]).toEqual(Array(3).fill({ type: 'inbox', record: 'Pier lamps', eventId }));
    });

    it("lists a series' photographs by their place in it, and those that leave by the place they had (gc-8)", () => {
        const id = (n: number) => `ph_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
        const [order, was] = [[id(4), id(2), id(5), id(1)], [id(9), id(3), id(1), id(4)]];
        const at = (photoIds: string[]) => ({ ...content, series: [{ ...content.series[0], photoIds }] });
        const reviewed = { state: 'reviewed' as const, fields: [] };
        const photo = (n: number, category: CatalogChange['category'], field = '') => change('edited', { id: `${category}${n}`, record: { kind: 'photo', id: id(n) }, field, category, review: reviewed });
        const moves = (n: number) => change('edited', { id: `moves${n}`, record: { kind: 'series', id: SERIES }, field: `photoIds[${id(n)}]`, category: 'moved', review: reviewed });
        // As diffCatalog() gives them: the site, then series by ID and field, then photographs by ID.
        const site = change('edited', { id: 'site', record: { kind: 'site', id: 'site' }, field: 'seriesOrder', review: reviewed });
        const words = change('edited', { id: 'words', record: { kind: 'series', id: SERIES }, field: 'title', review: reviewed });
        const changes = [site, moves(1), moves(4), words, photo(1, 'authored', 'title'), photo(2, 'new'), photo(3, 'removed'), photo(5, 'new'), photo(9, 'removed')];
        const { ledger } = buildLedger({ diff: { activeRevisionId: REV(2), empty: false, changes }, layer, active: at(was), candidate: at(order) as unknown as CandidateContent, registry: null, review, activations: [], issues: [], media: { draft: (url) => url, live: (url) => url } });
        expect(ledger.authored.map((row) => row.id.slice(4))).toEqual(['site', 'moves4', 'moves1', 'words', 'new2', 'new5', 'authored1', 'removed9', 'removed3']);
    });

    it('sends a photograph with no description to where one is written, on load and after Validate, and offers no review', () => {
        const record: Issue['record'] = { kind: 'photo', id: PHOTO };
        const unstamped: FieldReviewState = { record, field: 'alt', state: 'unreviewed', reason: 'no-stamp' };
        const added = change('no-stamp', { record, field: '', category: 'new', before: null, review: { state: 'unreviewed', fields: [unstamped] } });
        const candidate = { ...content, photos: [{ id: PHOTO, variants: {}, alt: { kind: 'pending' } }] } as unknown as CandidateContent;
        const eventId = 'evt_fedcba9876543210fedcba98';
        const item = `/curation/inbox?item=${eventId}#item`;
        const show = (status: string | null, issues: Issue[] | null, held = { ...layer, series: layer.series.map((one) => ({ ...one, photoIds: [] })) } as unknown as typeof layer) => {
            const inbox = new Map(status === null ? [] : [[eventId, { id: eventId, photoId: PHOTO, type: 'new', status, lastObservedAt: '2026-10-25T08:30:00.000Z' }]]);
            const diff: CatalogDiff = { activeRevisionId: REV(2), empty: false, changes: [added] };
            return buildLedger({ diff, layer: held, active: content, candidate, registry: null, review: { ...review, inbox }, activations: [], issues, media: { draft: (url) => url, live: (url) => url } });
        };
        const refused: Issue[] = [
            { code: 'review.authored-change', severity: 'error', record, field: 'alt', message: 'Not reviewed.' },
            { code: 'description.required', severity: 'error', record, field: 'alt', message: 'The photograph has no description.', hint: 'Describe it, or mark it decorative.' },
        ];
        for (const issues of [null, refused]) {
            const { ledger, blockers } = show('approved', issues);
            expect(ledger.authored).toHaveLength(1);
            expect(ledger.authored[0]).toMatchObject({ blocks: true, review: 'reviewed', detail: 'It has no description yet. Reopen its Inbox item to write one, or to mark it decorative.', fix: { type: 'describe', href: item, eventId } });
            expect(blockers).toEqual([expect.objectContaining({ record: 'Pier lamps', field: 'description', message: 'It has no description yet.', link: { type: 'describe', record: 'Pier lamps', href: item } })]);
        }
        expect(show('deferred', null).ledger.authored[0].detail).toBe('It has no description yet. Write one in its Inbox item, or mark it decorative.');
        // No item holds it: the command that does it, never a review.
        expect(show(null, null).ledger.authored[0]).toMatchObject({ detail: 'It has no description yet.', fix: { type: 'hint', command: `photos edit ${PHOTO}` } });
        // Its series' page writes one without reopening anything, whether or not an item holds it, a published series' first.
        const [one] = layer.series;
        const holding = { ...layer, series: [{ ...one, id: 'ser_drafted', visibility: 'draft', photoIds: [PHOTO] }, { ...one, visibility: 'published', photoIds: [PHOTO] }] } as unknown as typeof layer;
        const href = `/curation/series/${one.id}?describe=${PHOTO}`;
        for (const status of ['approved', null]) {
            const { ledger, blockers } = show(status, refused, holding);
            expect(ledger.authored[0]).toMatchObject({ blocks: true, detail: 'It has no description yet. Write one, or mark it decorative.', fix: { type: 'describe', href } });
            expect(blockers).toEqual([expect.objectContaining({ link: { type: 'describe', record: 'Pier lamps', href } })]);
        }
    });

    it('marks the row a diagnostic names after Validate, and lists a diagnostic with no row on its own, with no link', () => {
        const generated = change('generated');
        const { ledger, blockers } = ledgerFor([generated, change('edited', { review: { state: 'reviewed', fields: [{ record: { kind: 'series', id: SERIES }, field: 'statement', state: 'reviewed' }] }, provenance: 'authored' })], [
            { code: 'description.required', severity: 'error', record: { kind: 'photo', id: PHOTO }, field: 'alt', message: 'Nobody has reviewed this suggested description yet.' },
            { code: 'order.unknown-photo', severity: 'error', record: { kind: 'series', id: 'ser_elsewhere' }, field: 'photoIds', message: 'An unknown photo.', hint: 'Remove it.' },
            { code: 'review.empty-diff', severity: 'warning', record: { kind: 'site', id: 'site' }, field: '', message: 'Only a warning.' },
        ]);
        const rows = [...ledger.authored, ...ledger.derived];
        expect(rows.filter((row) => row.blocks).map((row) => row.summary)).toEqual(['Pier lamps: the description changes']);
        expect(blockers).toHaveLength(2);
        expect(blockers[1]).toMatchObject({ rowId: null, record: 'ser_elsewhere', link: { type: 'none' }, message: 'An unknown photo. Remove it.' });
    });

    describe('every error in one round', () => {
        const error = (code: string, record: Issue['record'], field: string, message: string, hint?: string): Issue => ({ code, severity: 'error', record, field, message, ...(hint ? { hint } : {}) });
        const site: Issue['record'] = { kind: 'site', id: 'site' };
        const stamped = (record: Issue['record'], field: string): FieldReviewState => ({ record, field, state: 'reviewed' });
        const seriesRow = (id: string, digit: string, category: CatalogChange['category']): CatalogChange => change('edited', { id: digit.repeat(16), record: { kind: 'series', id }, field: '', category, review: { state: 'reviewed', fields: [stamped(site, 'seriesOrder'), stamped({ kind: 'series', id }, 'visibility')] } });
        const offWork = (id: string) => error('refs.series-order', site, 'seriesOrder', `The published series ${id} has no place in the Work order.`, 'Add it to seriesOrder.');

        it('says everything a new series lacks in its one blocker', () => {
            const record: Issue['record'] = { kind: 'series', id: SERIES };
            const { blockers } = ledgerFor([seriesRow(SERIES, 'a', 'new')], [
                error('description.series-copy', record, 'statement', 'A published series needs a statement.'),
                error('description.series-copy', record, 'shortStatement', 'A published series needs a short statement.'),
                error('order.cover', record, 'cover.photoId', 'The cover, ph_x, is not in the series.'),
            ]);
            expect(blockers).toHaveLength(1);
            expect(blockers[0]).toMatchObject({ rowId: 'chg-aaaaaaaaaaaaaaaa', record: 'View test', field: 'statement, short statement and cover', message: 'A published series needs a statement and a short statement. The cover, ph_x, is not in the series.', link: { type: 'none' } });
        });

        it('links each error to the control that settles it, and names series and photographs, never their IDs', () => {
            const record: Issue['record'] = { kind: 'series', id: SERIES };
            const page = `/curation/series/${SERIES}`;
            const waysFor = (...errors: Issue[]) => ledgerFor([], errors).blockers.map(({ message, ways }) => [message, ways ?? []]);
            expect(waysFor(offWork(SERIES))).toEqual([["View test is set to Published but isn't on Work. Put it on Work, or make it a draft.", [{ label: 'Put it on Work', name: 'View test', href: '/curation/series#put-on-work-heading' }]]]);
            expect(waysFor(error('refs.featured', site, 'featuredSeriesIds[1]', `${SERIES} is not a published series.`))).toEqual([['View test is not a published series.', [{ label: 'Choose what Home features', href: '/curation/series#featured-heading' }]]]);
            // Both words are on one page, so one link, to the first that's missing.
            const needs = (field: string, word: string) => error('description.series-copy', record, field, `A published series needs a ${word}.`);
            expect(waysFor(needs('statement', 'statement'), needs('shortStatement', 'short statement'))[0][1]).toEqual([{ label: 'Write it', name: 'View test', href: `${page}#series-statement` }]);
            expect(waysFor(error('order.cover', record, 'cover', 'The series has no cover.'))[0][1]).toEqual([{ label: 'Choose its cover', name: 'View test', href: `${page}#cover-heading` }]);
            // Only a series with a record has a page to open.
            expect(waysFor(error('refs.membership', { kind: 'photo', id: PHOTO }, 'series', `The photograph is in more than one published series: ${SERIES}, ser_gone.`))[0][1]).toEqual([{ label: 'Open the series', name: 'View test', href: page }]);
            // An address is changed with photos edit, so no screen is offered.
            expect(waysFor(error('route.reserved', record, 'slug', "about is reserved for the site's own routes."))[0][1]).toEqual([]);
        });

        it('puts the same links on the row, in place of a link back to it', () => {
            const { ledger, blockers } = ledgerFor([seriesRow(SERIES, 'a', 'new')], null, [error('description.series-copy', { kind: 'series', id: SERIES }, 'statement', 'A published series needs a statement.')]);
            expect(ledger.authored[0].ways).toEqual([{ label: 'Write it', name: 'View test', href: `/curation/series/${SERIES}#series-statement` }]);
            expect(blockers[0]).toMatchObject({ link: { type: 'none' }, ways: ledger.authored[0].ways });
        });

        it('lists each series off Work under its own name, on its own row where it has one', () => {
            const { ledger, blockers } = ledgerFor([seriesRow(SERIES, 'a', 'removed'), seriesRow('ser_other', 'b', 'removed')], [offWork('ser_other'), offWork(SERIES), offWork('ser_unlisted')]);
            expect(blockers.map(({ rowId, record, field }) => [rowId, record, field])).toEqual([
                ['chg-aaaaaaaaaaaaaaaa', 'View test', 'Work order'],
                ['chg-bbbbbbbbbbbbbbbb', 'ser_other', 'Work order'],
                [null, 'ser_unlisted', 'Work order'],
            ]);
            expect(ledger.authored.every((row) => row.blocks)).toBe(true);
        });

        it('names what else is wrong beside a review the row waits on, and says the review once', () => {
            const { blockers } = ledgerFor([change('generated')], [
                error('description.required', { kind: 'photo', id: PHOTO }, 'alt', 'Nobody has reviewed this suggested description yet.', 'Read it.'),
                error('description.filename', { kind: 'photo', id: PHOTO }, 'alt.text', "The description is the source file's name.", 'Say what it shows.'),
            ]);
            expect(blockers).toHaveLength(1);
            expect(blockers[0].field).toBe('description');
            expect(blockers[0].message).toBe(`${ledgerFor([change('generated')]).blockers[0].message} The description is the source file's name. Say what it shows.`);
            expect(blockers[0].message).not.toContain('Read it.');
        });

        it('lists a record no change is about once, with every error it has', () => {
            const at = (n: number) => error('order.unknown-photo', { kind: 'series', id: 'ser_elsewhere' }, 'photoIds', `Unknown photo ${n}.`);
            const lacks = [at(1), at(2), at(1), offWork('ser_elsewhere')];
            expect(ledgerFor([], lacks).blockers.map(({ record, field, message }) => [record, field, message])).toEqual([
                ['ser_elsewhere', 'order and Work order', "Unknown photo 1. Unknown photo 2. ser_elsewhere is set to Published but isn't on Work. Put it on Work, or make it a draft."],
            ]);
            // The site's own errors aren't about one thing, so each keeps its entry.
            expect(ledgerFor([], [error('refs.featured', site, 'featuredSeriesIds[0]', 'One.'), error('refs.featured', site, 'featuredSeriesIds[1]', 'Two.')]).blockers).toHaveLength(2);
        });
    });

    it('never blocks a reviewed row, and lists source health apart, as no change', () => {
        const reviewed = change('edited', { review: { state: 'reviewed', fields: [{ record: { kind: 'series', id: SERIES }, field: 'statement', state: 'reviewed', by: 'curator:web', at: '2026-10-26T14:05:00.000Z' }] } });
        const missing = change('edited', { id: 'aaaaaaaaaaaaaaaa', category: 'missing', field: 'source', record: { kind: 'photo', id: PHOTO }, visible: false, provenance: 'derived', review: { state: 'not-required', fields: [] } });
        const { ledger, blockers } = ledgerFor([reviewed, missing]);
        expect(blockers).toEqual([]);
        expect(localize(ledger.authored[0].detail ?? '')).toBe('Reviewed on 26 October.');
        // The day is named where it's rendered, in the owner's zone, as History's are (15-4 build design review P2-2).
        const late = change('edited', { review: { state: 'reviewed', fields: [{ record: { kind: 'series', id: SERIES }, field: 'statement', state: 'reviewed', by: 'curator:web', at: '2026-10-28T00:27:00.000Z' }] } });
        const lateRow = ledgerFor([late]).ledger.authored[0];
        expect(localize(lateRow.detail ?? '', 'America/Los_Angeles')).toBe('Reviewed on 27 October.');
        expect(localize(lateRow.detail ?? '')).toBe('Reviewed on 28 October.');
        expect(ledger.authored[0]).toMatchObject({ review: 'reviewed', blocks: false });
        expect(ledger.health[0]).toMatchObject({ kind: 'Source health', summary: 'Pier lamps: source missing; last published image kept' });
    });
});

const empty: Ledger = { authored: [], derived: [], health: [] };
const row = (blocks = false) => ({ id: 'chg-0000000000000001', kind: 'Changed' as const, review: 'reviewed' as const, summary: 's', blocks });
const view = (overrides: Partial<ScreenView> = {}): ScreenView => ({
    draftId: REV(3),
    draftNumber: 19,
    draftHash: '33333333',
    active: { revisionId: REV(2), number: 18, hash: '22222222' },
    previous: { revisionId: REV(1), number: 17, hash: '11111111' },
    kind: 'ledger',
    ledger: { authored: [row(true), row()], derived: [row()], health: [row()] },
    blockers: [],
    panel: { count: 'Low Tide Hours: 6 photographs, was 5', copyLine: 'The short statement changes.', draftSrc: '/curation/preview/x/site/work/a/photo/b', liveSrc: '/work/a/photo/b' },
    rollbackReady: { state: 'live-ok' },
    ...overrides,
});
const live19 = { revisionId: REV(3), number: 19, hash: '33333333' };
const was18 = { revisionId: REV(2), number: 18, hash: '22222222' };

describe('facts by state', () => {
    it('counts in the owner’s words, with the singular forms, and leaves the blocking sentence out at none', () => {
        expect(countLine({ authored: [row()], derived: [], health: [row()] }, 1)).toBe('1 change for visitors. 1 blocks publishing.');
        expect(countLine({ authored: [row(), row()], derived: [row()], health: [] }, 0)).toBe('3 changes for visitors: 2 you made, 1 automatic.');
        expect(countLine({ authored: [row(), row()], derived: [], health: [] }, 0)).toBe('2 changes for visitors, all yours.');
        expect(countLine({ authored: [], derived: [row(), row()], health: [] }, 0, true)).toBe('2 changes went live, all automatic.');
        expect(countLine(empty, 0, true)).toBe('0 changes went live.');
    });

    it('names a pending draft as the approved mockup does', () => {
        const facts = displayFacts(view(), null, '/curation/preview/x');
        expect(facts).toMatchObject({
            mode: 'draft',
            heading: 'Review revision 19',
            countLine: '3 changes for visitors: 2 you made, 1 automatic. 1 blocks publishing.',
            revision: { current: 'Current public revision 18', hashes: 'Draft 33333333 · Live 22222222' },
            groups: { authored: 'Your changes', derived: 'Automatic changes' },
            compareLabels: { before: 'Published', after: 'This draft' },
            panel: { title: 'Visitor preview', link: { label: 'Open full preview' }, marker: 'Preview · not public', rollback: 'Revision 18 stays live until you publish, and you can go back to it afterwards.' },
            bar: { validate: 'available', publish: 'unavailable', reason: '1 change blocks publishing. Fix it, then check it.' },
        });
    });

    it("says the publish didn't finish on the first screen when the pointer moved, and keeps Publish as the way to finish", () => {
        const facts = displayFacts(view(), { kind: 'failed', heading: "Revision 19 is live, but the publish didn't finish", body: 'b', live: live19, previous: was18, retry: 'publish' }, null);
        expect(facts).toMatchObject({
            mode: 'live',
            heading: 'Revision 19 is live',
            countLine: "The publish didn't finish. Publish again to finish it.",
            countAlert: true,
            bar: { validate: 'hidden', publish: 'available', reason: 'Visitors already see revision 19. Publishing again finishes the switch.' },
            panel: { marker: 'Live, revision 19', rollback: 'Revision 18 is kept. Restore it from History, below.' },
            // Publish is the way to finish, so it goes with the validation it ran on, and the server doesn't refuse it.
            validated: true,
        });
    });

    it('drops the draft facts from the panel and keeps one action when the ledger is out of date', () => {
        const facts = displayFacts(view(), { kind: 'someone-published', live: live19, previous: was18, by: { actor: 'keyur', kind: 'publish', at: '2026-10-27T14:05:00.000Z' } }, null);
        expect(facts.panel).toEqual(expect.objectContaining({ frameSrc: null, link: null, rollback: 'Revision 18 is kept. Restore it from History, below.' }));
        expect(facts.panel.count).toBeUndefined();
        expect(facts.panel.copyLine).toBeUndefined();
        expect(facts.bar).toEqual({ validate: 'hidden', publish: 'hidden', loadUpdated: true });
    });

    it('clears every badge once Validate passes, whatever the page predicted', () => {
        const facts = displayFacts(view(), { kind: 'valid', stakes: 'x' }, null);
        expect([...facts.ledger.authored, ...facts.ledger.derived].some((entry) => entry.blocks)).toBe(false);
        expect(facts.countLine).toBe('3 changes for visitors: 2 you made, 1 automatic.');
        expect(facts.bar).toMatchObject({ publish: 'available' });
        expect(facts.bar?.reason).toBeUndefined();
    });

    it('keeps the approved result lines word for word', () => {
        expect(resultCopy({ kind: 'valid', stakes: 'x' }, view())).toEqual({ tone: 'done', heading: 'Ready to publish', body: ['Every check passed. Checking made nothing public.', 'x'] });
        expect(resultCopy({ kind: 'published', live: live19, previous: was18 }, view())).toEqual({ tone: 'done', heading: 'Revision 19 is live', body: ['Visitors get it on their next page load.'] });
    });

    it('opens the order windows one either side of both ends, merging windows that touch', () => {
        expect(orderRuns({ before: Array(8).fill('x'), after: Array(8).fill('x'), from: 7, to: 2 })).toEqual([[1, 2, 3], [6, 7, 8]]);
        expect(orderRuns({ before: ['a', 'b'], after: ['b', 'a'], from: 2, to: 1 })).toEqual([[1, 2]]);
        expect(orderRuns({ before: Array(5).fill('x'), after: Array(5).fill('x'), from: 4, to: 2 })).toEqual([[1, 2, 3, 4, 5]]);
    });

    it('says what made a revision live: the command line, this screen in another tab, or a rollback', () => {
        const at = '2026-10-27T14:05:00.000Z';
        expect(resultCopy({ kind: 'someone-published', live: live19, previous: was18, by: { actor: 'keyur', kind: 'publish', at } }, view())).toEqual({
            tone: 'change',
            heading: 'Revision 19 went live from the command line',
            body: ['You published it from the command line at 14:05. Nothing was published from here.'],
        });
        expect(resultCopy({ kind: 'someone-published', live: live19, previous: was18, by: { actor: 'curator:web', kind: 'publish', at } }, view())).toEqual({
            tone: 'change',
            heading: 'Revision 19 went live from another page',
            body: ['You published it from this screen at 14:05, in another tab or window. Nothing was published from here.'],
        });
        const back = { number: 17, revisionId: REV(7), hash: '77777777' };
        expect(resultCopy({ kind: 'someone-published', live: back, previous: was18, by: { actor: 'keyur', kind: 'rollback', at } }, view())).toEqual({
            tone: 'change',
            heading: 'Revision 17 is live again',
            body: ['You restored it from the command line at 14:05. Nothing was published from here.'],
        });
        expect(resultCopy({ kind: 'already-live', live: live19, previous: was18, by: { actor: 'curator:web', kind: 'publish', at } }, view())?.body).toEqual(['You published it from this screen at 14:05. Nothing more to publish, and nothing new was written.']);
    });

    it('names the lock that is held, and says the times in the zone it is given', () => {
        const at = '2026-10-27T14:05:00.000Z';
        expect(resultCopy({ kind: 'busy', lock: 'catalog', since: at, retry: 'publish' }, view())).toEqual({ tone: 'change', heading: 'Another publish or restore is running', body: ['It started at 14:05. Nothing changed here. Publish again when it finishes.'] });
        expect(resultCopy({ kind: 'busy', lock: 'authored', since: null, retry: 'validate' }, view())).toEqual({ tone: 'change', heading: 'Another change to the working catalog is being saved', body: ['Nothing changed here. Check it again when it finishes.'] });
        expect(timeOf(at, 'America/Los_Angeles')).toBe('07:05');
        expect(resultCopy({ kind: 'busy', lock: 'catalog', since: at, retry: 'publish' }, view(), 'Asia/Kolkata')?.body).toEqual(['It started at 19:35. Nothing changed here. Publish again when it finishes.']);
    });

    it("says why a draft or hidden series' photographs aren't on the site", () => {
        const kept = { name: 'Kutch', visibility: 'draft' as const, photoCount: 10, href: '/' };
        expect(keptBackLine(kept)).toBe("Kutch is a draft, so its 10 photographs aren't on the site.");
        expect(keptBackLine({ ...kept, visibility: 'published', photoCount: 14 })).toBe("Kutch is set to Published but isn't on Work, so its 14 photographs aren't on the site.");
        expect(keptBackLine({ ...kept, visibility: 'hidden', photoCount: 1 })).toBe("Kutch is hidden, so its photograph isn't on the site.");
    });

    it('says No visitor-visible changes for a candidate visitors would see no difference in, with no bar', () => {
        const facts = displayFacts({ ...view(), kind: 'no-visible-change' }, null, null);
        expect(facts).toMatchObject({ mode: 'nothing', heading: 'Nothing to publish', lead: 'No visitor-visible changes. Edits to hidden or draft series stay saved and publish when the series becomes visible.', bar: null, showFixes: false });
    });

    // #117: the line shows while the live checks pass, verified or not, and a warning that names the fix takes its place on any evidence of a problem.
    it('shows the rollback-ready line while the live revision passes, verified or never checked', () => {
        for (const rollbackReady of [{ state: 'verified' }, { state: 'live-ok' }] as const) {
            const facts = displayFacts(view({ rollbackReady }), null, null);
            expect(facts.panel.rollback).toBe('Revision 18 stays live until you publish, and you can go back to it afterwards.');
            expect(facts.panel.rollbackTone).toBeUndefined();
            expect(rollbackStakes(18, rollbackReady)).toBe(' You can go back to revision 18 afterwards.');
        }
    });

    it('replaces the line with a warning that names the fix, on the draft and the out-of-date ledger, and in the Validate stakes', () => {
        const cases = [
            ['last-verify', "Revision 18 failed its last check, so it isn't rollback-ready. Run `photos verify` to see what to fix."],
            ['live-check', "Revision 18 fails the checks a restore runs, so it isn't rollback-ready. Run `photos verify` to see what to fix."],
            ['record-damaged', "Revision 18 isn't rollback-ready: the record of its last check can't be read. Run `photos verify` in the watcher's container to write it again."],
            ['chain', "Revision 18 isn't rollback-ready: the activation records don't show it going live. Run `photos verify` to check the active pointer, or restore a revision from History, below."],
        ] as const;
        for (const [reason, warning] of cases) {
            const screen = view({ rollbackReady: { state: 'failed', reason } });
            expect(displayFacts(screen, null, null).panel).toMatchObject({ rollback: warning, rollbackTone: 'alert' });
            expect(displayFacts(screen, { kind: 'changed', body: 'b' }, null).panel).toMatchObject({ rollback: warning, rollbackTone: 'alert' });
            expect(rollbackWarning(18, reason)).toBe(warning);
            expect(rollbackStakes(18, { state: 'failed', reason })).toBe(` ${warning}`);
        }
        expect(displayFacts(view({ rollbackReady: { state: 'failed', reason: 'last-verify' } }), null, null).panel.rollback).not.toContain('stays live until you publish');
    });

    it("drops the line and the stakes clause when it can't tell, and keeps the restore line once nothing is pending", () => {
        const unknown = view({ rollbackReady: { state: 'unknown' } });
        expect(displayFacts(unknown, null, null).panel.rollback).toBeNull();
        expect(rollbackStakes(18, { state: 'unknown' })).toBe('');
        // Live and Nothing name the revision before the active one, which the gate doesn't cover.
        const failed = view({ rollbackReady: { state: 'failed', reason: 'last-verify' } });
        expect(displayFacts({ ...failed, kind: 'nothing' }, null, null).panel).toMatchObject({ rollback: 'Revision 17 is kept. Restore it from History, below.' });
        expect(displayFacts(failed, { kind: 'published', live: live19, previous: was18 }, null).panel.rollbackTone).toBeUndefined();
    });

    it('says who did a thing without a producer ID', () => {
        expect(actorPhrase('curator:web')).toBe('from this screen');
        expect(actorPhrase('keyur')).toBe('from the command line');
    });
});

describe('warnings, which never block a publish', () => {
    const issue = (code: string, severity: Issue['severity'], record: Issue['record'], field: string, message: string, hint?: string): Issue => ({ code, severity, record, field, message, ...(hint ? { hint } : {}) });
    // The three warning rules at once, in the words the rules give them and the CLI prints.
    const three: Issue[] = [
        issue('description.camera-tokens', 'warning', { kind: 'photo', id: PHOTO }, 'alt.text', 'The description mentions camera details.', 'Screen readers read the description aloud. The camera details are stored separately.'),
        issue('description.length', 'warning', { kind: 'photo', id: PHOTO }, 'alt.text', 'The description runs 301 characters, past 250.', 'Keep it to what the photograph shows.'),
        issue('series.duplicate-title', 'warning', { kind: 'series', id: SERIES }, 'title', 'The series view-test and view-other share this title, so Work shows 2 links with the same name.', 'Give each series its own title. This is a warning only; nothing is blocked.'),
    ];
    const listed = (warnings: readonly PublishWarning[]) => warnings.map(({ record, field, message, hint, link }) => ({ record, field, message, hint, link }));
    // A series is named with its slug, so two of one title can be told apart, and links to its page.
    const seriesLink = { type: 'series', href: `/curation/series/${SERIES}`, name: 'View test (view-test)' };
    const expected = [
        { record: 'Pier lamps', field: 'description', message: three[0].message, hint: three[0].hint, link: null },
        { record: 'Pier lamps', field: 'description', message: three[1].message, hint: three[1].hint, link: null },
        { record: 'View test (view-test)', field: 'title', message: three[2].message, hint: three[2].hint, link: seriesLink },
    ];
    const blocking = issue('description.required', 'error', { kind: 'series', id: SERIES }, 'statement', 'A published series needs a statement.');

    it("lists every warning in an answer's issues in the rule's own words, naming its record and linking a series to its page, apart from the blockers", () => {
        const { blockers, warnings } = ledgerFor([], three);
        expect(blockers).toEqual([]);
        expect(listed(warnings)).toEqual(expected);
        expect(new Set(warnings.map((warning) => warning.key)).size).toBe(3);
        // An error among them still blocks, and the warnings stay listed beside it.
        const mixed = ledgerFor([], [...three, blocking]);
        expect(mixed.blockers).toHaveLength(1);
        expect(listed(mixed.warnings)).toEqual(expected);
    });

    it("lists a page load's warnings and errors from its own check of the draft, as Validate would", () => {
        const { blockers, warnings } = ledgerFor([], null, [...three, blocking]);
        expect(blockers).toEqual(ledgerFor([], [...three, blocking]).blockers);
        expect(blockers).toHaveLength(1);
        expect(listed(warnings)).toEqual(expected);
    });

    it('marks a reviewed row on load when the check would stop on it, says why on the row, and counts one with no row', () => {
        const record: Issue['record'] = { kind: 'series', id: SERIES };
        const gone = change('edited', { field: '', category: 'removed', review: { state: 'reviewed', fields: [{ record, field: 'cover', state: 'reviewed', by: 'curator:web', at: '2026-10-26T14:05:00.000Z' }] } });
        const { ledger, blockers } = ledgerFor([gone], null, [issue('order.cover', 'error', record, 'cover', 'The series has no cover.', 'Set a cover from its photographs.'), issue('refs.non-empty', 'error', { kind: 'site', id: 'site' }, 'featuredSeriesIds', 'No featured series would be published.')]);
        expect(ledger.authored[0]).toMatchObject({ blocks: true, review: 'reviewed' });
        expect(localize(ledger.authored[0].detail ?? '')).toBe('The series has no cover. Set a cover from its photographs. Reviewed on 26 October.');
        expect(blockers.map((blocker) => [blocker.record, blocker.field, blocker.link.type])).toEqual([['View test', 'cover', 'none'], ['Home', 'featured series', 'none']]);
        const facts = displayFacts(view({ ledger, blockers }), null, null);
        expect(facts.countLine).toBe('1 change for visitors. 2 block publishing.');
        // A check that passes is the gate's word.
        expect(displayFacts(view({ ledger, blockers }), { kind: 'valid', stakes: '' }, null).countLine).toBe('1 change for visitors.');
    });

    it('lists none when there are none, or no check has run', () => {
        expect(ledgerFor([], []).warnings).toEqual([]);
        expect(ledgerFor([], null, null).warnings).toEqual([]);
        expect(ledgerFor([], [blocking]).warnings).toEqual([]);
    });

    it('puts a file in doubt plainly, and links the Inbox item that settles it, never the series (gc-4)', () => {
        const other = 'ph_00000000-0000-4000-8000-000000000002';
        const both = { ...layer, photos: [...layer.photos, { ...layer.photos[0], id: other, title: 'Salt lines' }] } as unknown as WorkingLayer;
        const doubt = (id: string, at: number) => issue('order.unpublishable-member', 'error', { kind: 'series', id: SERIES }, `photoIds[${at}]`, `${id} is ambiguous: its source could be more than one file.`);
        const item = (id: string, status: string, candidates: string[]) => [id, { id, type: 'ambiguous', photoId: null, status, lastObservedAt: '2026-10-25T08:30:00.000Z', sourcePath: 'trips/DSC_4008.jpg', candidates }] as const;
        const [asked, settled] = ['evt_0123456789abcdef01234567', 'evt_fedcba9876543210fedcba98'];
        const blockersWith = (inbox: ReviewContext['inbox'], issues: Issue[]) => buildLedger({ diff: { activeRevisionId: REV(2), empty: false, changes: [] }, layer: both, active: content, candidate: content as CandidateContent, registry: null, review: { ...review, inbox }, activations: [], issues, media: { draft: (url) => url, live: (url) => url } }).blockers;
        const inbox = new Map([item(settled, 'dismissed', [PHOTO, other]), item(asked, 'open', [PHOTO, other])]);
        const way = { label: 'Say which photograph it is', name: 'DSC_4008.jpg', href: `/curation/inbox?item=${asked}#item` };
        expect(blockersWith(inbox, [doubt(PHOTO, 0), doubt(other, 1)])).toEqual([expect.objectContaining({ message: 'The Inbox holds a file that could be Pier lamps or Salt lines. Say which photograph it is there.', ways: [way] })]);
        expect(blockersWith(inbox, [doubt(PHOTO, 0)])[0]).toMatchObject({ message: 'The Inbox holds a file that may or may not be Pier lamps. Say which photograph it is there.', ways: [way] });
        // Still a blocker with no item to open, and an archived one is still taken out of its series.
        expect(blockersWith(new Map(), [doubt(PHOTO, 0)])[0]).toMatchObject({ message: 'The library holds a file that may or may not be Pier lamps, and the Inbox has no item for it yet.' });
        expect(blockersWith(inbox, [{ ...doubt(PHOTO, 0), message: `${PHOTO} is archived.` }])[0].ways).toEqual([{ label: 'Choose its photographs', name: 'View test', href: `/curation/series/${SERIES}#sequence-heading` }]);
    });

    it("names a missing file's photograph and links its Inbox item, never the series its rule read", () => {
        const item = (id: string, type: string) => [id, { id, type, photoId: PHOTO, status: 'open', lastObservedAt: '2026-10-25T08:30:00.000Z' }] as const;
        const rule = issue('order.source-missing', 'warning', { kind: 'series', id: SERIES }, 'photoIds[0]', `The source file of ${PHOTO} is missing. Its published derivatives still serve it, but they can't be rebuilt.`);
        const diff: CatalogDiff = { activeRevisionId: REV(2), empty: false, changes: [] };
        const warningsWith = (inbox: ReviewContext['inbox']) => buildLedger({ diff, layer, active: content, candidate: content as CandidateContent, registry: null, review: { ...review, inbox }, activations: [], issues: [rule], media: { draft: (url) => url, live: (url) => url } }).warnings;
        const missing = 'evt_0123456789abcdef01234567';
        const [warning] = warningsWith(new Map([item('evt_fedcba9876543210fedcba98', 'new'), item(missing, 'missing')]));
        expect(warning).toMatchObject({ record: 'Pier lamps', field: 'source file', link: { type: 'inbox', eventId: missing, name: 'Pier lamps' } });
        expect(JSON.stringify(warning.message)).not.toMatch(/ph_|derivative/);
        // Before the watcher opens the item there's nothing to send anyone to.
        expect(warningsWith(new Map())[0]).toMatchObject({ record: 'Pier lamps', link: null });
    });

    it("puts a record's own name where a rule's words hold its ID", () => {
        const { warnings } = ledgerFor([], [issue('some.rule', 'warning', { kind: 'series', id: SERIES }, 'photoIds', `${PHOTO} is odd.`, `Look at ${SERIES}.`)]);
        expect(warnings[0]).toMatchObject({ message: 'Pier lamps is odd.', hint: 'Look at View test.' });
    });

    it('tells two series of one title apart by their slugs, in the label and the link', () => {
        const other = 'ser_view-other';
        const twin = { ...content.series[0], id: other, slug: 'view-other' };
        const candidate = { ...content, series: [content.series[0], twin] };
        const twinLayer = { ...layer, series: [...layer.series, { ...layer.series[0], id: other }] } as unknown as WorkingLayer;
        const diff: CatalogDiff = { activeRevisionId: REV(2), empty: false, changes: [] };
        const shared = [SERIES, other].map((id) => issue('series.duplicate-title', 'warning', { kind: 'series', id }, 'title', three[2].message, three[2].hint));
        const { warnings } = buildLedger({ diff, layer: twinLayer, active: candidate, candidate: candidate as CandidateContent, registry: null, review, activations: [], issues: shared, media: { draft: (url) => url, live: (url) => url } });
        expect(warnings.map((warning) => [warning.record, warning.link])).toEqual([
            ['View test (view-test)', { type: 'series', href: `/curation/series/${SERIES}`, name: 'View test (view-test)' }],
            ['View test (view-other)', { type: 'series', href: `/curation/series/${other}`, name: 'View test (view-other)' }],
        ]);
    });

    it("links a series only from an ID a series has, and a photograph by the fix its ledger row already offers", () => {
        // An ID no series could have, as a damaged diagnostic might hold: named, never linked.
        const odd = ledgerFor([], [issue('series.duplicate-title', 'warning', { kind: 'series', id: 'ser_../../curation' }, 'title', three[2].message)]);
        expect(odd.warnings[0].link).toBeNull();
        // A description waiting on review, its row shown and marked on load: the row's own Review the description.
        const generated = change('generated');
        const described = ledgerFor([generated], null, [three[0]]);
        const rowId = described.ledger.authored[0]?.id;
        expect(rowId).toMatch(/^chg-/);
        expect(described.ledger.authored[0]?.fix?.type).toBe('description');
        expect(described.warnings[0].link).toEqual({ type: 'description', rowId, name: 'Pier lamps' });
        // The same row after a check that found no error: nothing marks it, so no review panel opens, and no link to one.
        expect(ledgerFor([generated], [three[0]]).warnings[0].link).toBeNull();
        // A hidden change is never marked, so its panel never renders: no link to it.
        expect(ledgerFor([change('generated', { visible: false })], null, [three[0]]).warnings[0].link).toBeNull();
        // An Inbox item waiting on the photograph: its Decide it in the Inbox.
        const eventId = 'evt_0123456789abcdef01234567';
        const reopened = change('item-reopened', { record: { kind: 'photo', id: PHOTO }, field: 'alt', review: { state: 'stale', fields: [{ record: { kind: 'photo', id: PHOTO }, field: 'alt', state: 'stale', reason: 'item-reopened', eventId }] } });
        expect(ledgerFor([reopened], [three[0]]).warnings[0].link).toEqual({ type: 'inbox', eventId, name: 'Pier lamps' });
        // No row about it: named, with no link.
        expect(ledgerFor([], [three[0]]).warnings[0].link).toBeNull();
        // A row that shows no review panel, for a photograph with an Inbox item: that item, which opens from anywhere.
        const item = 'evt_fedcba9876543210fedcba98';
        const withItem: ReviewContext = { ...review, inbox: new Map([[item, { id: item, photoId: PHOTO, type: 'new', lastObservedAt: '2026-10-25T08:30:00.000Z' } as unknown as InboxItem]]) };
        const diff: CatalogDiff = { activeRevisionId: REV(2), empty: false, changes: [generated] };
        const answered = buildLedger({ diff, layer, active: content, candidate: content as CandidateContent, registry: null, review: withItem, activations: [], issues: [three[0]], media: { draft: (url) => url, live: (url) => url } });
        expect(answered.warnings[0].link).toEqual({ type: 'inbox', eventId: item, name: 'Pier lamps' });
    });

    it("shows the latest check's warnings, a passing or a blocked one, else the page's, with Publish open after a pass, and none once nothing is pending", () => {
        const fromPage: PublishWarning[] = [{ key: 'k', record: 'View test (view-test)', field: 'title', message: three[2].message, hint: null, link: null }];
        const fromAnswer: PublishWarning[] = ledgerFor([], three).warnings;
        expect(displayFacts(view({ warnings: fromPage }), null, null).warnings).toEqual(fromPage);
        const valid = displayFacts(view({ warnings: fromPage }), { kind: 'valid', stakes: 'S', warnings: fromAnswer }, null);
        expect(valid.warnings).toEqual(fromAnswer);
        expect(valid.bar).toMatchObject({ validate: 'available', publish: 'available' });
        for (const kind of ['blocked', 'blocked-at-publish'] as const) {
            expect(displayFacts(view({ warnings: fromPage }), { kind, lead: 'L', blockers: [], ledger: empty, warnings: fromAnswer }, null).warnings, kind).toEqual(fromAnswer);
        }
        expect(displayFacts(view(), null, null).warnings).toEqual([]);
        expect(displayFacts(view({ kind: 'nothing', warnings: fromPage }), null, null).warnings).toEqual([]);
    });

    it('says in the answer, where the focus lands, how many warnings are listed above, singular or plural, and nothing when there are none', () => {
        const one = ledgerFor([], [three[0]]).warnings;
        const all = ledgerFor([], three).warnings;
        const body = (answer: Parameters<typeof resultCopy>[0]) => resultCopy(answer, view())?.body ?? [];
        expect(body({ kind: 'valid', stakes: 'S', warnings: one })).toContain("1 warning, listed above, which doesn't block publishing.");
        expect(body({ kind: 'valid', stakes: 'S', warnings: all })).toContain("3 warnings, listed above, which don't block publishing.");
        expect(body({ kind: 'blocked', lead: 'L', blockers: [], ledger: empty, warnings: all })).toContain("3 warnings, listed above, which don't block publishing.");
        expect(body({ kind: 'blocked-at-publish', lead: 'L', blockers: [], ledger: empty, warnings: one })).toContain("1 warning, listed above, which doesn't block publishing.");
        for (const answer of [{ kind: 'valid' as const, stakes: 'S', warnings: [] }, { kind: 'valid' as const, stakes: 'S' }]) expect(body(answer).join(' ')).not.toMatch(/warning/);
    });
});

describe("a photograph's name in History", () => {
    it("is its title, else its file's name, else how its description starts, and its ID only when nothing else is known", () => {
        const photo = (title: string | undefined, text: string) => ({ photos: [{ id: PHOTO, title, alt: { kind: 'described', text } }] }) as unknown as RevisionContent;
        const registry = { photos: { [PHOTO]: { source: { path: 'desert/DSC_8126.jpg' } } } } as unknown as Registry;
        const long = 'White salt to the horizon, a single set of tyre tracks curving away.';
        expect(revisionPhotoNames([null, photo('Pier lamps', long)], registry)(PHOTO)).toBe('Pier lamps');
        expect(revisionPhotoNames([photo(undefined, long)], registry)(PHOTO)).toBe('DSC_8126.jpg');
        expect(revisionPhotoNames([photo(undefined, long)], null)(PHOTO)).toBe('White salt to the horizon, a single set…');
        expect(revisionPhotoNames([null], null)(PHOTO)).toBe('Photograph 00000000');
    });
});

describe("the ledger's names", () => {
    it('knows an untitled photograph by its file, with its folders only when two share a name, and an untitled series as one', () => {
        const other = PHOTO.replace(/.$/, 'f');
        const registryOf = (path: string) => ({ photos: { [PHOTO]: { source: { path: 'desert/DSC_8126.jpg' } }, [other]: { source: { path } } } }) as unknown as Registry;
        const none = { ...content, photos: [], series: [{ ...content.series[0], title: ' ' }] };
        const names = (path: string) => new Names({ active: none as RevisionContent, candidate: none as unknown as CandidateContent, layer: { ...layer, photos: [], series: [] }, registry: registryOf(path) });
        expect(names('coast/DSC_8127.jpg').photo(PHOTO)).toBe('DSC_8126.jpg');
        expect(names('coast/DSC_8126.jpg').photo(PHOTO)).toBe('desert/DSC_8126.jpg');
        expect(names('x.jpg').series(SERIES)).toBe('Untitled series');
    });
});

describe("the panel's line on a series' copy", () => {
    const lines = (statement: string, active: RevisionContent) => {
        const candidate = { ...content, series: [{ ...content.series[0], statement }] } as CandidateContent;
        return panelLines({ activeRevisionId: REV(2), empty: false, changes: [] }, candidate, active, SERIES, new Names({ active, candidate, layer, registry: null })).copyLine;
    };

    it('says a new series is new, and that it has no statement, never that one stays as published', () => {
        const without = { ...content, series: [] };
        expect(lines('Words.', without)).toBe('New series.');
        expect(lines(' ', without)).toBe('New series. It has no statement yet.');
        expect(lines('S', content)).toBe('');
    });
});
