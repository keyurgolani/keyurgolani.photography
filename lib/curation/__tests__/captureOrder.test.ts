// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { setDataDir } from '../../../test/helpers/tempDataRoot';
import { readAuthoredRecord } from '../../catalog/working-layer';
import { readRegistry, writeRegistry } from '../../identity/registry';
import { runCurationCli } from '../commands';
import { eventIdOf, eventKey } from '../events';
import { loadInbox } from '../inbox';
import { runInboxBulk } from '../inbox-bulk';
import { nextItemId, type InboxView } from '../inbox-view';
import { createCurationSink } from '../sink';
import { createCurationFixture, DRAFT } from './curationFixtures';

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
const quiet = { log: () => undefined, warn: () => undefined, error: () => undefined };

/** Files the watcher found in one pass, so all with one time, by name and capture time. */
async function pass(files: { path: string; taken: string | null }[]) {
    const f = await createCurationFixture({ fresh: files.length });
    cleanups.push(() => f.cleanup(), setDataDir(f.root));
    const registry = await readRegistry(f.root);
    files.forEach((file, index) => {
        const photo = registry.photos[f.fresh[index]];
        Object.assign(photo.source, { path: file.path, key: file.path.toLowerCase() });
        const revision = photo.revisions[photo.source.observedRevision];
        if (file.taken === null) {
            delete revision.curatorOnly.dateTimeOriginal;
            revision.derived.capturedDate = null;
        } else {
            revision.curatorOnly.dateTimeOriginal = { value: file.taken, source: 'fixture' };
            revision.derived.capturedDate = { value: file.taken.slice(0, 10), source: 'fixture' };
        }
    });
    await writeRegistry(f.root, registry, registry.version);
    const facts = files.map((file, index) => f.fact('new', f.fresh[index], { path: file.path }));
    await createCurationSink({ root: f.root, logger: quiet })(facts);
    return { f, idOf: (path: string) => eventIdOf(eventKey('new', facts[files.findIndex((file) => file.path === path)])), photoOf: (path: string) => f.fresh[files.findIndex((file) => file.path === path)] };
}
const view = async (id: string | null = null) => (await loadInbox(id)) as Extract<InboxView, { state: 'ready' }>;

const FILES = [
    { path: 'kutch/b_8138.jpg', taken: '2026-12-01T17:16:00' },
    { path: 'kutch/scan_10.jpg', taken: null },
    { path: 'kutch/a_8141.jpg', taken: '2026-12-01T17:17:00+05:30' },
    { path: 'kutch/scan_9.jpg', taken: null },
    { path: 'kutch/z_8120.jpg', taken: '2026-12-01T17:10:00' },
    // One second, two frames: the file's name decides.
    { path: 'kutch/N_0002.jpg', taken: '2026-12-02T06:00:00' },
    { path: 'kutch/N_0001.jpg', taken: '2026-12-02T06:00:00' },
];
const IN_ORDER = ['z_8120', 'b_8138', 'a_8141', 'N_0001', 'N_0002', 'scan_9', 'scan_10'].map((name) => `kutch/${name}.jpg`);

describe('photographs that arrive together (fc-3)', () => {
    it('are listed by capture time, then by name, here and in curation list, and the next item follows', async () => {
        const w = await pass(FILES);
        const shown = await view();
        expect(shown.items.map((item) => item.sourcePath)).toEqual(IN_ORDER);
        expect(shown.selected?.sourcePath).toBe(IN_ORDER[0]);
        const order = shown.items.map((item) => item.id);
        expect(nextItemId(order, w.idOf(IN_ORDER[0]), order)).toBe(w.idOf(IN_ORDER[1]));
        const listed = JSON.parse((await runCurationCli(['list', '--json'], { dataRoot: w.f.root }, {})).output) as { events: { sourcePath: string }[] };
        expect(listed.events.map((event) => event.sourcePath)).toEqual(IN_ORDER);
        // Only the order uses the time: the page still says the day alone.
        expect(JSON.stringify(shown)).not.toContain('17:10');
    });

    it('stand by folder, the one with the earliest photograph first, though its files came in between (curator-4)', async () => {
        const w = await pass([
            { path: 'walks/1.jpg', taken: '2026-12-03T10:00:00' },
            { path: 'kutch/2.jpg', taken: '2026-12-04T10:00:00' },
            { path: 'top.jpg', taken: '2026-12-02T10:00:00' },
            { path: 'walks/3.jpg', taken: '2026-12-05T10:00:00' },
            { path: 'kutch/4.jpg', taken: '2026-12-01T10:00:00' },
        ]);
        const inOrder = ['kutch/4.jpg', 'kutch/2.jpg', 'top.jpg', 'walks/1.jpg', 'walks/3.jpg'];
        expect((await view()).items.map((item) => item.sourcePath)).toEqual(inOrder);
        // Approved together, they still go into the series as they were taken.
        const before = (await readAuthoredRecord(w.f.root, 'series', DRAFT))!.photoIds;
        const form = new FormData();
        form.set('base', 'none');
        form.set('series', DRAFT);
        for (const path of inOrder) form.append('items', `${w.idOf(path)}:1`);
        expect(await runInboxBulk('series', form)).toMatchObject({ status: 'done' });
        expect((await readAuthoredRecord(w.f.root, 'series', DRAFT))!.photoIds).toEqual([...before, ...['kutch/4', 'top', 'walks/1', 'kutch/2', 'walks/3'].map((name) => w.photoOf(`${name}.jpg`))]);
    });

    it('go into a series in that order, whatever order the form sent, after what the series already holds', async () => {
        const w = await pass(FILES);
        const before = (await readAuthoredRecord(w.f.root, 'series', DRAFT))!.photoIds;
        const form = new FormData();
        form.set('base', 'none');
        form.set('series', DRAFT);
        for (const file of FILES) form.append('items', `${w.idOf(file.path)}:1`);
        expect(await runInboxBulk('series', form)).toMatchObject({ status: 'done' });
        expect((await readAuthoredRecord(w.f.root, 'series', DRAFT))!.photoIds).toEqual([...before, ...IN_ORDER.map(w.photoOf)]);
    });
});
