// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readAuthoredRecord } from '../../catalog/working-layer';
import { approveEvent } from '../actions';
import { formStart, movesFrom, moveText } from '../inbox-view';
import { DRAFT, PUBLISHED } from './curationFixtures';
import { NO_ID, oneNew } from './itemWorld';

describe('a photograph approved into another series (m-377)', () => {
    const placed = async (into: string) => {
        const w = await oneNew();
        expect(await w.send('approve', { series: into, decorative: 'off', description: 'Boats on sand.' })).toMatchObject({ status: 'done' });
        await w.send('reopen');
        return w;
    };

    it.each([[DRAFT, PUBLISHED], [PUBLISHED, DRAFT]])('moves from %s to %s, and the answer names both', async (from, to) => {
        const w = await placed(from);
        const titles = [(await w.series(from)).title, (await w.series(to)).title];
        const answer = await w.send('approve', { series: to, moveFrom: from, decorative: 'off', description: 'Boats on sand.', descriptionWas: 'described' });
        expect(answer).toMatchObject({ status: 'done', message: expect.stringContaining(`Moved from ${titles[0]} to ${titles[1]}.`) });
        expect((await w.series(from)).photoIds).not.toContain(w.photoId);
        expect((await w.series(to)).photoIds).toContain(w.photoId);
        expect((await readAuthoredRecord(w.f.root, 'photo', w.photoId))?.alt).toMatchObject({ text: 'Boats on sand.' });
    });

    it('moves between two published series, which an insert beside the old place would refuse', async () => {
        const w = await placed(PUBLISHED);
        await w.setSeries(DRAFT, { visibility: 'published' });
        expect(await w.send('approve', { series: DRAFT, moveFrom: PUBLISHED, decorative: 'off' })).toMatchObject({ status: 'done' });
        expect((await w.series(PUBLISHED)).photoIds).not.toContain(w.photoId);
        expect((await w.series(DRAFT)).photoIds).toContain(w.photoId);
    });

    it('says the series it left has no cover now, when it was the cover', async () => {
        const w = await placed(DRAFT);
        await w.setSeries(DRAFT, { cover: { photoId: w.photoId } });
        const answer = await w.send('approve', { series: PUBLISHED, moveFrom: DRAFT, decorative: 'off' });
        expect(answer).toMatchObject({ status: 'done', message: expect.stringContaining(`${(await w.series(DRAFT)).title} has no cover now.`) });
        expect(answer.status !== 'idle' && answer.message).not.toMatch(NO_ID);
    });

    it("writes nothing, and says what to do, when it's the only photograph in a chapter", async () => {
        const w = await placed(DRAFT);
        await w.setSeries(DRAFT, { photoIds: [w.photoId], chapters: [{ id: 'ch_00000000-0000-4000-8000-000000000001', title: 'One', startPhotoId: w.photoId }] });
        const before = [await w.series(DRAFT), await w.series(PUBLISHED), await w.event()];
        const answer = await w.send('approve', { series: PUBLISHED, moveFrom: DRAFT, decorative: 'off', description: 'New words.' });
        expect(answer).toMatchObject({ status: 'refused', message: expect.stringContaining(`the only one in a chapter of ${(await w.series(DRAFT)).title}`) });
        expect([await w.series(DRAFT), await w.series(PUBLISHED), await w.event()]).toEqual(before);
    });

    it('names the published series that holds it when nothing said it moves', async () => {
        const w = await placed(PUBLISHED);
        await w.setSeries(DRAFT, { visibility: 'published' });
        const answer = await w.send('approve', { series: DRAFT, decorative: 'off' });
        expect(answer).toMatchObject({ status: 'refused', message: expect.stringContaining(`already in ${(await w.series(PUBLISHED)).title}`) });
        expect((await w.series(PUBLISHED)).photoIds).toContain(w.photoId);
    });

    it('is never in neither series when the move stops half way, and approving again finishes it', async () => {
        const w = await placed(DRAFT);
        const now = await w.event();
        const input = { root: w.f.root, eventId: w.id, expectedVersion: now.version, expectedBase: null, actor: 'curator:web', choices: { seriesId: PUBLISHED }, moveFrom: DRAFT };
        await expect(approveEvent({ ...input, faults: { beforeLeaving: () => { throw new Error('disk full'); } } })).rejects.toThrow('disk full');
        expect((await w.series(PUBLISHED)).photoIds).toContain(w.photoId);
        expect((await w.series(DRAFT)).photoIds).toContain(w.photoId);
        expect((await approveEvent(input)).ok).toBe(true);
        expect((await w.series(PUBLISHED)).photoIds.filter((id) => id === w.photoId)).toHaveLength(1);
        expect((await w.series(DRAFT)).photoIds).not.toContain(w.photoId);
    });

    it('is told before the press, and only a place the form showed is left', () => {
        const label = (id: string) => ({ a: 'Kutch', b: 'Monsoon', c: 'Harbor' })[id] ?? id;
        const placedIn = (...seriesIds: string[]) => ({ placed: { alt: null, seriesIds } });
        const at = (series: string, from: 'placed' | 'edit' | 'suggestion') => ({ series, from });
        expect(movesFrom(placedIn('a'), at('a', 'placed'), 'b')).toBe('a');
        expect(movesFrom(placedIn('a'), at('a', 'placed'), 'a')).toBeNull();
        expect(movesFrom(placedIn('a'), at('a', 'placed'), null)).toBeNull();
        expect(movesFrom(placedIn('a'), at('b', 'edit'), 'b')).toBe('a');
        expect(movesFrom(placedIn('a', 'c'), at('b', 'edit'), 'b')).toBeNull();
        expect(movesFrom(placedIn('a'), at('b', 'suggestion'), 'b')).toBeNull();
        expect(moveText(placedIn('a'), 'a', 'b', label)).toBe('Approving moves it from Kutch to Monsoon.');
        expect(moveText(placedIn('a', 'c'), 'a', 'b', label)).toBe('Approving moves it from Kutch to Monsoon. It stays in Harbor.');
        expect(moveText(placedIn('a'), null, 'a', label)).toBeNull();
    });

    it('starts the reopened form where it is, so choosing another series sends the one it leaves', async () => {
        const w = await placed(DRAFT);
        const detail = await w.detail();
        expect(movesFrom(detail, formStart(detail, [DRAFT, PUBLISHED]), PUBLISHED)).toBe(DRAFT);
    });
});
