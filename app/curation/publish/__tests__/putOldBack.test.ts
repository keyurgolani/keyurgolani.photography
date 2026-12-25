// @vitest-environment node
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashValue } from '@/lib/catalog/review';
import { rollback } from '@/lib/catalog/rollback';
import type { AuthoredRecord } from '@/lib/catalog/types';
import { readActivePointer, readAuthoredRecord } from '@/lib/catalog/working-layer';
import { AUTHORED_LOCK, writeAuthoredRecord } from '@/lib/catalog/working-layer-writer';
import { IDLE_STATE, type ChangedItem, type OldValueOffer, type PublishState } from '@/lib/curation/publish-facts';
import { withLock } from '@/lib/storage/lock';
import { folderBytes } from '@/test/helpers/folderBytes';
import { setDataDir } from '@/test/helpers/tempDataRoot';
import { BREAKWATER, createPublishFixture, fixBoth, LOW_TIDE, LOW_TIDE_IDS, publishFromCli, reopenBreakwater, SALT_ROADS, SALT_ROADS_IDS, type PublishFixture } from '@/test/helpers/publishFixture';

// r5 curator-7 on real data roots: what the live revision changed, and Put
// the old one back, which writes the draft only, refuses once the value
// moved, and never touches a published revision. Test values only.

const session = { anonymous: false };
class Refused extends Error {
    readonly digest = 'NEXT_HTTP_ERROR_FALLBACK;404';
}
vi.mock('@/lib/curation/auth', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    requireCurator: async () => {
        if (session.anonymous) throw new Refused('NEXT_NOT_FOUND');
        return {};
    },
}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));

const { loadPublishPage } = await import('../load');
const { publishAction } = await import('../actions');

type Kind = 'series' | 'photo';
const STATEMENT = 'Mornings on the estuary, after the rain.';
const PHOTO = LOW_TIDE_IDS[2];
let fixture: PublishFixture;
let restore: () => void;

async function edit(kind: Kind, id: string, change: (record: never) => object): Promise<void> {
    const record = (await readAuthoredRecord(fixture.root, kind, id)) as AuthoredRecord;
    const live = await readActivePointer(fixture.root);
    await writeAuthoredRecord({ ...record, ...change(record as never) } as never, { expectedVersion: record.version, root: fixture.root, review: { baseRevisionId: live!.revisionId, origin: 'curator', actor: 'keyur', reviewedAt: new Date().toISOString() } });
}

/** Revision 3 live: a new cover, statement and photograph title, and Salt Roads' last two photographs first. */
beforeEach(async () => {
    session.anonymous = false;
    fixture = await createPublishFixture();
    restore = setDataDir(fixture.root);
    await fixBoth(fixture);
    await edit('series', LOW_TIDE, () => ({ cover: { photoId: LOW_TIDE_IDS[1] }, statement: STATEMENT }));
    await edit('series', SALT_ROADS, ({ photoIds }: { photoIds: string[] }) => ({ photoIds: [...photoIds.slice(-2), ...photoIds.slice(0, -2)] }));
    await edit('photo', PHOTO, () => ({ title: 'Harbor wall, wet' }));
    await publishFromCli(fixture);
}, 60_000);

afterEach(async () => {
    restore();
    await fixture.cleanup();
});

async function page() {
    const loaded = await loadPublishPage();
    if (loaded.state !== 'ready') throw new Error(`The page is ${loaded.state}`);
    return loaded;
}
const items = async (): Promise<ChangedItem[]> => (await page()).history.entries[0].changed?.items ?? [];
const itemFor = async (id: string, field: string) => (await items()).find((item) => item.key.endsWith(`-${id}-${field}`)) as ChangedItem;

const post = (offer: OldValueOffer, over: Record<string, string> = {}): Promise<PublishState> => {
    const form = new FormData();
    const { live, record: _record, ...fields } = offer;
    void _record;
    for (const [name, value] of Object.entries({ intent: 'put-old-back', ...fields, active: live, ...over })) form.set(name, value);
    return publishAction(IDLE_STATE, form);
};
const undoOf = (state: PublishState): FormData => {
    if (state.answer?.kind !== 'reverted' || !state.answer.undo) throw new Error('No undo');
    const form = new FormData();
    for (const [name, value] of Object.entries({ intent: 'undo-published', ...state.answer.undo })) form.set(name, String(value));
    return form;
};
const valueIn = async (kind: Kind, id: string, field: string) => ((await readAuthoredRecord(fixture.root, kind, id)) as unknown as Record<string, unknown>)[field];
const publishedBytes = () =>
    ['revisions', 'activations', 'active'].map((name) => {
        const bytes = folderBytes(path.join(fixture.root, 'catalog', name));
        expect(Object.keys(bytes ?? {}).length, name).toBeGreaterThan(0);
        return bytes;
    });

describe('What it changed', () => {
    it("lists the live revision's changes, only on its entry, and offers a cover, words and an order", async () => {
        const { history } = await page();
        expect(history.entries.slice(1).every((entry) => entry.changed === undefined)).toBe(true);
        const { items: listed } = history.entries[0].changed!;
        expect(listed.filter((item) => item.old).map((item) => item.old!.record).sort()).toEqual(['the cover of Low Tide Hours', 'the order of Salt Roads', 'the short statement of Low Tide Hours', 'the statement of Low Tide Hours', 'the title of Harbor wall, wet', 'Breakwater, first light'].sort());
        expect(listed.filter((item) => !item.old).map((item) => item.summary)).toEqual(['Home features Salt Roads and Low Tide Hours']);
        expect((await itemFor(LOW_TIDE, 'cover')).compare).toMatchObject({ type: 'images', before: { alt: expect.any(String) }, after: { alt: expect.any(String) } });
        expect((await itemFor(LOW_TIDE, 'statement')).compare).toMatchObject({ type: 'text', after: STATEMENT });
    });

    it('reads a restore against the revision it replaced', async () => {
        const [, second] = fixture.revisions;
        const result = await rollback({ dataRoot: fixture.root, revisionId: second, expectedActiveRevisionId: (await readActivePointer(fixture.root))!.revisionId, actor: 'keyur', reason: 'Back.' });
        expect(result.outcome).toBe('ROLLED_BACK');
        const statement = await itemFor(LOW_TIDE, 'statement');
        expect(statement.compare).toMatchObject({ before: STATEMENT });
    });
});

describe('Put the old one back', () => {
    const OLD: [Kind, string, string][] = [['series', LOW_TIDE, 'cover'], ['series', LOW_TIDE, 'statement'], ['photo', PHOTO, 'title'], ['series', SALT_ROADS, 'photoIds']];

    it.each(OLD)('writes the old value of a %s %s %s to the draft only, and can take it back', async (kind, id, field) => {
        const live = await valueIn(kind, id, field);
        const { old } = await itemFor(id, field);
        const before = publishedBytes();
        const answer = await post(old!);
        expect(answer.answer).toMatchObject({ kind: 'reverted', text: expect.stringMatching(/^The old .+ is back in the draft\. Check it, then publish it for visitors to see it\.$/) });
        const now = await valueIn(kind, id, field);
        expect(hashValue(now)).toBe(old!.oldHash);
        expect(hashValue(now)).not.toBe(hashValue(live));
        // Every published revision, and what's live, byte for byte.
        expect(publishedBytes()).toEqual(before);
        // It's a reviewed change of the draft, ready to publish, and the entry says it's back.
        const after = await page();
        expect(after.view.kind).toBe('ledger');
        expect(after.view.ledger.authored.every((row) => !row.blocks)).toBe(true);
        expect(await itemFor(id, field)).toMatchObject({ back: true, why: 'The old one is back in the draft. Publish it for visitors to see it.' });
        const undone = await publishAction(IDLE_STATE, undoOf(answer));
        expect(undone.answer).toMatchObject({ kind: 'reverted', text: expect.stringMatching(/ is back in the draft, as visitors see it now\.$/) });
        expect(await valueIn(kind, id, field)).toEqual(live);
        expect((await page()).view.kind).toBe('nothing');
        expect(publishedBytes()).toEqual(before);
    }, 60_000);

    it.each(OLD)('refuses when the %s %s %s changed again since, and writes nothing', async (kind, id, field) => {
        const { old } = await itemFor(id, field);
        await edit(kind, id, (record: { photoIds: string[] }) => ({ [field]: field === 'cover' ? { photoId: LOW_TIDE_IDS[3] } : field === 'photoIds' ? [...record.photoIds].reverse() : 'Said another way' }));
        const before = folderBytes(fixture.root);
        const answer = await post(old!);
        expect(answer.answer).toEqual({ kind: 'fix-refused', rowId: `old-${kind}-${id}-${field}`, text: 'It changed again since the page loaded, so nothing was written.' });
        expect(folderBytes(fixture.root)).toEqual(before);
        expect(await itemFor(id, field)).toMatchObject({ why: "You changed it again in the draft, so the old one can't go back over it." });
        expect((await itemFor(id, field)).old).toBeUndefined();
    }, 60_000);

    it('calls a photograph with no title by its file, never its ID, and so does taking it back', async () => {
        await edit('photo', PHOTO, () => ({ title: undefined, caption: 'Before the rain.' }));
        await publishFromCli(fixture);
        const { old } = await itemFor(PHOTO, 'caption');
        const answer = await post(old!);
        const undone = await publishAction(IDLE_STATE, undoOf(answer));
        for (const { answer: said } of [answer, undone]) {
            expect(said).toMatchObject({ kind: 'reverted', text: expect.stringMatching(/ of [^ ]+\.jpg is back in the draft/) });
            expect(JSON.stringify(said)).not.toMatch(/ of ph_/);
        }
    }, 60_000);

    it('goes back beside another change to the same series, and leaves that one', async () => {
        const { old } = await itemFor(LOW_TIDE, 'cover');
        await edit('series', LOW_TIDE, () => ({ shortStatement: 'Mornings, on the estuary.' }));
        expect((await post(old!)).answer?.kind).toBe('reverted');
        expect(await valueIn('series', LOW_TIDE, 'shortStatement')).toBe('Mornings, on the estuary.');
    });

    it('writes nothing while another write holds the working catalog, and may be pressed again', async () => {
        const { old } = await itemFor(LOW_TIDE, 'cover');
        const version = async () => (await readAuthoredRecord(fixture.root, 'series', LOW_TIDE))!.version;
        const before = await version();
        const busy = await withLock(AUTHORED_LOCK, { root: fixture.root, leaseMs: 60_000, waitMs: 0 }, () => post(old!));
        expect(busy.answer).toEqual({ kind: 'fix-refused', rowId: `old-series-${LOW_TIDE}-cover`, text: 'Another write holds the working catalog, so nothing was written. Try again in a moment.', retry: true });
        expect(await version()).toBe(before);
        expect((await post(old!)).answer?.kind).toBe('reverted');
        // The press waits its 5 s for the other write before it gives up.
    }, 20_000);

    it('acts once when a press is posted twice', async () => {
        const { old } = await itemFor(LOW_TIDE, 'statement');
        await post(old!);
        const { version } = (await readAuthoredRecord(fixture.root, 'series', LOW_TIDE))!;
        expect((await post(old!)).answer).toMatchObject({ kind: 'reverted', text: expect.stringContaining('is back in the draft') });
        expect((await readAuthoredRecord(fixture.root, 'series', LOW_TIDE))!.version).toBe(version);
    });

    it('refuses an old order once the draft holds other photographs, and an old cover that left the series', async () => {
        const order = (await itemFor(SALT_ROADS, 'photoIds')).old!;
        await edit('series', SALT_ROADS, ({ photoIds }: { photoIds: string[] }) => ({ photoIds: photoIds.slice(0, -1) }));
        expect((await post(order)).answer).toMatchObject({ kind: 'fix-refused', text: 'The draft holds other photographs in this series now, so nothing was written.' });
        expect((await itemFor(SALT_ROADS, 'photoIds')).why).toBe("The draft holds other photographs in this series now, so the old one can't go back.");
    });

    it('refuses when another revision is live, when the page never showed it, and for anyone not signed in', async () => {
        const { old } = await itemFor(LOW_TIDE, 'statement');
        const before = folderBytes(fixture.root);
        const forged: Record<string, string>[] = [{ field: 'slug' }, { kind: 'site', id: 'site', field: 'featuredSeriesIds' }, { oldHash: 'x' }, { before: '../../etc' }];
        for (const over of forged) {
            expect((await post(old!, over)).answer).toMatchObject({ kind: 'fix-refused', text: expect.stringContaining("The page sent a change it didn't show") });
        }
        expect((await post(old!, { oldHash: 'a'.repeat(64) })).answer).toMatchObject({ kind: 'fix-refused' });
        session.anonymous = true;
        await expect(post(old!)).rejects.toThrow('NEXT_NOT_FOUND');
        session.anonymous = false;
        expect(folderBytes(fixture.root)).toEqual(before);
        await edit('photo', PHOTO, () => ({ caption: 'Wet.' }));
        await publishFromCli(fixture);
        expect((await post(old!)).answer).toMatchObject({ kind: 'fix-refused', text: 'The live revision changed since the page loaded, so nothing was written.' });
        expect(await valueIn('series', LOW_TIDE, 'statement')).toBe(STATEMENT);
    });
});

// r5 cm-undo-more: a photograph's place in a series goes back on its own.
describe('A photograph the live revision added to a series, took out, or moved', () => {
    const [ADDED, TAKEN, MOVED] = [BREAKWATER, SALT_ROADS_IDS[4], SALT_ROADS_IDS[2]];
    const members = async (id: string) => (await valueIn('series', id, 'photoIds')) as string[];
    const without = (id: string) => ({ photoIds }: { photoIds: string[] }) => ({ photoIds: photoIds.filter((entry) => entry !== id) });
    const placeOf = (photoId: string) => itemFor(photoId, 'series');
    const rowId = (photoId: string) => `old-photo-${photoId}-series`;

    /** Revision 4 takes one photograph out of Salt Roads and moves another to Low Tide Hours; or, `add`, revision 3 as it is, which added one. */
    async function takeAndMove() {
        await edit('series', SALT_ROADS, ({ photoIds }: { photoIds: string[] }) => ({ photoIds: photoIds.filter((id) => id !== TAKEN && id !== MOVED) }));
        await edit('series', LOW_TIDE, ({ photoIds }: { photoIds: string[] }) => ({ photoIds: [...photoIds, MOVED] }));
        await publishFromCli(fixture);
    }

    it('takes an added one out of the draft, leaves the rest as it is, and can take that back', async () => {
        const item = await placeOf(ADDED);
        expect(item.old).toMatchObject({ label: 'Take it out of Low Tide Hours', record: 'Breakwater, first light' });
        const [live, published] = [await members(LOW_TIDE), publishedBytes()];
        const answer = await post(item.old!);
        expect(answer.answer).toMatchObject({ kind: 'reverted', text: 'Breakwater, first light is out of Low Tide Hours, in the draft. Check it, then publish it for visitors to see it.', undo: { text: 'The draft has Low Tide Hours without Breakwater, first light.' } });
        expect(await members(LOW_TIDE)).toEqual(live.filter((id) => id !== ADDED));
        expect(publishedBytes()).toEqual(published);
        const after = await page();
        expect(after.view.ledger.authored.every((row) => !row.blocks)).toBe(true);
        expect(await placeOf(ADDED)).toMatchObject({ back: true, why: 'The draft has it as it was before. Publish it for visitors to see the change.' });
        // A second post of the same press acts once.
        const { version } = (await readAuthoredRecord(fixture.root, 'series', LOW_TIDE))!;
        expect((await post(item.old!)).answer?.kind).toBe('reverted');
        expect((await readAuthoredRecord(fixture.root, 'series', LOW_TIDE))!.version).toBe(version);
        const undo = undoOf(answer);
        undo.set('photographs', 'yes');
        expect((await publishAction(IDLE_STATE, undo)).answer).toMatchObject({ kind: 'reverted', text: 'The photographs of Low Tide Hours are in the draft again as you had them.' });
        expect(await members(LOW_TIDE)).toEqual(live);
        expect((await page()).view.kind).toBe('nothing');
        expect(publishedBytes()).toEqual(published);
    }, 60_000);

    it('puts one taken out back where it was, beside an order changed since, and can take that back', async () => {
        const order = await members(SALT_ROADS);
        await takeAndMove();
        await edit('series', SALT_ROADS, ({ photoIds }: { photoIds: string[] }) => ({ photoIds: [...photoIds.slice(1), photoIds[0]] }));
        const [draft, published] = [await members(SALT_ROADS), publishedBytes()];
        const { old } = await placeOf(TAKEN);
        expect(old).toMatchObject({ label: 'Put it back in Salt Roads', record: 'Net sheds' });
        const answer = await post(old!);
        const now = await members(SALT_ROADS);
        expect(answer.answer).toMatchObject({ kind: 'reverted', text: `Net sheds is back in Salt Roads, at position ${now.indexOf(TAKEN) + 1} of ${now.length}, in the draft. Check it, then publish it for visitors to see it.` });
        expect(now.filter((id) => id !== TAKEN)).toEqual(draft);
        // After the nearest one before it that's still there.
        expect(now[now.indexOf(TAKEN) - 1]).toBe(order.slice(0, order.indexOf(TAKEN)).filter((id) => id !== MOVED).at(-1));
        expect((await publishAction(IDLE_STATE, undoOf(answer))).answer?.kind).toBe('reverted');
        expect(await members(SALT_ROADS)).toEqual(draft);
        expect(publishedBytes()).toEqual(published);
    }, 60_000);

    it('puts a moved one back in its old series and out of the new one', async () => {
        const order = await members(SALT_ROADS);
        await takeAndMove();
        const published = publishedBytes();
        const { old } = await placeOf(MOVED);
        const answer = await post(old!);
        expect(answer.answer).toMatchObject({ kind: 'reverted', text: expect.stringMatching(/^Salt pans is back in Salt Roads, at position \d of 7, and out of Low Tide Hours, in the draft\./) });
        expect(answer.answer).not.toHaveProperty('undo');
        expect(await members(SALT_ROADS)).toEqual(order.filter((id) => id !== TAKEN));
        expect(await members(LOW_TIDE)).not.toContain(MOVED);
        expect((await page()).view.ledger.authored.every((row) => !row.blocks)).toBe(true);
        expect(await placeOf(MOVED)).toMatchObject({ back: true });
        expect(publishedBytes()).toEqual(published);
    }, 60_000);

    it('finishes a move back that stopped between its two series', async () => {
        await takeAndMove();
        const { old } = await placeOf(MOVED);
        await edit('series', SALT_ROADS, ({ photoIds }: { photoIds: string[] }) => ({ photoIds: [...photoIds, MOVED] }));
        expect((await post(old!)).answer?.kind).toBe('reverted');
        expect(await members(LOW_TIDE)).not.toContain(MOVED);
        expect((await members(SALT_ROADS)).filter((id) => id === MOVED)).toHaveLength(1);
    }, 60_000);

    it('refuses, with nothing written, once it moved again, is the cover, or waits in the Inbox', async () => {
        const { old } = await placeOf(ADDED);
        const refuses = async (text: string, why: string) => {
            const before = folderBytes(fixture.root);
            expect((await post(old!)).answer).toEqual({ kind: 'fix-refused', rowId: rowId(ADDED), text });
            expect(folderBytes(fixture.root)).toEqual(before);
            expect(await placeOf(ADDED)).toMatchObject({ why });
            expect((await placeOf(ADDED)).old).toBeUndefined();
        };
        const cover = await valueIn('series', LOW_TIDE, 'cover');
        await edit('series', LOW_TIDE, () => ({ cover: { photoId: ADDED } }));
        await refuses("It's the cover, the opening photograph or a chapter's first photograph in the draft, so nothing was written. Choose another there first.", "It's the cover, the opening photograph or a chapter's first photograph in the draft, so choose another there first.");
        await edit('series', LOW_TIDE, () => ({ cover, chapters: [{ id: 'chapter-a', title: 'A', startPhotoId: ADDED }] }));
        await refuses("It's the cover, the opening photograph or a chapter's first photograph in the draft, so nothing was written. Choose another there first.", "It's the cover, the opening photograph or a chapter's first photograph in the draft, so choose another there first.");
        await edit('series', LOW_TIDE, () => ({ chapters: [] }));
        await edit('series', LOW_TIDE, without(ADDED));
        await edit('series', SALT_ROADS, ({ photoIds }: { photoIds: string[] }) => ({ photoIds: [...photoIds, ADDED] }));
        await refuses('It changed again since the page loaded, so nothing was written.', "You moved it again in the draft, so it can't go back from here.");
    }, 60_000);

    it('refuses while the Inbox item that placed it is open again', async () => {
        const { old } = await placeOf(ADDED);
        await reopenBreakwater(fixture);
        const before = folderBytes(fixture.root);
        expect((await post(old!)).answer).toMatchObject({ kind: 'fix-refused', text: expect.stringContaining('Decide it in the Inbox first') });
        expect(folderBytes(fixture.root)).toEqual(before);
    }, 60_000);

    it('refuses one whose series left Work, or whose image is new, and a busy write may be pressed again', async () => {
        await takeAndMove();
        const { old } = await placeOf(TAKEN);
        const busy = await withLock(AUTHORED_LOCK, { root: fixture.root, leaseMs: 60_000, waitMs: 0 }, () => post(old!));
        expect(busy.answer).toMatchObject({ kind: 'fix-refused', retry: true });
        const pinned = await valueIn('photo', TAKEN, 'assetRevision');
        await edit('photo', TAKEN, () => ({ assetRevision: `sha256-${'e'.repeat(64)}` }));
        expect((await post(old!)).answer).toMatchObject({ kind: 'fix-refused', text: expect.stringContaining('new image') });
        await edit('photo', TAKEN, () => ({ assetRevision: pinned }));
        await edit('series', SALT_ROADS, () => ({ visibility: 'hidden' }));
        expect((await post(old!)).answer).toMatchObject({ kind: 'fix-refused', text: "The series it was in isn't published in the draft now, so nothing was written." });
    }, 60_000);

    it('refuses a forged place, another live revision, and anyone not signed in', async () => {
        const { old } = await placeOf(ADDED);
        const before = folderBytes(fixture.root);
        const forged: Record<string, string>[] = [{ oldHash: 'a'.repeat(64) }, { valueHash: 'a'.repeat(64) }, { id: LOW_TIDE_IDS[0] }, { kind: 'series', id: LOW_TIDE }, { before: 'x' }];
        for (const over of forged) expect((await post(old!, over)).answer).toMatchObject({ kind: 'fix-refused' });
        session.anonymous = true;
        await expect(post(old!)).rejects.toThrow('NEXT_NOT_FOUND');
        session.anonymous = false;
        expect(folderBytes(fixture.root)).toEqual(before);
        await edit('photo', PHOTO, () => ({ caption: 'Wet.' }));
        await publishFromCli(fixture);
        expect((await post(old!)).answer).toMatchObject({ kind: 'fix-refused', text: 'The live revision changed since the page loaded, so nothing was written.' });
    }, 60_000);
});
