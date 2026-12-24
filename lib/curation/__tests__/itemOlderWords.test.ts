// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readAuthoredRecord } from '../../catalog/working-layer';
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
        const as = { op: 'save', photoId: w.photoId, version: String(shown.version), base: 'none', title: shown.title, description: shown.description, decorative: shown.decorative ? 'on' : 'off', caption: shown.caption };
        for (const [name, value] of Object.entries({ ...as, ...fields })) form.set(name, value);
        expect(await runWordsAction(form)).toMatchObject({ status: 'done' });
    };
    const held = async () => [await record(), await w.event()];
    await w.send('approve', { series: DRAFT, title: 'Low tide', titleWas: '', decorative: 'off', description: 'Old words.', descriptionWasText: '' });
    await w.send('reopen');
    return { ...w, record, page, row, held };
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
