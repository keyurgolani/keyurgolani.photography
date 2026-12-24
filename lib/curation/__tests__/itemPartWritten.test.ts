// @vitest-environment node
import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readAuthoredRecord } from '../../catalog/working-layer';
import { runInboxAction } from '../inbox-form';
import { formSeries, formStart } from '../inbox-view';
import * as repository from '../repository';
import { DRAFT, PUBLISHED } from './curationFixtures';
import { NO_ID, oneNew } from './itemWorld';
import { createMissingWorld, removeMissingTemplate } from './missingWorld';
import { makeImages, P_PATH, type Images } from './replacementWorld';
import { archivedBack, sendFrom } from './waitingWorld';

// The item's own write is an action's last, so this fails it once and lands a fault after the draft changed.
vi.mock('../repository', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../repository')>();
    return { ...actual, writeEvent: vi.fn(actual.writeEvent) };
});
const failOnce = () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(repository.writeEvent).mockRejectedValueOnce(new Error('EACCES'));
};

describe('an approval whose last write fails (m-431)', () => {
    it('says the photograph is in the series, and pressing again finishes it', async () => {
        const w = await oneNew();
        const { title } = await w.series(DRAFT);
        failOnce();
        const fields = { series: DRAFT, decorative: 'off', description: 'Boats on sand.' };
        const answer = await w.send('approve', fields);
        expect(answer).toMatchObject({ status: 'failed', message: `The approval stopped part way: this photograph is in ${title} now, but the item still waits. Press Approve into draft again to finish it.` });
        expect((await w.series(DRAFT)).photoIds).toContain(w.photoId);
        expect(await w.send('approve', fields)).toMatchObject({ status: 'done' });
        expect((await w.series(DRAFT)).photoIds.filter((id) => id === w.photoId)).toHaveLength(1);
        expect((await readAuthoredRecord(w.f.root, 'photo', w.photoId))?.alt).toMatchObject({ text: 'Boats on sand.' });
    });

    it('opens on the series that holds it after a reload, and names it when unassigned is refused', async () => {
        const w = await oneNew();
        const { title } = await w.series(DRAFT);
        failOnce();
        await w.send('approve', { series: DRAFT, decorative: 'off' });
        const detail = await w.detail();
        expect(formStart(detail, [DRAFT, PUBLISHED])).toEqual({ series: DRAFT, from: 'placed' });
        const answer = await w.send('approve', { series: 'unassigned', decorative: 'off' });
        expect(answer).toMatchObject({ status: 'refused', message: `This photograph is already in ${title}, and approving doesn't take it out. Choose ${title} to approve it, or another series to move it. Nothing was written.` });
        expect(answer.status !== 'idle' && answer.message).not.toMatch(NO_ID);
        expect(await w.send('approve', { series: formSeries(detail, [DRAFT, PUBLISHED])!, decorative: 'off' })).toMatchObject({ status: 'done' });
    });

    it('still says it only could not finish when nothing was written', async () => {
        const w = await oneNew();
        failOnce();
        expect(await w.send('edit', { decorative: 'off', description: 'Boats.' })).toMatchObject({ status: 'failed', message: expect.stringMatching(/^The inbox couldn't finish that/) });
        expect(await readAuthoredRecord(w.f.root, 'photo', w.photoId)).toBeNull();
    });
});

describe('a bind or a restore whose last write fails (m-431)', { timeout: 60_000 }, () => {
    let images: Images;
    beforeAll(async () => {
        images = await makeImages();
    }, 60_000);
    afterAll(() => removeMissingTemplate());

    it('says the restore is recorded', async () => {
        const { w, item } = await archivedBack(images);
        try {
            failOnce();
            expect(await runInboxAction('restore', sendFrom(item, w.revisionId))).toMatchObject({ status: 'failed', message: expect.stringMatching(/^The restore is recorded, and waiting for the watcher/) });
        } finally {
            await w.cleanup();
        }
    });

    it('says the bind is recorded', async () => {
        const w = await createMissingWorld(images);
        try {
            fs.rmSync(w.lib.file(P_PATH));
            await w.pass();
            fs.mkdirSync(w.lib.file('edits'));
            fs.writeFileSync(w.lib.file('edits/landscape.jpg'), images.replacement);
            await w.pass();
            failOnce();
            expect(await runInboxAction('bind', sendFrom(await w.event(w.missingId), w.revisionId, { bindTo: 'typed', path: 'edits/landscape.jpg' }))).toMatchObject({ status: 'failed', message: expect.stringMatching(/^The bind is recorded, and waiting for the watcher/) });
        } finally {
            await w.cleanup();
        }
    });
});
