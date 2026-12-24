// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { setDataDir } from '../../../test/helpers/tempDataRoot';
import { readAuthoredRecord } from '../../catalog/working-layer';
import { readRegistry, writeRegistry } from '../../identity/registry';
import { inboxAlerts } from '../alerts';
import { runCurationCli } from '../commands';
import { eventIdOf, eventKey } from '../events';
import { loadInbox, loadInboxSummary } from '../inbox';
import { runInboxAction } from '../inbox-form';
import { DAMAGED_FILE, type InboxView } from '../inbox-view';
import { readEvent } from '../repository';
import { createCurationSink } from '../sink';
import { createCurationFixture } from './curationFixtures';
import { sendFrom } from './waitingWorld';

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** One file the watcher can't decode, as its pass records it: the new photograph's fact and the failure's. */
async function damaged({ failure = true } = {}) {
    const f = await createCurationFixture();
    cleanups.push(() => f.cleanup());
    cleanups.push(setDataDir(f.root));
    const [photoId] = f.fresh;
    const read = async (readable: boolean) => {
        const registry = await readRegistry(f.root);
        Object.assign(registry.photos[photoId].revisions[f.revisionOf(photoId)], readable
            ? { pixelDigest: `sha256-${'a'.repeat(64)}`, width: 3000, height: 2000 }
            : { pixelDigest: null, width: null, height: null, profiles: { [f.catalog.profileId]: { state: 'failed', attempts: 0, error: 'undecodable' } } });
        await writeRegistry(f.root, registry, registry.version);
    };
    await read(false);
    const facts = [f.fact('new', photoId), ...(failure ? [f.fact('processing-failed', photoId, { reason: 'undecodable' })] : [])];
    await createCurationSink({ root: f.root, logger: { log() {}, warn() {}, error() {} } })(facts);
    const ids = { fresh: eventIdOf(eventKey('new', facts[0])), failure: failure ? eventIdOf(eventKey('processing-failure', facts[1])) : '' };
    const load = async (id: string | null = null) => (await loadInbox(id)) as Extract<InboxView, { state: 'ready' }>;
    const act = async (kind: Parameters<typeof runInboxAction>[0], id: string, fields: Record<string, string> = {}) => {
        const form = sendFrom((await readEvent(f.root, id))!, null);
        for (const [name, value] of Object.entries(fields)) form.set(name, value);
        return runInboxAction(kind, form);
    };
    return { f, photoId, ids, load, act, read };
}

describe('a file that cannot be decoded (fc-14)', () => {
    it('is one item, its failure, in the list and every count, and a link to the other opens it', async () => {
        const { f, ids, load } = await damaged();
        const view = await load();
        expect(view.items.map((item) => item.id)).toEqual([ids.failure]);
        expect(view.needsJudgment).toBe(1);
        expect(view.selected?.id).toBe(ids.failure);
        expect((await load(ids.fresh)).selected?.id).toBe(ids.failure);
        expect(await loadInboxSummary(null, { since: 0 })).toMatchObject({ needsJudgment: 1, arrived: 1, total: 1 });
        expect((await inboxAlerts(f.root)).counts).toMatchObject({ needsReview: 1, failed: 1 });
        const list = async (...flags: string[]) => JSON.parse((await runCurationCli(['list', '--json', ...flags], { dataRoot: f.root }, {})).output) as { needsJudgment: number; events: { id: string }[] };
        expect(await list()).toMatchObject({ needsJudgment: 1, events: [{ id: ids.failure }] });
        const all = await list('--all');
        expect(all.needsJudgment).toBe(1);
        expect(all.events.map((event) => event.id).sort()).toEqual([ids.failure, ids.fresh].sort());
    });

    it('can never be approved, by an old page or in bulk, and nothing is written', async () => {
        const { f, photoId, ids, act } = await damaged();
        const before = await readEvent(f.root, ids.fresh);
        expect(await act('approve', ids.fresh, { series: 'unassigned' })).toMatchObject({ status: 'refused', message: `${DAMAGED_FILE} Nothing was saved.` });
        expect(await readEvent(f.root, ids.fresh)).toEqual(before);
        expect(await readAuthoredRecord(f.root, 'photo', photoId)).toBeNull();
    });

    it('stays settled once its failure is dismissed, and comes back with it', async () => {
        const { ids, load, act } = await damaged();
        expect(await act('dismiss', ids.failure, { reason: 'A test file.' })).toMatchObject({ status: 'done' });
        const view = await load();
        expect(view).toMatchObject({ needsJudgment: 0, selected: null });
        expect(view.items.map((item) => [item.id, item.group])).toEqual([[ids.failure, 'settled']]);
        expect(await act('reopen', ids.failure)).toMatchObject({ status: 'done' });
        expect((await load()).needsJudgment).toBe(1);
    });

    it('is a new photograph again once its bytes can be read', async () => {
        const { ids, load, read } = await damaged();
        await read(true);
        const view = await load(ids.fresh);
        expect(view.items.map((item) => item.id).sort()).toEqual([ids.failure, ids.fresh].sort());
        expect(view.selected).toMatchObject({ id: ids.fresh, can: { approve: true } });
    });

    it('shows on its own, with placing off and why, while no failure stands for it', async () => {
        const { ids, load } = await damaged({ failure: false });
        expect((await load(ids.fresh)).selected).toMatchObject({ id: ids.fresh, can: { approve: false }, primaryUnavailable: DAMAGED_FILE });
    });
});
