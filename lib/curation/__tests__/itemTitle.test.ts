// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readAuthoredRecord } from '../../catalog/working-layer';
import { writeAuthoredRecord } from '../../catalog/working-layer-writer';
import { DRAFT } from './curationFixtures';
import { NO_ID, oneNew } from './itemWorld';

/** What the form sends with nothing typed. */
const FORM = { series: DRAFT, decorative: 'off', title: '', titleWas: '' };

async function world() {
    const w = await oneNew();
    const record = () => readAuthoredRecord(w.f.root, 'photo', w.photoId);
    /** The title as another screen saves it. */
    const elsewhere = async (title: string) => {
        const now = (await record())!;
        await writeAuthoredRecord({ ...now, title }, { expectedVersion: now.version, root: w.f.root });
    };
    return { ...w, record, elsewhere };
}

describe('a title given with the approval (m-256)', () => {
    it('goes into the draft with the approval, cleaned and reviewed as the description is', async () => {
        const w = await world();
        expect(await w.send('approve', { ...FORM, title: '  Low tide ', description: 'Boats on sand.' })).toMatchObject({ status: 'done' });
        const record = await w.record();
        expect(record).toMatchObject({ title: 'Low tide', alt: { text: 'Boats on sand.' } });
        expect(Object.keys(record!.review?.fields ?? {})).toEqual(expect.arrayContaining(['title', 'alt']));
    });

    it('is optional: with none the record holds none', async () => {
        const w = await world();
        await w.send('approve', FORM);
        expect(await w.record()).not.toHaveProperty('title');
    });

    it('saved as an edit stays on the item, and nothing in the draft has it until the approval', async () => {
        const w = await world();
        expect(await w.send('edit', { ...FORM, title: 'Low tide' })).toMatchObject({ status: 'done' });
        expect(await w.record()).toBeNull();
        expect(await w.event()).toMatchObject({ schemaVersion: 3, edits: { title: 'Low tide' } });
        expect((await w.detail()).edits).toMatchObject({ title: 'Low tide' });
        // A later edit of something else keeps it.
        await w.send('edit', { ...FORM, title: 'Low tide', titleWas: 'Low tide', description: 'Boats.' });
        expect((await w.event()).edits).toMatchObject({ title: 'Low tide', description: { text: 'Boats.' } });
        await w.send('approve', { ...FORM, title: 'Low tide', titleWas: 'Low tide', description: 'Boats.', descriptionWas: 'described' });
        expect(await w.record()).toMatchObject({ title: 'Low tide' });
        expect((await w.event()).edits).not.toHaveProperty('title');
        expect((await w.event()).schemaVersion).toBeLessThan(3);
    });

    it('opens on what the draft holds after Reopen, and an emptied one takes it off', async () => {
        const w = await world();
        await w.send('approve', { ...FORM, title: 'Low tide' });
        await w.send('reopen');
        expect((await w.detail()).placed).toMatchObject({ title: 'Low tide' });
        expect(await w.send('approve', { ...FORM, titleWas: 'Low tide' })).toMatchObject({ status: 'done' });
        expect(await w.record()).not.toHaveProperty('title');
    });

    it('left as the page showed it keeps one changed elsewhere since, and typed over it writes nothing', async () => {
        const w = await world();
        await w.send('approve', { ...FORM, title: 'Low tide' });
        await w.send('reopen');
        await w.elsewhere('Ebb');
        const before = [await w.record(), await w.event()];
        const answer = await w.send('approve', { ...FORM, title: 'Mine', titleWas: 'Low tide' });
        expect(answer).toMatchObject({ status: 'stale', message: expect.stringContaining('title changed since the page loaded') });
        expect(answer.status !== 'idle' && answer.message).not.toMatch(NO_ID);
        expect([await w.record(), await w.event()]).toEqual(before);
        expect(await w.send('approve', { ...FORM, title: 'Low tide', titleWas: 'Low tide' })).toMatchObject({ status: 'done' });
        expect(await w.record()).toMatchObject({ title: 'Ebb' });
    });

    it.each([
        ['is too long', 'a'.repeat(203), 'The title is 203 characters'],
        ['has a character no one can see', 'Low\u200btide', "The title has a character that can't be kept, right after “Low”"],
    ])('is refused by its field when it %s, and nothing is written', async (_, title, said) => {
        const w = await world();
        const before = await w.event();
        for (const kind of ['edit', 'approve'] as const) {
            expect(await w.send(kind, { ...FORM, title })).toMatchObject({ status: 'invalid', field: 'title', message: expect.stringContaining(said) });
        }
        expect([await w.event(), await w.record()]).toEqual([before, null]);
    });

    it('left alone is nothing to save', async () => {
        const w = await world();
        expect(await w.send('edit', FORM)).toMatchObject({ status: 'invalid', message: 'Nothing changed, so there is nothing to save.' });
    });
});
