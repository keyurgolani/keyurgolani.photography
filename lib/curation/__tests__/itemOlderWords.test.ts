// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readAuthoredRecord } from '../../catalog/working-layer';
import { runInboxBulk } from '../inbox-bulk';
import { defaultDescription, defaultTitle } from '../inbox-view';
import { photoWords, runWordsAction } from '../photo-words';
import { DRAFT } from './curationFixtures';
import { NO_ID, oneNew } from './itemWorld';

/** A photograph approved with 'Low tide' and 'Old words.', its item open again. */
async function reopened() {
    const w = await oneNew();
    const record = async () => (await readAuthoredRecord(w.f.root, 'photo', w.photoId))!;
    /** The form as a page loaded now would send it, untouched. */
    const page = async () => {
        const detail = await w.detail();
        const [title, saved] = [defaultTitle(detail), defaultDescription(detail)];
        const words = saved?.kind === 'described' ? saved.text : '';
        return {
            version: String(detail.version), series: DRAFT, title, titleWas: title, decorative: saved?.kind === 'decorative' ? 'on' : 'off', description: words, descriptionWasText: words,
            ...(saved ? { descriptionWas: saved.kind } : {}),
        };
    };
    /** The words as the series page's row saves them. */
    const row = async (fields: Record<string, string>) => {
        const shown = photoWords(await record())!;
        const form = new FormData();
        const as = { op: 'save', photoId: w.photoId, version: String(shown.version), base: 'none', title: shown.title, description: shown.description, decorative: shown.decorative ? 'on' : 'off', caption: shown.caption, location: shown.location };
        for (const [name, value] of Object.entries({ ...as, ...fields })) form.set(name, value);
        expect(await runWordsAction(form)).toMatchObject({ status: 'done' });
    };
    const bulk = async () => {
        const form = new FormData();
        form.set('base', 'none');
        form.set('series', DRAFT);
        form.set('items', `${w.id}:${(await w.event()).version}`);
        return runInboxBulk('series', form);
    };
    const held = async () => [await record(), await w.event()];
    await w.send('approve', { series: DRAFT, title: 'Low tide', titleWas: '', decorative: 'off', description: 'Old words.', descriptionWasText: '' });
    await w.send('reopen');
    return { ...w, record, page, row, bulk, held };
}

describe('a description changed elsewhere while its item is open (rc-1)', { timeout: 30_000 }, () => {
    it('stays when the page left its own alone', async () => {
        const w = await reopened();
        const open = await w.page();
        await w.row({ description: 'New words.' });
        expect(await w.send('approve', open)).toMatchObject({ status: 'done' });
        expect(await w.record()).toMatchObject({ alt: { text: 'New words.' } });
    });

    it.each([
        ['words typed over it', { description: 'Typed words.' }],
        ['the decorative box ticked', { decorative: 'on' }],
        ['the field emptied', { description: '' }],
    ])('is never written over by %s, approved or saved', async (_, change) => {
        const w = await reopened();
        const open = await w.page();
        await w.row({ description: 'New words.' });
        const before = await w.held();
        for (const kind of ['approve', 'edit'] as const) {
            const answer = await w.send(kind, { ...open, ...change });
            expect(answer).toMatchObject({ status: 'stale', message: expect.stringContaining('description changed since the page loaded') });
            expect(answer.status !== 'idle' && answer.message).not.toMatch(NO_ID);
        }
        expect(await w.held()).toEqual(before);
        // The way on: the page as it loads now, with the same change.
        expect(await w.send('approve', { ...(await w.page()), ...change })).toMatchObject({ status: 'done' });
        expect(await w.record()).not.toMatchObject({ alt: { text: 'New words.' } });
    });

    it('keeps the decorative box ticked elsewhere, and one unticked there', async () => {
        const w = await reopened();
        let open = await w.page();
        await w.row({ decorative: 'on' });
        await w.send('approve', open);
        expect(await w.record()).toMatchObject({ alt: { kind: 'decorative' } });
        await w.send('reopen');
        open = await w.page();
        await w.row({ decorative: 'off', description: 'New words.' });
        await w.send('approve', open);
        expect(await w.record()).toMatchObject({ alt: { text: 'New words.' } });
    });

    it('is nothing to save when left alone', async () => {
        const w = await reopened();
        expect(await w.send('edit', await w.page())).toMatchObject({ status: 'invalid', message: 'Nothing changed, so there is nothing to save.' });
    });
});

describe('words saved on an item before the photograph’s own changed (rc-2)', { timeout: 30_000 }, () => {
    const SAVED = { title: 'Ebb tide', description: 'Saved on the item.' };
    const NEWER = { title: 'Newest title', description: 'Newest words.' };

    it.each(['title', 'description'] as const)('never replace a newer %s, on the item or in bulk', async (name) => {
        const w = await reopened();
        await w.send('edit', { ...(await w.page()), [name]: SAVED[name] });
        const open = await w.page();
        expect(open[name]).toBe(SAVED[name]);
        await w.row({ [name]: NEWER[name] });
        const before = await w.held();
        expect(await w.send('approve', open)).toMatchObject({ status: 'stale', message: expect.stringContaining(`${name} changed since`) });
        const answer = await w.bulk();
        expect(answer).toMatchObject({ status: 'refused', results: [{ status: 'stale', message: expect.stringMatching(/Open (it|this item)/) }] });
        expect(JSON.stringify(answer.status !== 'idle' && answer.results.map((result) => result.message))).not.toMatch(NO_ID);
        expect(await w.held()).toEqual(before);
        // Opened again, the form holds the newer words and offers the saved ones.
        expect((await w.page())[name]).toBe(NEWER[name]);
        expect((await w.detail()).outdated).toEqual({ [name]: name === 'title' ? SAVED.title : { kind: 'described', text: SAVED.description } });
        expect(await w.send('approve', await w.page())).toMatchObject({ status: 'done' });
        expect(photoWords(await w.record())).toMatchObject({ [name]: NEWER[name] });
    });

    it('can be chosen over the newer ones, and saved again', async () => {
        const w = await reopened();
        await w.send('edit', { ...(await w.page()), ...SAVED });
        await w.row(NEWER);
        await w.send('edit', { ...(await w.page()), ...SAVED });
        expect((await w.detail()).outdated).toBeNull();
        expect(await w.bulk()).toMatchObject({ status: 'done' });
        expect(photoWords(await w.record())).toMatchObject(SAVED);
        expect((await w.event()).edits).not.toHaveProperty('over');
    });

    it('stay out of date when something else is saved on the item', async () => {
        const w = await reopened();
        await w.send('edit', { ...(await w.page()), title: SAVED.title });
        await w.row({ title: NEWER.title });
        await w.send('edit', { ...(await w.page()), description: SAVED.description });
        expect((await w.detail()).outdated).toEqual({ title: SAVED.title });
        expect(await w.bulk()).toMatchObject({ status: 'refused' });
        expect(await w.record()).toMatchObject({ title: NEWER.title });
    });

    it('go in as before when the photograph’s own didn’t change, or came to hold the same', async () => {
        const w = await reopened();
        await w.send('edit', { ...(await w.page()), ...SAVED });
        await w.row({ caption: 'Another field.', title: SAVED.title });
        expect(await w.bulk()).toMatchObject({ status: 'done' });
        expect(photoWords(await w.record())).toMatchObject(SAVED);
    });

    it('never bring back words taken off elsewhere, and a cleared or decorative one gives way too', async () => {
        const w = await reopened();
        await w.send('edit', { ...(await w.page()), title: '', decorative: 'on' });
        await w.row(NEWER);
        expect(await w.bulk()).toMatchObject({ status: 'refused' });
        expect((await w.detail()).outdated).toEqual({ title: null, description: { kind: 'decorative' } });
        await w.send('edit', { ...(await w.page()), title: SAVED.title });
        await w.row({ title: '' });
        expect(await w.bulk()).toMatchObject({ status: 'refused' });
        expect((await w.page()).title).toBe('');
    });

    it('saved by v2.1.0, which kept no note of what the photograph held, are asked about once', async () => {
        const w = await reopened();
        await w.send('edit', { ...(await w.page()), description: SAVED.description });
        const { writeEvent, withCurationLock } = await import('../repository');
        const now = await w.event();
        const { over: _over, ...edits } = now.edits!;
        void _over;
        await withCurationLock(w.f.root, {}, (hold) => writeEvent(w.f.root, { ...now, edits }, now.version, hold));
        expect((await w.event()).schemaVersion).toBeLessThan(3);
        expect(await w.bulk()).toMatchObject({ status: 'refused' });
        expect((await w.page()).description).toBe('Old words.');
    });

    it('make the item version 3’s only while it holds what they were saved over', async () => {
        const w = await reopened();
        await w.send('edit', { ...(await w.page()), description: SAVED.description });
        expect(await w.event()).toMatchObject({ schemaVersion: 3, edits: { over: { description: expect.stringMatching(/^[0-9a-f]{64}$/) } } });
        await w.send('approve', await w.page());
        expect((await w.event()).schemaVersion).toBeLessThan(3);
    });
});
