// @vitest-environment node
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { folderBytes } from '../../../test/helpers/folderBytes';
import { setDataDir } from '../../../test/helpers/tempDataRoot';
import { createTestCatalog } from '../../catalog/testing';
import type { AuthoredPhoto } from '../../catalog/types';
import { readAuthoredRecord } from '../../catalog/working-layer';
import { AUTHORED_LOCK, writeAuthoredRecord } from '../../catalog/working-layer-writer';
import { withLock } from '../../storage/lock';
import { WEB_ACTOR } from '../inbox-form';
import { photoWords, runWordsAction } from '../photo-words';
import { loadSeriesDetail } from '../series-form';
import { NO_ID, oneNew } from './itemWorld';

// Round four (m-282): a placed photograph's title, description and caption, changed from its row on the series' page,
// and put back exactly as they were, on a real data root.

const SERIES = 'ser_fixture-00';
const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
    vi.restoreAllMocks();
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** One series of two photographs, the first with `words` in its record. */
async function world(words: Partial<AuthoredPhoto> = {}) {
    const catalog = await createTestCatalog({ seed: 1507, photos: 2, series: [{ id: SERIES, photos: 2, title: 'Harbor', visibility: 'published' }] });
    cleanups.push(() => catalog.cleanup());
    cleanups.push(setDataDir(catalog.root));
    const { root } = catalog;
    const id = catalog.photos[0].id;
    const photo = async () => (await readAuthoredRecord(root, 'photo', id))!;
    const first = await photo();
    await writeAuthoredRecord({ ...first, title: 'Ferry', alt: { kind: 'described', text: 'A ferry at dawn', reviewed: true }, caption: 'One\n\nTwo', credit: 'Someone', ...words }, { expectedVersion: first.version, root });
    const send = async (fields: Record<string, string> = {}, options = {}) => {
        const now = await photo();
        const form = new FormData();
        const shown = photoWords(now)!;
        const as = { op: 'save', photoId: id, version: String(now.version), base: 'none', title: shown.title, description: shown.description, decorative: shown.decorative ? 'on' : 'off', caption: shown.caption, location: shown.location };
        for (const [name, value] of Object.entries({ ...as, ...fields })) form.set(name, value);
        const answer = await runWordsAction(form, options);
        expect('message' in answer && answer.message).not.toMatch(NO_ID);
        return answer;
    };
    return { root, id, photo, send, bytes: () => folderBytes(path.join(root, 'authored')) };
}

describe('Saving a placed photograph’s words', { timeout: 30_000 }, () => {
    it('writes the title, description and caption alone, each reviewed by the web curator, and the page opens on them', async () => {
        const { photo, send, id } = await world();
        const before = await photo();
        expect(await send({ title: '  Night ferry ', description: 'A ferry at night', caption: 'One\r\nmore' })).toMatchObject({ status: 'done', action: 'save', photoId: id, message: 'Saved the words of Night ferry to the draft. Nothing is public until you publish.' });
        const after = await photo();
        expect(after).toMatchObject({ version: before.version + 1, title: 'Night ferry', alt: { kind: 'described', text: 'A ferry at night', reviewed: true }, caption: 'One\nmore', credit: 'Someone' });
        for (const field of ['title', 'alt', 'caption']) expect(after.review?.fields[field]).toMatchObject({ actor: WEB_ACTOR, origin: 'curator' });
        expect(after.review?.fields.credit).toEqual(before.review?.fields.credit);
        const page = await loadSeriesDetail(SERIES);
        expect(page.state === 'ready' && page.order.photos[0]).toMatchObject({ name: 'Night ferry', words: { version: after.version, title: 'Night ferry', description: 'A ferry at night', decorative: false, suggested: false, caption: 'One\nmore' } });
    });

    it('writes the location as the owner types it, by the rules photos edit has, and puts it back', async () => {
        const { photo, send, bytes } = await world();
        expect(await send({ location: '  Bhuj, Kutch ' })).toMatchObject({ status: 'done' });
        const placed = await photo();
        expect(placed).toMatchObject({ location: 'Bhuj, Kutch', title: 'Ferry', caption: 'One\n\nTwo', credit: 'Someone' });
        expect(placed.review?.fields.location).toMatchObject({ actor: WEB_ACTOR, origin: 'curator' });
        const was = bytes();
        expect(await send({ location: 'x'.repeat(201) })).toMatchObject({ status: 'invalid', field: 'location', message: 'The location is 201 characters long, over its limit of 200. Nothing was written.' });
        expect(await send({ location: 'Bhuj\nKutch' })).toMatchObject({ status: 'invalid', field: 'location' });
        for (const point of ['23.2420, 69.6669', '23.2420 N 69.6669 E', '23° 14′ N', 'https://maps.example/@23.24,69.66,12z', '7JRQ6MR8+Q5']) expect(await send({ location: point })).toMatchObject({ status: 'invalid', field: 'location', message: expect.stringContaining("can't hold coordinates") });
        expect(bytes()).toEqual(was);
        expect(await send({ op: 'back' })).toMatchObject({ status: 'done', action: 'back' });
        expect(await photo()).not.toHaveProperty('location');
        // Names with numbers in them are names.
        for (const name of ['Route 66, Arizona', 'Pier 39', 'Km 12.5, coast road']) expect(await send({ location: name })).toMatchObject({ status: 'done' });
        expect(await send({ location: '' })).toMatchObject({ status: 'done' });
        expect(await photo()).not.toHaveProperty('location');
    });

    it('never fills the location in, from the file or anything else', async () => {
        const { photo } = await world();
        expect(photoWords(await photo())!.location).toBe('');
        expect(await loadSeriesDetail(SERIES)).toMatchObject({ order: { photos: [{ words: { location: '' } }, { words: { location: '' } }] } });
    });

    it('leaves a suggested description a suggestion while only the title changes, and reviews it once it’s changed', async () => {
        const { photo, send } = await world({ alt: { kind: 'described', text: 'Suggested', reviewed: false } });
        const before = await photo();
        expect(photoWords(before)).toMatchObject({ suggested: true });
        await send({ title: 'Night ferry' });
        expect((await photo()).alt).toEqual({ kind: 'described', text: 'Suggested', reviewed: false });
        expect((await photo()).review?.fields.alt).toEqual(before.review?.fields.alt);
        await send({ description: 'Mine' });
        expect((await photo()).alt).toEqual({ kind: 'described', text: 'Mine', reviewed: true });
    });

    it('stores decorative without a description, and says that publishing waits with neither', async () => {
        const { photo, send } = await world();
        expect(await send({ decorative: 'on', description: 'Not sent on' })).toMatchObject({ status: 'done' });
        expect((await photo()).alt).toEqual({ kind: 'decorative' });
        expect(await send({ decorative: 'off', title: '', caption: '' })).toMatchObject({ status: 'done', message: expect.stringMatching(/^Saved the words of [^ ]+\.jpg to the draft\. Publishing waits until it has a description or is marked decorative\. Nothing is public until you publish\.$/) });
        const after = await photo();
        expect(after.alt).toBeNull();
        expect(after).not.toHaveProperty('title');
        expect(after).not.toHaveProperty('caption');
    });

    it('writes nothing for the same words, for words its rules refuse, by the field, or for a form that lacks one', async () => {
        const { send, bytes } = await world();
        const was = bytes();
        expect(await send({ title: ' Ferry ' })).toMatchObject({ status: 'unchanged' });
        expect(await send({ title: 'x'.repeat(201) })).toMatchObject({ status: 'invalid', field: 'title', message: 'The title is 201 characters long, over its limit of 200. Nothing was written.' });
        expect(await send({ description: 'One\nTwo' })).toMatchObject({ status: 'invalid', field: 'description', message: "The description has a line break, which it can't hold. Nothing was written." });
        expect(await send({ caption: 'x'.repeat(2001) })).toMatchObject({ status: 'invalid', field: 'caption' });
        for (const [name, value] of Object.entries({ photoId: 'ph_1', version: '0', base: 'latest' })) expect(await send({ [name]: value })).toMatchObject({ status: 'invalid' });
        expect(await runWordsAction('not a form')).toMatchObject({ status: 'invalid' });
        expect(bytes()).toEqual(was);
    });

    it('answers refresh to an older version, a photograph that went or a live revision that moved, and busy while another write is out', async () => {
        const { root, send, bytes, photo } = await world();
        const shown = (await photo()).version;
        await send({ title: 'Newer' });
        const was = bytes();
        expect(await send({ version: String(shown), title: 'Older' })).toMatchObject({ status: 'stale' });
        expect(await send({ photoId: 'ph_00000000-0000-4000-8000-000000000000', title: 'Older' })).toMatchObject({ status: 'stale' });
        expect(await send({ base: `rev_${'a'.repeat(64)}`, title: 'Older' })).toMatchObject({ status: 'stale', message: expect.stringContaining('publish or rollback') });
        await withLock(AUTHORED_LOCK, { root, leaseMs: 60_000 }, async () => {
            expect(await send({ title: 'Older' }, { waitMs: 100 })).toMatchObject({ status: 'busy' });
        });
        expect(bytes()).toEqual(was);
    });

    it('still names the inbox item the words came from, so reopening it makes them wait again', async () => {
        const { f, id, photoId, send } = await oneNew();
        expect(await send('approve', { series: SERIES, description: 'Harbor cranes', decorative: 'off' })).toMatchObject({ status: 'done' });
        const placed = (await readAuthoredRecord(f.root, 'photo', photoId))!;
        const form = new FormData();
        for (const [name, value] of Object.entries({ op: 'save', photoId, version: String(placed.version), base: 'none', title: '', description: 'Cranes', decorative: 'off', caption: '', location: '' })) form.set(name, value);
        expect(await runWordsAction(form)).toMatchObject({ status: 'done' });
        expect((await readAuthoredRecord(f.root, 'photo', photoId))!.review?.fields.alt).toMatchObject({ actor: WEB_ACTOR, event: { id } });
    });
});

describe('Putting the words back', { timeout: 30_000 }, () => {
    it('puts each back with the review it had, in a new version', async () => {
        const { photo, send } = await world({ alt: { kind: 'described', text: 'Suggested', reviewed: false }, title: undefined });
        const before = await photo();
        await send({ title: 'Night ferry', description: 'Mine', caption: '' });
        expect(await send({ op: 'back' })).toMatchObject({ status: 'done', action: 'back', message: 'Put the words of fixture-0001.jpg back as they were. Nothing is public until you publish.' });
        const { version, ...after } = await photo();
        const { version: was, ...rest } = before;
        expect(after).toEqual(rest);
        expect(version).toBe(was + 2);
    });

    it('gives a carried-over photograph its marker back, which its description took off', async () => {
        const { root, photo, send } = await world();
        const now = await photo();
        const marker = { reason: 'Owner, 2026-01-01: carry the legacy Gallery over as it is.', at: '2026-01-01T00:00:00.000Z' };
        await writeAuthoredRecord({ ...now, alt: null, carryOver: marker }, { expectedVersion: now.version, root, carryOver: true });
        // It may go without a description, so nothing is said to wait.
        expect(await send({ title: 'Named' })).toMatchObject({ message: 'Saved the words of Named to the draft. Nothing is public until you publish.' });
        expect((await photo()).carryOver).toEqual(marker);
        await send({ description: 'Mine' });
        expect(await photo()).not.toHaveProperty('carryOver');
        expect(await send({ op: 'back' })).toMatchObject({ status: 'done' });
        expect(await photo()).toMatchObject({ title: 'Named', alt: null, carryOver: marker });
    });

    it('refuses once anything else has changed the photograph, writing nothing', async () => {
        const { root, photo, send, bytes } = await world();
        const shown = (await photo()).version;
        await send({ title: 'Night ferry' });
        const saved = await photo();
        await writeAuthoredRecord({ ...saved, credit: 'Another' }, { expectedVersion: saved.version, root });
        const was = bytes();
        expect(await send({ op: 'back', version: String(shown + 1) })).toMatchObject({ status: 'stale' });
        // The newest version is a change of credit, not of words.
        expect(await send({ op: 'back' })).toMatchObject({ status: 'refused', message: 'The words from before aren’t kept any more, so they can’t be put back. Nothing was written.' });
        expect(bytes()).toEqual(was);
    });
});
