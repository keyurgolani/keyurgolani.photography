import { afterEach } from 'vitest';
import { setDataDir } from '../../../test/helpers/tempDataRoot';
import { readAuthoredRecord } from '../../catalog/working-layer';
import { writeAuthoredRecord } from '../../catalog/working-layer-writer';
import { eventIdOf, eventKey } from '../events';
import { loadInbox } from '../inbox';
import { runInboxAction } from '../inbox-form';
import type { InboxView } from '../inbox-view';
import { readEvent } from '../repository';
import { createCurationSink } from '../sink';
import { createCurationFixture } from './curationFixtures';

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const quiet = { log: () => undefined, warn: () => undefined, error: () => undefined };

/** One new photograph's item in a served data root, and the steps the page takes on it. */
export async function oneNew() {
    const f = await createCurationFixture();
    cleanups.push(() => f.cleanup());
    cleanups.push(setDataDir(f.root));
    const fact = f.fact('new', f.fresh[0]);
    await createCurationSink({ root: f.root, logger: quiet })([fact]);
    const id = eventIdOf(eventKey('new', fact));
    const event = async () => (await readEvent(f.root, id))!;
    const send = async (kind: Parameters<typeof runInboxAction>[0], fields: Record<string, string> = {}) => {
        const data = new FormData();
        for (const [name, value] of Object.entries({ eventId: id, version: String((await event()).version), base: 'none', ...fields })) data.set(name, value);
        return runInboxAction(kind, data);
    };
    const series = async (seriesId: string) => (await readAuthoredRecord(f.root, 'series', seriesId))!;
    const detail = async () => ((await loadInbox(id)) as Extract<InboxView, { state: 'ready' }>).selected!;
    const setSeries = async (seriesId: string, change: object) => {
        const now = await series(seriesId);
        await writeAuthoredRecord({ ...now, ...change }, { expectedVersion: now.version, root: f.root });
    };
    return { f, id, photoId: f.fresh[0], event, send, series, detail, setSeries };
}
/** An internal ID, which no answer on the page may show. */
export const NO_ID = /evt_|ph_|rev_|ser_|sha256-/;
