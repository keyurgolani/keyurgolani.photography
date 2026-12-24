// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { folderBytes } from '../../../test/helpers/folderBytes';
import { setDataDir } from '../../../test/helpers/tempDataRoot';
import { isDeletedSeries } from '../../catalog/deleted-series';
import { runEditRecord } from '../../catalog/edit-record';
import { FIELD_LIMITS } from '../../catalog/plain-text';
import { SERIES_ID_RE } from '../../catalog/schema';
import { createTestCatalog, type TestCatalog } from '../../catalog/testing';
import type { AuthoredSeries } from '../../catalog/types';
import { authoredRecordDir, readAuthoredRecord } from '../../catalog/working-layer';
import { AUTHORED_LOCK, writeAuthoredRecord } from '../../catalog/working-layer-writer';
import { withLock } from '../../storage/lock';
import { WEB_ACTOR } from '../inbox-form';
import { createCurationFixture } from './curationFixtures';
import { noteMade, seriesMadeDir } from '../series-made';
import { loadSeriesDetail, loadSeriesScreen, runSeriesAction } from '../series-form';
import { STALE_ANSWER, type SeriesActionState } from '../series-view';

// #150's 2a: the curator's Series screen, on a real data root. A new series opens from `photos edit`'s newSeries(),
// every field is cleaned by its checkText(), and every save goes through writeAuthoredRecord() with the version the
// page showed. app/curation/series/actions.ts calls runSeriesAction() only after requireCurator() lets the request
// in; __tests__/seriesBoundary.test.ts and the route inventory cover the refusals.

const HARBOR = 'ser_fixture-00';
const DRAFT = 'ser_fixture-01';
const GALLERY = 'ser_gallery';
const CARRY_OVER = { reason: 'Owner, 2026-01-01: carry the legacy Gallery over as it is.', at: '2026-01-01T00:00:00.000Z' };

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/**
 * A published series, a draft one that also answers to an old slug, and Gallery, carried over at the launch with no
 * statements, as `photos carry-over` leaves it. Served as the data root.
 */
async function world(): Promise<TestCatalog> {
    const catalog = await createTestCatalog({
        seed: 150,
        photos: 6,
        series: [
            { id: HARBOR, photos: 2, title: 'Harbor', visibility: 'published' },
            { id: DRAFT, photos: 2, title: 'Salt roads', slugAliases: ['old-roads'], visibility: 'draft' },
            { id: GALLERY, slug: 'gallery', photos: 2, title: 'Gallery', statement: '', shortStatement: '', visibility: 'published' },
        ],
    });
    cleanups.push(() => catalog.cleanup());
    cleanups.push(setDataDir(catalog.root));
    const gallery = (await readAuthoredRecord(catalog.root, 'series', GALLERY))!;
    await writeAuthoredRecord({ ...gallery, carryOver: CARRY_OVER }, { expectedVersion: gallery.version, root: catalog.root, carryOver: true });
    return catalog;
}

function form(fields: Record<string, string>): FormData {
    const data = new FormData();
    for (const [name, value] of Object.entries(fields)) data.set(name, value);
    return data;
}

/** New series' form, with the active revision the page showed: none, in the worlds below unless a test says. */
const createForm = (fields: Record<string, string>) => form({ base: 'none', ...fields });

const series = async (root: string, id: string) => (await readAuthoredRecord(root, 'series', id)) as AuthoredSeries;

/** The series page's form for `record`, as SeriesEditForm sends it, with `change` over what it shows. */
function editForm(record: AuthoredSeries, change: Partial<Record<'title' | 'statement' | 'shortStatement' | 'visibility', string>> = {}, extra: Record<string, string> = {}): FormData {
    return form({ seriesId: record.id, version: String(record.version), base: 'none', title: record.title, statement: record.statement, shortStatement: record.shortStatement, visibility: record.visibility, ...change, ...extra });
}

const run = (kind: 'create' | 'edit' | 'delete' | 'undelete', data: unknown, options: Parameters<typeof runSeriesAction>[2] = {}): Promise<SeriesActionState> => runSeriesAction(kind, data, options);

/** A series record made by another writer, as `photos edit` would make it. */
const elsewhere = (id: string, slug: string) => ({ kind: 'series' as const, id, slug, title: 'Elsewhere', statement: '', shortStatement: '', photoIds: [], chapters: [], cover: null, visibility: 'draft' as const });

const authored = (root: string) => folderBytes(path.join(root, 'authored'));

describe('New series', { timeout: 30_000 }, () => {
    it('opens a draft from newSeries(), with an ID and a slug made from the title, stamped as the web curator', async () => {
        const { root } = await world();
        const state = await run('create', createForm({ title: 'Night ferries' }));
        expect(state).toMatchObject({ status: 'done', action: 'create', seriesId: 'ser_night-ferries', href: '/curation/series/ser_night-ferries' });
        if (state.status === 'idle') throw new Error('no answer');
        expect(state.message).toBe('Made Night ferries, a draft. Nothing is public until you publish.');
        const made = await series(root, 'ser_night-ferries');
        // newSeries()'s draft, with the title the curator typed and nothing else filled in.
        expect(made).toMatchObject({ version: 1, kind: 'series', id: 'ser_night-ferries', slug: 'night-ferries', slugAliases: [], title: 'Night ferries', statement: '', shortStatement: '', photoIds: [], chapters: [], cover: null, visibility: 'draft' });
        expect(made.carryOver).toBeUndefined();
        expect(made.review?.fields.title).toMatchObject({ origin: 'curator', actor: WEB_ACTOR });
    });

    it('takes the web address the curator typed', async () => {
        const { root } = await world();
        expect(await run('create', createForm({ title: 'Night ferries', slug: 'ferries-at-night' }))).toMatchObject({ status: 'done', seriesId: 'ser_ferries-at-night' });
        expect((await series(root, 'ser_ferries-at-night')).slug).toBe('ferries-at-night');
    });

    it('makes a generated slug unique: a second series of the same title gets the next free one', async () => {
        const { root } = await world();
        await run('create', createForm({ title: 'Night ferries' }));
        expect(await run('create', createForm({ title: 'Night ferries' }))).toMatchObject({ status: 'done', seriesId: 'ser_night-ferries-2' });
        expect((await series(root, 'ser_night-ferries-2')).slug).toBe('night-ferries-2');
        // Said, however the title is cased or spaced, since only their addresses tell the two apart.
        expect(await run('create', createForm({ title: 'night  Ferries' }))).toMatchObject({ message: expect.stringMatching(/^Made night +Ferries, a draft at \/work\/night-ferries-3\. There was already a series called Night ferries, at \/work\/night-ferries(-2)?\. Nothing is public until you publish\.$/) });
        // Another series' slug alias, and a route the site keeps for itself, are taken too.
        expect(await run('create', createForm({ title: 'Old roads' }))).toMatchObject({ status: 'done', seriesId: 'ser_old-roads-2' });
        expect((await series(root, 'ser_old-roads-2')).slug).toBe('old-roads-2');
        expect(await run('create', createForm({ title: 'Work' }))).toMatchObject({ status: 'done', seriesId: 'ser_work-2' });
        expect((await series(root, 'ser_work-2')).slug).toBe('work-2');
    });

    it("gives the series an ID of its own when the slug is free but its ID isn't, keeping the slug", async () => {
        const { root } = await world();
        // A series whose ID reads `harbor-light` but whose slug moved on, as a rename with photos edit leaves it.
        const moved = { ...(await series(root, HARBOR)) };
        await writeAuthoredRecord({ ...moved, id: 'ser_harbor-light', slug: 'harbor-at-dusk', review: undefined, version: 0 } as never, { expectedVersion: 0, root });
        const state = await run('create', createForm({ title: 'Harbor light' }));
        expect(state).toMatchObject({ status: 'done', seriesId: 'ser_harbor-light-2' });
        expect((await series(root, 'ser_harbor-light-2')).slug).toBe('harbor-light');
        expect((await series(root, 'ser_harbor-light')).slug).toBe('harbor-at-dusk');
    });

    it('makes every ID it generates one SERIES_ID_RE takes, however long or short the title', async () => {
        const { root } = await world();
        const long = `${'Long exposure '.repeat(8)}harbor`;
        const made = await run('create', createForm({ title: long.slice(0, FIELD_LIMITS.title) }));
        expect(made.status).toBe('done');
        const short = await run('create', createForm({ title: 'A' }));
        expect(short.status).toBe('done');
        for (const state of [made, short]) {
            if (state.status === 'idle' || state.seriesId === null) throw new Error('no series');
            expect(state.seriesId).toMatch(SERIES_ID_RE);
            expect((await series(root, state.seriesId)).slug.length).toBeLessThanOrEqual(64);
        }
    });

    it('refuses a title it would have to clean away, with the CLI\'s rules, and writes nothing', async () => {
        const { root } = await world();
        const before = authored(root);
        expect(await run('create', createForm({ title: '   ' }))).toMatchObject({ status: 'invalid', field: 'title', message: 'A new series needs a title. Nothing was written.' });
        expect(await run('create', createForm({ title: 'x'.repeat(FIELD_LIMITS.title + 1) }))).toMatchObject({ status: 'invalid', field: 'title', message: `The title is ${FIELD_LIMITS.title + 1} characters long, over its limit of ${FIELD_LIMITS.title}. Nothing was written.` });
        expect(await run('create', createForm({ title: 'Night\u0007ferries' }))).toMatchObject({ status: 'invalid', field: 'title', message: "The title has a character that can't be kept, right after “Night”. Delete it, or type that part again. Nothing was written." });
        expect(await run('create', createForm({ title: 'Night\nferries' }))).toMatchObject({ status: 'invalid', field: 'title', message: "The title has a line break, which it can't hold. Nothing was written." });
        expect(authored(root)).toEqual(before);
    });

    it('refuses a bad, reserved or taken web address, and a title with nothing to make one from, writing nothing', async () => {
        const { root } = await world();
        const before = authored(root);
        const format = 'A web address is lowercase letters and digits in words joined by single hyphens, at most 64 characters. Nothing was written.';
        for (const slug of ['Night Ferries', 'night--ferries', '-ferries', 'night_ferries', 'n'.repeat(65)]) {
            expect(await run('create', createForm({ title: 'Night ferries', slug })), slug).toMatchObject({ status: 'invalid', field: 'slug', message: format });
        }
        expect(await run('create', createForm({ title: 'Night ferries', slug: 'work' }))).toMatchObject({ status: 'invalid', field: 'slug', message: 'The site keeps /work for its own pages. Choose another web address. Nothing was written.' });
        // Another series' slug, and another's old slug, which still leads to it.
        for (const slug of ['fixture-00', 'old-roads']) {
            expect(await run('create', createForm({ title: 'Night ferries', slug })), slug).toMatchObject({ status: 'invalid', field: 'slug', message: 'Another series has that web address already. Choose another. Nothing was written.' });
        }
        expect(await run('create', createForm({ title: '—' }))).toMatchObject({ status: 'invalid', field: 'slug', message: 'The title has no letters or digits to make a web address from. Type one. Nothing was written.' });
        expect(authored(root)).toEqual(before);
    });

    it('spells the letters NFKD keeps whole in the slug, and asks for a web address when the title has letters it can\'t hold', async () => {
        const { root } = await world();
        for (const [title, slug] of [['Łódź', 'lodz'], ['Straße', 'strasse'], ['Ærø', 'aero'], ['Þingvellir', 'thingvellir'], ['Œuvre', 'oeuvre'], ['Đakovo', 'dakovo'], ['Café Øresund', 'cafe-oresund']]) {
            const state = await run('create', createForm({ title }));
            if (state.status === 'idle' || state.seriesId === null) throw new Error(title);
            expect((await series(root, state.seriesId)).slug, title).toBe(slug);
        }
        const before = authored(root);
        for (const title of ['港の朝', 'Harbor 港']) {
            expect(await run('create', createForm({ title })), title).toMatchObject({ status: 'invalid', field: 'slug', message: "Some of the title's letters can't go in a web address. Type one. Nothing was written." });
        }
        // With a web address typed, such a title is fine.
        expect(authored(root)).toEqual(before);
        expect(await run('create', createForm({ title: '港の朝', slug: 'harbor-morning' }))).toMatchObject({ status: 'done', seriesId: 'ser_harbor-morning' });
    });

    it("refuses New series while a series can't be read, since its web address can't be checked, and writes nothing", async () => {
        const { root } = await world();
        fs.writeFileSync(path.join(authoredRecordDir(root, 'series', DRAFT), 'v1.json'), '{ not json');
        const before = authored(root);
        const unreadable = "A series can't be read, so a new one's web address can't be checked against it. Nothing was written. The server log names it.";
        expect(await run('create', createForm({ title: 'Night ferries' }))).toMatchObject({ status: 'refused', message: unreadable });
        expect(await run('create', createForm({ title: 'Night ferries', slug: 'night-ferries' }))).toMatchObject({ status: 'refused', message: unreadable });
        expect(authored(root)).toEqual(before);
    });

    const KEY = 'a'.repeat(32);

    it('makes one series when a press is repeated after its answer was lost (m-418)', async () => {
        const { root } = await world();
        for (const fields of [{ title: 'Harbour at dusk', key: KEY } as Record<string, string>, { title: 'Harbour at dawn', slug: 'dawn', key: 'b'.repeat(32) }]) {
            const first = await run('create', createForm(fields));
            if (first.status !== 'done' || first.seriesId === null) throw new Error('not made');
            const before = authored(root);
            expect(await run('create', createForm(fields))).toMatchObject({ status: 'done', seriesId: first.seriesId, href: first.href, message: `${fields.title} was already made by your earlier press, so no second one was made.` });
            expect(authored(root)).toEqual(before);
        }
    });

    it('still finds it once it was renamed or given photographs meanwhile, and names it as it is now', async () => {
        const { root } = await world();
        await run('create', createForm({ title: 'Harbour at dusk', key: KEY }));
        await run('edit', editForm(await series(root, 'ser_harbour-at-dusk'), { title: 'Dusk', statement: 'Words.', shortStatement: 'Words.', visibility: 'hidden' }));
        expect(await run('create', createForm({ title: 'Harbour at dusk', key: KEY }))).toMatchObject({ status: 'done', seriesId: 'ser_harbour-at-dusk', title: 'Dusk' });
    });

    it('makes another for another title, address or form, so nothing asked for is left out', async () => {
        const { root } = await world();
        await run('create', createForm({ title: 'Harbour at dusk', key: KEY }));
        expect(await run('create', createForm({ title: 'Night ferries', key: KEY }))).toMatchObject({ seriesId: 'ser_night-ferries' });
        expect(await run('create', createForm({ title: 'Harbour at dusk', slug: 'dusk', key: KEY }))).toMatchObject({ seriesId: 'ser_dusk' });
        expect(await run('create', createForm({ title: 'Harbour at dusk', key: 'b'.repeat(32) }))).toMatchObject({ seriesId: 'ser_harbour-at-dusk-2' });
        expect(await run('create', createForm({ title: 'Harbour at dusk', key: KEY }))).toMatchObject({ seriesId: 'ser_harbour-at-dusk' });
        const before = authored(root);
        expect(await run('create', createForm({ title: 'Harbour at noon', key: 'no key' }))).toMatchObject({ status: 'invalid' });
        expect(authored(root)).toEqual(before);
    });

    it('never takes a note for a series that was not made, though another has its ID now', async () => {
        const { root } = await world();
        await withLock(AUTHORED_LOCK, { root, leaseMs: 60_000 }, (lock) => noteMade(root, { key: KEY, title: 'Night ferries', typed: '', seriesId: 'ser_night-ferries', reviewedAt: '2026-01-01T00:00:00.000Z' }, lock));
        await writeAuthoredRecord(elsewhere('ser_night-ferries', 'elsewhere'), { expectedVersion: 0, root });
        expect(await run('create', createForm({ title: 'Night ferries', key: KEY }))).toMatchObject({ status: 'done', seriesId: 'ser_night-ferries-2' });
    });

    it('makes a series all the same when the notes cannot be read', async () => {
        const { root } = await world();
        fs.mkdirSync(seriesMadeDir(root), { recursive: true });
        fs.writeFileSync(path.join(seriesMadeDir(root), 'v1.json'), '{ not json');
        expect(await run('create', createForm({ title: 'Night ferries', key: KEY }))).toMatchObject({ status: 'done', seriesId: 'ser_night-ferries' });
    });

    it('checks the web address under the same hold of the authored lock as the write', async () => {
        const { root } = await world();
        let pending: Promise<SeriesActionState> | null = null;
        await withLock(AUTHORED_LOCK, { root, leaseMs: 60_000 }, async (lock) => {
            pending = run('create', createForm({ title: 'Night ferries' }), { waitMs: 20_000 });
            await new Promise((resolve) => setTimeout(resolve, 300));
            // `photos edit` makes a series with the slug the title gives while New series waits for the lock.
            await writeAuthoredRecord(elsewhere('ser_ferries-elsewhere', 'night-ferries'), { expectedVersion: 0, root, lock });
        });
        expect(await pending).toMatchObject({ status: 'done', seriesId: 'ser_night-ferries-2' });
        expect((await series(root, 'ser_night-ferries-2')).slug).toBe('night-ferries-2');
    });

    it('cleans the title the way photos edit does', async () => {
        const { root } = await world();
        await run('create', createForm({ title: '  Night ferries  ' }));
        const made = await series(root, 'ser_night-ferries');
        // The same text through `photos edit --file` on a twin series.
        const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'series-form-')), 'edit.json');
        cleanups.push(() => fs.rmSync(path.dirname(file), { recursive: true, force: true }));
        fs.writeFileSync(file, JSON.stringify({ kind: 'series', id: 'ser_night-ferries-cli', slug: 'night-ferries-cli', title: '  Night ferries  ', statement: '', shortStatement: '', photoIds: [], chapters: [], cover: null, visibility: 'draft' }));
        expect((await runEditRecord({ dataRoot: root }, { kind: 'series', id: 'ser_night-ferries-cli' }, { file })).exitCode).toBe(0);
        expect(made.title).toBe((await series(root, 'ser_night-ferries-cli')).title);
        expect(made.title).toBe('Night ferries');
    });
});

describe("A series' page", { timeout: 30_000 }, () => {
    it('saves each field as the next version, through the writer, stamped as the web curator', async () => {
        const { root } = await world();
        let record = await series(root, HARBOR);
        const steps: ['title' | 'statement' | 'shortStatement' | 'visibility', string, string][] = [
            ['title', 'Harbor at first light', 'Harbor at first light'],
            ['statement', 'The harbor before the ferries.\n\nA second paragraph.', 'The harbor before the ferries.\n\nA second paragraph.'],
            ['shortStatement', 'The harbor before the ferries.', 'The harbor before the ferries.'],
            ['visibility', 'hidden', 'hidden'],
            ['visibility', 'draft', 'draft'],
            ['visibility', 'published', 'published'],
        ];
        for (const [field, value, stored] of steps) {
            const state = await run('edit', editForm(record, { [field]: value }));
            expect(state, field).toMatchObject({ status: 'done', action: 'edit', seriesId: HARBOR, message: 'Saved to the draft. Nothing is public until you publish.' });
            const next = await series(root, HARBOR);
            expect(next.version).toBe(record.version + 1);
            expect(next[field]).toBe(stored);
            expect(next.review?.fields[field]).toMatchObject({ origin: 'curator', actor: WEB_ACTOR });
            record = next;
        }
    });

    it('says nothing changed when nothing did, and writes nothing', async () => {
        const { root } = await world();
        const before = authored(root);
        expect(await run('edit', editForm(await series(root, HARBOR)))).toMatchObject({ status: 'unchanged', message: 'Nothing changed, so there is nothing to save.' });
        // Text the cleaning would store as it is already counts as no change too.
        expect(await run('edit', editForm(await series(root, HARBOR), { title: '  Harbor ' }))).toMatchObject({ status: 'unchanged', message: 'Nothing changed, so there is nothing to save.' });
        expect(authored(root)).toEqual(before);
    });

    it('answers refresh to a form made against an older version, and writes nothing', async () => {
        const { root } = await world();
        const shown = await series(root, HARBOR);
        // Someone else saves it first, as `photos edit` would.
        await writeAuthoredRecord({ ...shown, title: 'Harbor, renamed elsewhere' }, { expectedVersion: shown.version, root });
        const before = authored(root);
        const state = await run('edit', editForm(shown, { title: 'Harbor at first light' }));
        expect(state).toMatchObject({ status: 'stale', seriesId: HARBOR, message: 'This series changed since the page loaded, so nothing was written. Refresh to see what it holds now, and edit it again.' });
        expect(authored(root)).toEqual(before);
        expect((await series(root, HARBOR)).title).toBe('Harbor, renamed elsewhere');
    });

    it("answers refresh from the writer's own check when the series moves after the early one, and writes nothing of the form's", async () => {
        const { root } = await world();
        const shown = await series(root, HARBOR);
        let moved = false;
        // The early check passes, then `photos edit` saves the series before the save takes the lock.
        const afterCheck = async () => {
            await writeAuthoredRecord({ ...shown, title: 'Harbor, renamed elsewhere' }, { expectedVersion: shown.version, root });
            moved = true;
        };
        expect(await run('edit', editForm(shown, { title: 'Harbor at first light' }), { afterCheck })).toMatchObject({ status: 'stale', message: expect.stringMatching(/^This series changed since the page loaded/) });
        // So the refusal is the writer's VERSION_CONFLICT under the lock: the early check saw the version the form carried.
        expect(moved).toBe(true);
        expect(await series(root, HARBOR)).toMatchObject({ version: shown.version + 1, title: 'Harbor, renamed elsewhere' });
    });

    it('leaves the chapters as photos sequence stored them, untrimmed or past the title rules, and still saves the rest', async () => {
        const { root } = await world();
        const harbor = await series(root, HARBOR);
        const chapters = [
            { id: 'ch_dawn', title: ' Dawn ', startPhotoId: harbor.photoIds[0] },
            { id: 'ch_dusk', title: 'Dusk\u200b', startPhotoId: harbor.photoIds[1] },
            { id: 'ch_long', title: 'x'.repeat(FIELD_LIMITS.title + 1), startPhotoId: harbor.photoIds[1] },
        ];
        await writeAuthoredRecord({ ...harbor, chapters }, { expectedVersion: harbor.version, root });
        const shown = await series(root, HARBOR);
        const before = authored(root);
        // Nothing the form shows changed, so nothing is saved, chapters and all.
        expect(await run('edit', editForm(shown))).toMatchObject({ status: 'unchanged', message: 'Nothing changed, so there is nothing to save.' });
        expect(authored(root)).toEqual(before);
        // A rename saves, and the chapters stay as they were, with their stamps.
        expect(await run('edit', editForm(shown, { title: 'Harbor at first light' }))).toMatchObject({ status: 'done' });
        const saved = await series(root, HARBOR);
        expect(saved.title).toBe('Harbor at first light');
        expect(saved.chapters).toEqual(chapters);
        expect(saved.review?.fields.chapters).toEqual(shown.review?.fields.chapters);
    });

    it("refuses a form part that isn't text without naming the field, and writes nothing", async () => {
        const { root } = await world();
        const shown = await series(root, HARBOR);
        const before = authored(root);
        const data = editForm(shown, { title: 'Harbor at first light' });
        data.set('shortStatement', new Blob(['a file']), 'short.txt');
        expect(await run('edit', data)).toMatchObject({ status: 'invalid', message: "The form sent something that isn't text. Refresh the page." });
        const made = createForm({});
        made.set('title', new Blob(['a file']), 'title.txt');
        expect(await run('create', made)).toMatchObject({ status: 'invalid', message: "The form sent something that isn't text. Refresh the page." });
        expect(authored(root)).toEqual(before);
    });

    it('answers refresh when the live revision moved since the page loaded, for a save and a New series, and writes nothing', async () => {
        const { root } = await world();
        const shown = await series(root, HARBOR);
        const before = authored(root);
        const moved = 'A publish or rollback happened since the page loaded, so nothing was written. Refresh the page and try again.';
        // The page showed a live revision, and there is none now.
        const base = `rev_${'a'.repeat(64)}`;
        expect(await run('edit', editForm(shown, { title: 'Harbor at first light' }, { base }))).toMatchObject({ status: 'stale', message: moved });
        expect(await run('create', createForm({ title: 'Night ferries', base }))).toMatchObject({ status: 'stale', message: moved });
        for (const bad of ['', 'rev_1', 'latest']) {
            expect(await run('edit', editForm(shown, { title: 'Harbor at first light' }, { base: bad })), bad).toMatchObject({ status: 'invalid', message: 'The form carries no live revision. Refresh the page.' });
            expect(await run('create', createForm({ title: 'Night ferries', base: bad })), bad).toMatchObject({ status: 'invalid', message: 'The form carries no live revision. Refresh the page.' });
        }
        expect(authored(root)).toEqual(before);
    });

    it("stamps a save against the live revision the page showed", async () => {
        const f = await createCurationFixture({ published: true, fresh: 0, seed: 1504 });
        cleanups.push(() => f.cleanup());
        cleanups.push(setDataDir(f.root));
        const live = f.catalog.revisionId;
        const shown = await series(f.root, 'ser_fixture-00');
        // A page loaded before the launch publish, with no live revision, is behind it.
        expect(await run('edit', editForm(shown, { title: 'Harbor at first light' }, { base: 'none' }))).toMatchObject({ status: 'stale' });
        expect(await run('edit', editForm(shown, { title: 'Harbor at first light' }, { base: live }))).toMatchObject({ status: 'done' });
        expect((await series(f.root, 'ser_fixture-00')).review?.fields.title).toMatchObject({ baseRevisionId: live, actor: WEB_ACTOR });
        expect(await run('create', createForm({ title: 'Night ferries', base: live }))).toMatchObject({ status: 'done', seriesId: 'ser_night-ferries' });
        expect((await series(f.root, 'ser_night-ferries')).review?.fields.title).toMatchObject({ baseRevisionId: live });
        expect(await loadSeriesScreen()).toMatchObject({ state: 'ready', activeRevisionId: live });
        expect(await loadSeriesDetail('ser_fixture-00')).toMatchObject({ state: 'ready', activeRevisionId: live });
    });

    it('refuses text over its limit, or a line break where the field takes none, by the field, and writes nothing', async () => {
        const { root } = await world();
        const record = await series(root, HARBOR);
        const before = authored(root);
        const over = (n: number) => 'x'.repeat(n + 1);
        expect(await run('edit', editForm(record, { title: over(FIELD_LIMITS.title) }))).toMatchObject({ status: 'invalid', field: 'title', message: `The title is ${FIELD_LIMITS.title + 1} characters long, over its limit of ${FIELD_LIMITS.title}. Nothing was written.` });
        expect(await run('edit', editForm(record, { statement: over(FIELD_LIMITS.statement) }))).toMatchObject({ status: 'invalid', field: 'statement', message: `The statement is ${FIELD_LIMITS.statement + 1} characters long, over its limit of ${FIELD_LIMITS.statement}. Nothing was written.` });
        expect(await run('edit', editForm(record, { shortStatement: over(FIELD_LIMITS.shortStatement) }))).toMatchObject({ status: 'invalid', field: 'shortStatement', message: `The short statement is ${FIELD_LIMITS.shortStatement + 1} characters long, over its limit of ${FIELD_LIMITS.shortStatement}. Nothing was written.` });
        expect(await run('edit', editForm(record, { shortStatement: 'One line.\nTwo lines.' }))).toMatchObject({ status: 'invalid', field: 'shortStatement', message: "The short statement has a line break, which it can't hold. Nothing was written." });
        expect(await run('edit', editForm(record, { statement: 'Zero\u200bwidth' }))).toMatchObject({ status: 'invalid', field: 'statement', message: "The statement has a character that can't be kept, right after “Zero”. Delete it, or type that part again. Nothing was written." });
        expect(await run('edit', editForm(record, { visibility: 'public' }))).toMatchObject({ status: 'invalid', field: 'visibility', message: 'Choose Published, Draft or Hidden. Nothing was written.' });
        expect(authored(root)).toEqual(before);
    });

    it('cleans its text the way photos edit does', async () => {
        const { root } = await world();
        const raw = { title: '  Harbor at first light ', statement: '  The harbor.\r\n\r\nBefore the ferries.  ', shortStatement: ' The harbor. ' };
        expect(await run('edit', editForm(await series(root, HARBOR), raw))).toMatchObject({ status: 'done' });
        const saved = await series(root, HARBOR);
        // The same edit of the draft series, through `photos edit --file`.
        const draft = await series(root, DRAFT);
        const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'series-form-')), 'edit.json');
        cleanups.push(() => fs.rmSync(path.dirname(file), { recursive: true, force: true }));
        // What photos edit opens: the record without the fields the writer manages.
        const open = Object.fromEntries(Object.entries(draft).filter(([key]) => !['schemaVersion', 'version', 'baseRevisionId', 'review'].includes(key)));
        fs.writeFileSync(file, JSON.stringify({ ...open, ...raw }));
        expect((await runEditRecord({ dataRoot: root }, { kind: 'series', id: DRAFT }, { file, expectVersion: draft.version })).exitCode).toBe(0);
        const cli = await series(root, DRAFT);
        for (const field of ['title', 'statement', 'shortStatement'] as const) expect(saved[field], field).toBe(cli[field]);
        expect(saved.statement).toBe('The harbor.\n\nBefore the ferries.');
    });

    it("never changes the photographs or the carry-over marker, whatever the form sends", async () => {
        const { root } = await world();
        const gallery = await series(root, GALLERY);
        expect(gallery.carryOver).toEqual(CARRY_OVER);
        const harbor = await series(root, HARBOR);
        // A form that adds fields the page never sends: the series' photographs, a marker, another kind or ID.
        const extra = { photoIds: JSON.stringify(harbor.photoIds), 'photoIds[]': harbor.photoIds[0], carryOver: 'true', cover: 'null', kind: 'photo', id: HARBOR, slug: 'elsewhere' };
        expect(await run('edit', editForm(gallery, { title: 'Gallery, as it was' }, extra))).toMatchObject({ status: 'done' });
        const renamed = await series(root, GALLERY);
        expect(renamed).toMatchObject({ title: 'Gallery, as it was', photoIds: gallery.photoIds, cover: gallery.cover, slug: gallery.slug, chapters: gallery.chapters, carryOver: CARRY_OVER });
        // A statement is what the marker stood in for, so the writer drops it then (carryOverMarker()), as it does for
        // `photos edit`. The form still leaves the photographs as they are.
        expect(await run('edit', editForm(renamed, { statement: 'The legacy Gallery, carried over.' }))).toMatchObject({ status: 'done' });
        const written = await series(root, GALLERY);
        expect(written.carryOver).toBeUndefined();
        expect(written.photoIds).toEqual(gallery.photoIds);
    });

    it('answers busy while the authored lock is held, and writes nothing', async () => {
        const { root } = await world();
        const record = await series(root, HARBOR);
        const before = authored(root);
        const busy = 'Another change is being written right now, so nothing was written. Try again in a moment.';
        await withLock(AUTHORED_LOCK, { root, leaseMs: 60_000 }, async () => {
            expect(await run('edit', editForm(record, { title: 'Harbor at first light' }), { waitMs: 200 })).toMatchObject({ status: 'busy', seriesId: HARBOR, message: busy });
            expect(await run('create', createForm({ title: 'Night ferries' }), { waitMs: 200 })).toMatchObject({ status: 'busy', message: busy });
            expect(authored(root)).toEqual(before);
        });
    });

    it('refuses a form that names no series, a bad ID, or one the working layer lacks, and writes nothing', async () => {
        const { root } = await world();
        const record = await series(root, HARBOR);
        const before = authored(root);
        expect(await run('edit', 'not a form')).toMatchObject({ status: 'invalid', message: 'The form was empty. Refresh the page.' });
        for (const seriesId of ['', 'harbor', 'ser_', 'ser_../site', 'SER_HARBOR', `ser_${'a'.repeat(64)}`]) {
            expect(await run('edit', editForm({ ...record, id: seriesId })), seriesId).toMatchObject({ status: 'invalid', message: 'The form names no series. Refresh the page.' });
        }
        for (const version of ['', '0', '-1', '1.5', 'one']) {
            expect(await run('edit', editForm(record, {}, { version })), version).toMatchObject({ status: 'invalid', message: 'The form carries no series version. Refresh the page.' });
        }
        expect(await run('edit', editForm({ ...record, id: 'ser_nowhere' }, { title: 'Nowhere' }))).toMatchObject({ status: 'stale', message: "This series was deleted, so nothing was written. Refresh to see it, with any words you typed here." });
        expect(authored(root)).toEqual(before);
    });

    it("answers failed, and says only that, when the record can't be read or the data root isn't ready", async () => {
        const { root } = await world();
        const record = await series(root, HARBOR);
        // A version file damaged by hand.
        fs.writeFileSync(path.join(authoredRecordDir(root, 'series', HARBOR), `v${record.version}.json`), '{ not json');
        const damaged = await run('edit', editForm(record, { title: 'Harbor at first light' }));
        expect(damaged).toMatchObject({ status: 'failed', message: "This series can't be read, so nothing was written. The server log names the problem." });
        cleanups.push(setDataDir(path.join(root, 'nowhere')));
        expect(await run('create', createForm({ title: 'Night ferries' }))).toMatchObject({ status: 'failed', message: expect.stringMatching(/^The data root is unavailable\. Nothing was written\.$/) });
    });
});

/** Delete's form, as DeleteSeries sends it: the series, and whether the page showed it on Work and Home. */
const deleteForm = (record: AuthoredSeries, places: { onWork?: 'yes' | 'no'; onHome?: 'yes' | 'no' } = {}) => form({ seriesId: record.id, version: String(record.version), base: 'none', onWork: 'no', onHome: 'no', ...places });

/** The series with its photographs taken out, as the sequence's Remove leaves it. */
async function emptied(root: string, id: string): Promise<AuthoredSeries> {
    const record = await series(root, id);
    return (await writeAuthoredRecord({ ...record, photoIds: [], chapters: [], cover: null, openingPhotoId: undefined } as never, { expectedVersion: record.version, root })) as unknown as AuthoredSeries;
}

const lists = async (root: string) => {
    const site = await readAuthoredRecord(root, 'site', 'site');
    return { work: site!.seriesOrder, home: site!.featuredSeriesIds };
};

describe('Delete', { timeout: 30_000 }, () => {
    it('takes a series with no photographs out of the draft, off Work and Home, and leaves its record and every photograph on the disk', async () => {
        const { root } = await world();
        const record = await emptied(root, HARBOR);
        const { work, home } = await lists(root);
        const photos = folderBytes(path.join(root, 'authored', 'photos'));
        const places = { onWork: work.includes(HARBOR) ? 'yes' : 'no', onHome: home.includes(HARBOR) ? 'yes' : 'no' } as const;
        expect(places.onWork).toBe('yes');
        expect(await run('delete', deleteForm(record, places))).toMatchObject({ status: 'done', action: 'delete', seriesId: HARBOR, message: 'Deleted Harbor from the draft. Nothing is public until you publish.' });
        const gone = await series(root, HARBOR);
        expect(gone).toMatchObject({ visibility: 'hidden', title: 'Harbor', version: record.version + 1 });
        expect(isDeletedSeries(gone)).toBe(true);
        expect(await lists(root)).toEqual({ work: work.filter((id) => id !== HARBOR), home: home.filter((id) => id !== HARBOR) });
        expect(folderBytes(path.join(root, 'authored', 'photos'))).toEqual(photos);
        // No screen shows it, and its own page says what happened.
        const screen = await loadSeriesScreen();
        if (screen.state !== 'ready') throw new Error(screen.state);
        expect(screen.rows.map((row) => row.id)).not.toContain(HARBOR);
        expect([...screen.work!.all, ...screen.work!.offWork, ...screen.work!.order].map((entry) => entry.id)).not.toContain(HARBOR);
        expect(await loadSeriesDetail(HARBOR)).toMatchObject({ state: 'deleted', title: 'Harbor', live: false, canPutBack: true });
    });

    it('refuses while the series holds a photograph, and says so, on what is stored now and not on what the page showed', async () => {
        const { root } = await world();
        const held = await series(root, HARBOR);
        expect(await run('delete', deleteForm(held, { onWork: 'yes' }))).toMatchObject({ status: 'stale', message: "This series holds 2 photographs now, so it wasn't deleted. Nothing was written. Refresh to see them." });
        // Another tab adds one between the press and the lock.
        const empty = await emptied(root, DRAFT);
        const [photo] = held.photoIds;
        let before: unknown;
        const state = await run('delete', deleteForm(empty), {
            afterCheck: async () => {
                await writeAuthoredRecord({ ...empty, photoIds: [photo] } as never, { expectedVersion: empty.version, root });
                before = authored(root);
            },
        });
        expect(state).toMatchObject({ status: 'stale', message: "This series holds 1 photograph now, so it wasn't deleted. Nothing was written. Refresh to see it." });
        expect(authored(root)).toEqual(before);
        expect((await series(root, DRAFT)).photoIds).toEqual([photo]);
    });

    it('refuses, writing nothing, when the series, its places or the live revision changed since the page loaded', async () => {
        const { root } = await world();
        const empty = await emptied(root, HARBOR);
        const before = authored(root);
        expect(await run('delete', deleteForm({ ...empty, version: empty.version - 1 }, { onWork: 'yes' }))).toMatchObject({ status: 'stale', message: STALE_ANSWER });
        expect(await run('delete', deleteForm(empty, { onWork: 'no' }))).toMatchObject({ status: 'stale', message: expect.stringMatching(/^This series' place on Work or Home changed since the page loaded/) });
        const moved = deleteForm(empty, { onWork: 'yes' });
        moved.set('base', `rev_${'a'.repeat(64)}`);
        expect(await run('delete', moved)).toMatchObject({ status: 'stale', message: expect.stringMatching(/^A publish or rollback happened/) });
        const bare = deleteForm(empty);
        bare.delete('onHome');
        expect(await run('delete', bare)).toMatchObject({ status: 'invalid' });
        await withLock(AUTHORED_LOCK, { root, leaseMs: 60_000 }, async () => {
            expect(await run('delete', deleteForm(empty, { onWork: 'yes' }), { waitMs: 200 })).toMatchObject({ status: 'busy' });
        });
        expect(authored(root)).toEqual(before);
    });

    it('answers a second press as done, writes nothing more, and refuses a save from another tab', async () => {
        const { root } = await world();
        const empty = await emptied(root, DRAFT);
        const places = { onWork: (await lists(root)).work.includes(DRAFT) ? 'yes' : 'no' } as const;
        expect(await run('delete', deleteForm(empty, places))).toMatchObject({ status: 'done' });
        const before = authored(root);
        expect(await run('delete', deleteForm(empty, places))).toMatchObject({ status: 'done', message: 'Deleted Salt roads from the draft. Nothing is public until you publish.' });
        expect(await run('edit', editForm(empty, { statement: 'Typed in another tab.' }))).toMatchObject({ status: 'stale', message: 'This series was deleted, so nothing was written. Refresh to see it, with any words you typed here.' });
        expect(authored(root)).toEqual(before);
    });

    it('frees the web address of a series that was never public, and deletes one that was hidden already', async () => {
        const { root } = await world();
        await run('create', createForm({ title: 'Night ferries' }));
        const made = await series(root, 'ser_night-ferries');
        const hidden = (await writeAuthoredRecord({ ...made, visibility: 'hidden' } as never, { expectedVersion: made.version, root, review: { baseRevisionId: null, origin: 'curator', actor: WEB_ACTOR, reviewedAt: new Date().toISOString() } })) as unknown as AuthoredSeries;
        expect(isDeletedSeries(hidden)).toBe(false);
        expect(await run('delete', deleteForm(hidden))).toMatchObject({ status: 'done' });
        expect(await series(root, 'ser_night-ferries')).toMatchObject({ slug: 'night-ferries-deleted', slugAliases: [] });
        // The same title again: its address is free, its ID is its own, and no twin is named.
        expect(await run('create', createForm({ title: 'Night ferries', slug: 'night-ferries' }))).toMatchObject({ status: 'done', seriesId: 'ser_night-ferries-2', message: 'Made Night ferries, a draft. Nothing is public until you publish.' });
        expect((await series(root, 'ser_night-ferries-2')).slug).toBe('night-ferries');
        // The address it was given instead is only taken: nothing public ever had it.
        expect(await run('create', createForm({ title: 'Ferries', slug: 'night-ferries-deleted' }))).toMatchObject({ status: 'invalid', field: 'slug', message: 'That web address is taken. Choose another. Nothing was written.' });
    });

    it('comes back when its visibility is chosen again, as `photos edit` can', async () => {
        const { root } = await world();
        const empty = await emptied(root, DRAFT);
        await run('delete', deleteForm(empty, { onWork: (await lists(root)).work.includes(DRAFT) ? 'yes' : 'no' }));
        const gone = await series(root, DRAFT);
        await writeAuthoredRecord({ ...gone, visibility: 'draft' } as never, { expectedVersion: gone.version, root, review: { baseRevisionId: null, origin: 'curator', actor: 'curator:cli', reviewedAt: new Date().toISOString() } });
        expect(await loadSeriesDetail(DRAFT)).toMatchObject({ state: 'ready' });
    });

    it('is never deleted again without the question once a photograph is put in it and taken out, by any writer', async () => {
        const { root } = await world();
        const [photo] = (await series(root, HARBOR)).photoIds;
        const empty = await emptied(root, DRAFT);
        await run('delete', deleteForm(empty, { onWork: (await lists(root)).work.includes(DRAFT) ? 'yes' : 'no' }));
        // As `photos sequence insert` does: nothing about its visibility is said.
        const gone = await series(root, DRAFT);
        const filled = await writeAuthoredRecord({ ...gone, photoIds: [photo] } as never, { expectedVersion: gone.version, root });
        expect((filled as unknown as AuthoredSeries).review?.fields.visibility).toMatchObject({ actor: 'curator:web' });
        const again = await emptied(root, DRAFT);
        expect(again).toMatchObject({ visibility: 'hidden', photoIds: [] });
        expect(isDeletedSeries(again)).toBe(false);
        expect(await loadSeriesDetail(DRAFT)).toMatchObject({ state: 'ready' });
    });

    it('stays deleted when a write changes only its words', async () => {
        const { root } = await world();
        const empty = await emptied(root, DRAFT);
        await run('delete', deleteForm(empty, { onWork: (await lists(root)).work.includes(DRAFT) ? 'yes' : 'no' }));
        const gone = await series(root, DRAFT);
        await writeAuthoredRecord({ ...gone, title: 'Salt' } as never, { expectedVersion: gone.version, root });
        expect(isDeletedSeries(await series(root, DRAFT))).toBe(true);
    });

    const undeleteForm = (record: AuthoredSeries) => form({ seriesId: record.id, version: String(record.version), base: 'none' });

    it('is put back exactly as it was: its visibility, web addresses, reviews, and place on Work', async () => {
        const { root } = await world();
        const empty = await emptied(root, DRAFT);
        const before = await lists(root);
        expect(before.work.indexOf(DRAFT)).toBeGreaterThan(-1);
        await run('delete', deleteForm(empty, { onWork: 'yes' }));
        const gone = await series(root, DRAFT);
        expect(gone.slug).toMatch(/-deleted$/);
        expect(await run('undelete', undeleteForm(gone))).toMatchObject({ status: 'done', action: 'undelete', message: 'Salt roads is back in the draft, on Work.' });
        const back = await series(root, DRAFT);
        const { version, ...was } = empty;
        expect(back).toEqual({ ...was, version: version + 2 });
        expect(await lists(root)).toEqual(before);
        expect(await loadSeriesDetail(DRAFT)).toMatchObject({ state: 'ready' });
        // Pressed again, it writes nothing.
        const stored = authored(root);
        expect(await run('undelete', undeleteForm(gone))).toMatchObject({ status: 'done' });
        expect(authored(root)).toEqual(stored);
    });

    it('is put back at the address the delete gave it when another series took its own since, and says so', async () => {
        const { root } = await world();
        const empty = await emptied(root, DRAFT);
        await run('delete', deleteForm(empty, { onWork: 'yes' }));
        expect(await run('create', createForm({ title: 'New roads', slug: empty.slug }))).toMatchObject({ status: 'done' });
        const gone = await series(root, DRAFT);
        expect(await run('undelete', undeleteForm(gone))).toMatchObject({ status: 'done', message: `Salt roads is back in the draft, on Work. Its web address is /work/${gone.slug} now, since another series has its old one.` });
        expect(await series(root, DRAFT)).toMatchObject({ slug: gone.slug, slugAliases: ['old-roads'] });
    });
});

describe('The screens\' reads', { timeout: 30_000 }, () => {
    it('list every series: its title, visibility, photographs, and whether it was carried over, in Work order first', async () => {
        const { root } = await world();
        await run('create', createForm({ title: 'Night ferries' }));
        const screen = await loadSeriesScreen();
        if (screen.state !== 'ready') throw new Error(screen.state);
        expect(screen.rows.map(({ id, title, visibility, photoCount, carriedOver }) => ({ id, title, visibility, photoCount, carriedOver }))).toEqual([
            { id: HARBOR, title: 'Harbor', visibility: 'published', photoCount: 2, carriedOver: false },
            { id: DRAFT, title: 'Salt roads', visibility: 'draft', photoCount: 2, carriedOver: false },
            { id: GALLERY, title: 'Gallery', visibility: 'published', photoCount: 2, carriedOver: true },
            { id: 'ser_night-ferries', title: 'Night ferries', visibility: 'draft', photoCount: 0, carriedOver: false },
        ]);
        expect(screen.rows[0]).toMatchObject({ slug: 'fixture-00', href: `/curation/series/${HARBOR}`, inWorkOrder: true });
        expect(screen.rows[3].inWorkOrder).toBe(false);
        expect(screen.unreadable).toBe(0);
        expect(screen.activeRevisionId).toBeNull();
        // A series that can't be read is counted, not shown.
        fs.writeFileSync(path.join(authoredRecordDir(root, 'series', DRAFT), 'v1.json'), '{ not json');
        fs.rmSync(path.join(authoredRecordDir(root, 'series', DRAFT), 'v2.json'), { force: true });
        const again = await loadSeriesScreen();
        if (again.state !== 'ready') throw new Error(again.state);
        expect(again.unreadable).toBe(1);
        expect(again.rows.map((row) => row.id)).not.toContain(DRAFT);
    });

    it("read one series for its page, with the version its form carries", async () => {
        const { root } = await world();
        const record = await series(root, GALLERY);
        expect(await loadSeriesDetail(GALLERY)).toEqual({
            state: 'ready',
            activeRevisionId: null,
            detail: { id: GALLERY, version: record.version, title: 'Gallery', slug: 'gallery', statement: '', shortStatement: '', visibility: 'published', photoCount: 2, carriedOver: true, inWorkOrder: true, hasCover: true },
            // 2b's order, from the same read: lib/curation/__tests__/seriesOrder.test.ts reads it in full.
            order: expect.objectContaining({ version: record.version, photos: record.photoIds.map((id) => expect.objectContaining({ id })) }),
        });
        // A photograph with no description: Gallery's own is named by its place, one in any other series stops a publish.
        const [first, second] = record.photoIds;
        for (const id of [first, second]) {
            const photo = (await readAuthoredRecord(root, 'photo', id))!;
            await writeAuthoredRecord({ ...photo, alt: null, ...(id === first ? { carryOver: CARRY_OVER } : {}) }, { expectedVersion: photo.version, root, ...(id === first ? { carryOver: true } : {}) });
        }
        const counted = await loadSeriesDetail(GALLERY);
        expect(counted.state === 'ready' && counted.detail.undescribed).toEqual({ count: 1, first: second });
        expect(await loadSeriesDetail('ser_nowhere')).toEqual({ state: 'not-found' });
        expect(await loadSeriesDetail('../site')).toEqual({ state: 'not-found' });
    });
});

it('never puts a host path, an internal ID, a field key, a CLI flag or a command in an answer', { timeout: 30_000 }, async () => {
    const { root } = await world();
    const harbor = await series(root, HARBOR);
    // Chapters past the title rules, which only a CLI write leaves, so a check that reached them would name their key.
    await writeAuthoredRecord({ ...harbor, chapters: [{ id: 'ch_dusk', title: 'Dusk\u200b', startPhotoId: harbor.photoIds[0] }] }, { expectedVersion: harbor.version, root });
    const shown = await series(root, HARBOR);
    const answers: SeriesActionState[] = [];
    const take = async (kind: 'create' | 'edit', data: unknown, options: Parameters<typeof runSeriesAction>[2] = {}) => answers.push(await run(kind, data, options));
    const blob = (data: FormData, name: string) => {
        data.set(name, new Blob(['a file']), `${name}.txt`);
        return data;
    };
    await take('edit', editForm(shown));
    await take('edit', editForm(shown, { title: 'Harbor at first light' }));
    await take('edit', blob(editForm(shown), 'shortStatement'));
    await take('edit', blob(editForm(shown), 'visibility'));
    await take('create', blob(createForm({}), 'slug'));
    await take('edit', editForm(shown, { shortStatement: 'One.\nTwo.', statement: 'x'.repeat(FIELD_LIMITS.statement + 1), title: 'Zero\u200bwidth' }));
    await take('edit', editForm(shown, { visibility: 'public' }));
    await take('edit', editForm({ ...shown, id: 'ser_nowhere' }));
    await take('edit', editForm(shown, {}, { base: `rev_${'a'.repeat(64)}` }));
    await take('edit', editForm(shown, { title: 'Again' }));
    await take('create', createForm({ title: 'Night ferries', slug: 'fixture-00' }));
    await take('create', createForm({ title: 'Night ferries', slug: 'work' }));
    await take('create', createForm({ title: '港の朝' }));
    await take('create', 'not a form');
    await withLock(AUTHORED_LOCK, { root, leaseMs: 60_000 }, async () => {
        await take('edit', editForm(await series(root, HARBOR), { title: 'Busy' }), { waitMs: 200 });
        await take('create', createForm({ title: 'Busy' }), { waitMs: 200 });
    });
    fs.writeFileSync(path.join(authoredRecordDir(root, 'series', DRAFT), 'v1.json'), '{ not json');
    await take('create', createForm({ title: 'Night ferries' }));
    await take('edit', editForm(await series(root, GALLERY), {}, { seriesId: DRAFT, title: 'Salt roads, again' }));
    cleanups.push(setDataDir(path.join(root, 'nowhere')));
    await take('create', createForm({ title: 'Night ferries' }));
    expect(new Set(answers.map((state) => state.status))).toEqual(new Set(['invalid', 'done', 'unchanged', 'stale', 'busy', 'refused', 'failed']));
    const tmp = [root, os.tmpdir(), fs.realpathSync(os.tmpdir())];
    for (const state of answers) {
        if (state.status === 'idle') continue;
        for (const dir of tmp) expect(state.message).not.toContain(dir);
        expect(state.message).not.toMatch(/\/(?:private|var|tmp|Users|home)\//);
        expect(state.message).not.toMatch(/\b(evt|ph|rev|ser|act|p|ch)_[0-9a-z]|sha256-|(^|\s)--[a-z]|\bphotos (edit|validate|carry-over|sequence)\b|VERSION_CONFLICT|AUTHORED_LOCKED|INVALID_RECORD|shortStatement|visibility|chapters|\bslug\b/);
    }
});
