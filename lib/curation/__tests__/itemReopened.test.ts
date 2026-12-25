// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { inboxAlerts } from '../alerts';
import { runCurationCli } from '../commands';
import { loadInbox } from '../inbox';
import { bulkChoices } from '../inbox-list';
import { placedReopened, placedText, type InboxView } from '../inbox-view';
import { DRAFT } from './curationFixtures';
import { oneNew } from './itemWorld';

const view = async (id: string) => (await loadInbox(id)) as Extract<InboxView, { state: 'ready' }>;
const list = async (root: string) => JSON.parse((await runCurationCli(['list', '--json'], { dataRoot: root }, {})).output) as { needsJudgment: number; placed: number };

describe('a photograph whose approval is reopened (fc-1)', () => {
    it('needs a decision again, everywhere the inbox is counted, and Decide later settles it', async () => {
        const w = await oneNew();
        await w.send('approve', { series: DRAFT, decorative: 'on' });
        await w.send('reopen');
        const reopened = await view(w.id);
        const item = reopened.selected!;
        expect(item).toMatchObject({ status: 'open', group: 'judgment', placedBy: expect.stringContaining(DRAFT) });
        expect([reopened.needsJudgment, reopened.placed]).toEqual([1, 0]);
        expect(await list(w.f.root)).toMatchObject({ needsJudgment: 1, placed: 0 });
        expect((await inboxAlerts(w.f.root)).counts.needsReview).toBe(1);
        expect(placedText(item.references, reopened.series, placedReopened(item))).toMatch(/choose Decide later to keep it as it is\. Until you do/);
        // A series holds it, so the list never offers to approve it unassigned, or into another one.
        expect(bulkChoices(item)).toEqual({ defer: true, unassigned: false, leaveOut: false, listAgain: false });

        await w.send('defer');
        const later = await view(w.id);
        expect(later.selected).toMatchObject({ status: 'deferred', group: 'placed' });
        expect([later.needsJudgment, later.placed]).toEqual([0, 1]);
        expect((await w.series(DRAFT)).photoIds).toContain(w.photoId);
    });
});
