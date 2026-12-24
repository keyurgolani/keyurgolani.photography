// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest';
import { loadInbox } from '../inbox';
import { runInboxAction } from '../inbox-form';
import { reopenHint, restoreAnswer, statusLabel, systemResponse, type InboxView } from '../inbox-view';
import { removeMissingTemplate } from './missingWorld';
import { makeImages } from './replacementWorld';
import { archivedBack, sendFrom } from './waitingWorld';

afterAll(() => removeMissingTemplate());

describe('an item whose Restore waits for the watcher (m-381)', () => {
    it('says so until the watcher applies it, and never that it is in the draft', { timeout: 90_000 }, async () => {
        const { w, item } = await archivedBack(await makeImages());
        try {
            const shown = async () => ((await loadInbox(item.id)) as Extract<InboxView, { state: 'ready' }>).selected!;
            expect((await shown()).restoreWaiting).toBeNull();
            const answer = await runInboxAction('restore', sendFrom(item, w.revisionId));
            const detail = await shown();
            expect(statusLabel(detail)).toEqual({ text: 'Restore waiting', tone: 'change' });
            expect(systemResponse(detail, (id) => id)).toBe(restoreAnswer('landscape.jpg'));
            expect(answer).toMatchObject({ message: restoreAnswer('landscape.jpg') });
            expect(reopenHint(detail)).toMatch(/doesn't undo the restore/);
            await w.pass();
            const after = await shown();
            expect(after.restoreWaiting).toBeNull();
            expect(systemResponse(after, (id) => id)).toMatch(/brought the archived photograph back/);
        } finally {
            await w.cleanup();
        }
    });
});
