import { describe, expect, it } from 'vitest';
import type { CatalogChange } from '../../catalog/diff';
import type { CandidateContent, Issue, RevisionContent, WorkingLayer } from '../../catalog/types';
import { asksForYou, countLine, displayFacts, foldLabel, type LedgerRow, type ScreenView } from '../publish-facts';
import { buildLedger } from '../publish-view';

// r5 curator-6: a series' photographs told once, over the ledger's own rows,
// which count and block as they did. Test values only.

const REV = `rev_${'2'.repeat(64)}`;
const id = (n: number) => `ph_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const range = (from: number, n: number) => Array.from({ length: n }, (_, index) => id(from + index));
const series = (name: string, title: string, photoIds: string[]) => ({ id: `ser_${name}`, slug: name, slugAliases: [], title, statement: 'S', shortStatement: 'S', photoIds, chapters: [], cover: { photoId: photoIds[0] }, derived: { photoCount: photoIds.length } });
const photo = (n: string) => ({ id: n, title: `Photo ${Number(n.slice(-4))}`, alt: { kind: 'described', text: 'Words' }, variants: { 640: { webp: { url: `/media/${n}.webp` } } } });
const reviewed = { state: 'reviewed' as const, fields: [] };
const change = (over: Partial<CatalogChange>): CatalogChange => ({ category: 'authored', field: '', before: null, after: null, visible: true, surfaces: ['series'], provenance: 'authored', review: reviewed, stale: false, summary: 'raw', ...over }) as CatalogChange;
const adds = (photoId: string, over: Partial<CatalogChange> = {}) => change({ id: `add${photoId.slice(-4)}`, record: { kind: 'photo', id: photoId }, category: 'new', ...over });
const moves = (seriesId: string, photoId: string, from: number, to: number, over: Partial<CatalogChange> = {}) => change({ id: `move${photoId.slice(-4)}`, record: { kind: 'series', id: seriesId }, field: `photoIds[${photoId}]`, category: 'moved', before: { position: from }, after: { position: to }, ...over });
const begins = (seriesId: string, photoCount: number) => change({ id: 'begins', record: { kind: 'series', id: seriesId }, category: 'new', after: { photoCount } });

function ledgerOf(changes: CatalogChange[], lists: ReturnType<typeof series>[], diagnostics: Issue[] = []) {
    const candidate = { site: { featuredSeriesIds: [] }, series: lists, photos: lists.flatMap((entry) => entry.photoIds.map(photo)) } as unknown as CandidateContent;
    const active = { site: { featuredSeriesIds: [] }, series: [], photos: [] } as unknown as RevisionContent;
    const layer = { site: null, series: lists.map((entry) => ({ ...entry, kind: 'series', version: 1 })), photos: candidate.photos.map((entry) => ({ ...entry, kind: 'photo', version: 1 })) } as unknown as WorkingLayer;
    return buildLedger({ diff: { activeRevisionId: REV, empty: false, changes }, layer, active, candidate, registry: null, review: { bases: new Map(), inbox: new Map(), unreadable: new Set() }, activations: [], issues: null, diagnostics, media: { draft: (url) => `/draft${url}`, live: (url) => url } });
}

const harvest = series('harvest', 'Harvest', range(1, 3));
const winter = series('winter', 'Winter Lights', range(101, 40));

describe("a series' photographs, told once", () => {
    it('puts a new series and all it brings in one set, its own row first, and counts every row', () => {
        const caption = change({ id: 'caption', record: { kind: 'photo', id: id(101) }, field: 'caption' });
        const { ledger } = ledgerOf([begins('ser_harvest', 3), caption, ...harvest.photoIds.map((photoId) => adds(photoId))], [harvest, winter]);
        expect(ledger.sets).toHaveLength(1);
        expect(ledger.sets![0]).toMatchObject({ kind: 'new', series: 'Harvest', head: 'chg-begins', rows: ['chg-add0001', 'chg-add0002', 'chg-add0003'], after: 0 });
        expect(ledger.sets![0].strip.map((entry) => [entry.at, entry.src, entry.changed])).toEqual([1, 2, 3].map((at) => [at, `/draft/media/${id(at)}.webp`, undefined]));
        expect(ledger.authored.map((row) => row.id)).toEqual(['chg-begins', 'chg-add0001', 'chg-add0002', 'chg-add0003', 'chg-caption']);
        expect(countLine(ledger, 0)).toBe('5 changes for visitors, all yours.');
    });

    it('says how many move or join, with the places around them in a long series', () => {
        const { ledger } = ledgerOf([moves('ser_winter', id(105), 9, 5), moves('ser_winter', id(131), 28, 31)], [winter]);
        const [set] = ledger.sets!;
        expect(set).toMatchObject({ kind: 'moved', head: null, summary: 'Winter Lights: 2 photographs move', after: 8 });
        expect(set.strip.map((entry) => entry.at)).toEqual([4, 5, 6, 30, 31, 32]);
        expect(set.strip.filter((entry) => entry.changed).map((entry) => [entry.was, entry.at])).toEqual([[9, 5], [28, 31]]);
        expect(ledgerOf([adds(id(139)), adds(id(140))], [winter]).ledger.sets![0]).toMatchObject({ kind: 'added', summary: 'Add 2 photographs to Winter Lights', after: 0 });
    });

    it('leaves a single move or a single photograph its own row', () => {
        expect(ledgerOf([moves('ser_winter', id(105), 9, 5), adds(id(140))], [winter]).ledger.sets).toBeUndefined();
        const one = series('one', 'One', [id(1)]);
        const { ledger } = ledgerOf([begins('ser_one', 1), adds(id(1))], [one]);
        expect(ledger.sets).toBeUndefined();
        expect(ledger.authored[0].summary).toBe('One is published, with 1 photograph');
    });

    it('lists the blockers in the order of the rows they name, once a set gathers its rows', () => {
        const waits = { state: 'unreviewed' as const, fields: [{ record: { kind: 'photo' as const, id: id(2) }, field: 'title', state: 'unreviewed' as const, reason: 'edited' as const }] };
        const caption = change({ id: 'caption', record: { kind: 'photo', id: id(101) }, field: 'caption', review: { ...waits, fields: [{ ...waits.fields[0], record: { kind: 'photo', id: id(101) }, field: 'caption' }] } });
        const { ledger, blockers } = ledgerOf([begins('ser_harvest', 3), caption, adds(id(1)), adds(id(2), { review: waits }), adds(id(3))], [harvest, winter]);
        expect(blockers.map((blocker) => blocker.rowId)).toEqual(['chg-add0002', 'chg-caption']);
        expect(ledger.authored.filter((row) => row.blocks).map((row) => row.id)).toEqual(['chg-add0002', 'chg-caption']);
        // A check that passes keeps the sets.
        const facts = displayFacts({ kind: 'ledger', draftNumber: 3, draftHash: 'x', active: { number: 2, hash: 'y' }, ledger, blockers, panel: {}, rollbackReady: { state: 'verified' } } as unknown as ScreenView, { kind: 'valid', stakes: '' }, '/p');
        expect(facts.ledger.sets).toEqual(ledger.sets);
    });
});

describe('what is never folded away', () => {
    const row = (over: Partial<LedgerRow> = {}): LedgerRow => ({ id: 'chg-a', kind: 'New', review: 'reviewed', summary: 'Add it', blocks: false, ...over });

    it('is a row that blocks, waits on a review, or holds a control', () => {
        expect(asksForYou(row(), [])).toBe(false);
        expect(asksForYou(row({ review: 'confirmed' }), [])).toBe(false);
        const asks: Partial<LedgerRow>[] = [{ blocks: true }, { review: 'not-reviewed' }, { review: 'stale' }, { review: 'generated' }, { review: 'conflict' }, { fix: { type: 'hint', text: 'Do it.' } }, { ways: [{ label: 'Open it', href: '/x' }] }, { putBack: { seriesId: 'ser_a', version: 1, name: 'A' } }];
        for (const over of asks) expect(asksForYou(row(over), [])).toBe(true);
    });

    it('is a row a warning is about', () => {
        const warning = { code: 'description.length', severity: 'warning', record: { kind: 'photo', id: id(2) }, field: 'alt', message: 'It is long.' } as Issue;
        const { ledger, warnings } = ledgerOf([begins('ser_harvest', 3), ...harvest.photoIds.map((photoId) => adds(photoId))], [harvest], [warning]);
        expect(warnings.map((entry) => entry.rows)).toEqual([['chg-add0002']]);
        expect(ledger.authored.filter((entry) => asksForYou(entry, warnings)).map((entry) => entry.id)).toEqual(['chg-add0002']);
    });

    it("says how many it folds, and that others stay", () => {
        const [set] = ledgerOf([begins('ser_harvest', 3), ...harvest.photoIds.map((photoId) => adds(photoId))], [harvest]).ledger.sets!;
        expect(foldLabel(set, set.rows)(false)).toBe('Show each of the 3 photographs, with 3 descriptions');
        expect(foldLabel(set, set.rows.slice(1))(true)).toBe('Hide the other 2 photographs, with 2 descriptions');
        expect(foldLabel({ ...set, described: [set.rows[0]] }, set.rows)(false)).toBe('Show each of the 3 photographs, with 1 description');
        // One left in the open is read there, so the fold doesn't count it; and photographs that only move are on the site already.
        expect(foldLabel({ ...set, described: [set.rows[0]] }, set.rows.slice(1))(false)).toBe('Show the other 2 photographs');
        const [moved] = ledgerOf([moves('ser_winter', id(105), 9, 5), moves('ser_winter', id(131), 28, 31)], [winter]).ledger.sets!;
        expect(foldLabel(moved, moved.rows)(false)).toBe('Show each of the 2 photographs');
    });
});
