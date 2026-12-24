// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setDataDir } from '../../../test/helpers/tempDataRoot';
import { createDecision, writeDecision } from '../../identity/decisions';
import { identityPaths, readRegistry, writeRegistry } from '../../identity/registry';
import type { Registry } from '../../identity/types';
import { readAuthoredRecord } from '../../catalog/working-layer';
import { writeAuthoredRecord } from '../../catalog/working-layer-writer';
import { loadInbox } from '../inbox';
import { runInboxAction } from '../inbox-form';
import { MATCH_NOTE, matchAnswer, systemResponse, type InboxView } from '../inbox-view';
import { listEvents, readEvent } from '../repository';
import { createCurationSink } from '../sink';
import { settleSources } from '../sources';
import { createCurationFixture } from './curationFixtures';
import { NO_ID } from './itemWorld';

const quiet = { log: () => undefined, warn: () => undefined, error: () => undefined };
const HELD = 'trips/held.jpg';
const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
    vi.restoreAllMocks();
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Two photographs whose files are gone, and a file with the bytes of both, which the watcher holds in doubt. */
async function world() {
    const f = await createCurationFixture();
    cleanups.push(() => f.cleanup());
    cleanups.push(setDataDir(f.root));
    const [x, y] = f.fresh;
    const change = async (edit: (registry: Registry) => void) => {
        const registry = await readRegistry(f.root);
        edit(registry);
        await writeRegistry(f.root, registry, registry.version);
    };
    const bytes = f.revisionOf(x);
    await change((registry) => {
        for (const id of [x, y]) Object.assign(registry.photos[id], { sourceHealth: 'ambiguous' }, { source: { ...registry.photos[id].source, present: false } });
        registry.photos[y].revisions[bytes] = { ...registry.photos[x].revisions[bytes] };
        registry.holds = [{ path: HELD, assetRevision: bytes, candidates: [x, y], since: '2026-02-01T00:00:00.000Z' }];
    });
    await createCurationSink({ root: f.root, logger: quiet })([f.fact('ambiguous', null, { assetRevision: bytes, path: HELD, candidates: [x, y] })]);
    const id = (await listEvents(f.root)).events.find((item) => item.type === 'ambiguous')!.id;
    const event = async () => (await readEvent(f.root, id))!;
    const send = async (answer: string, version?: number) => {
        const data = new FormData();
        for (const [name, value] of Object.entries({ eventId: id, version: String(version ?? (await event()).version), base: 'none', answer })) data.set(name, value);
        return runInboxAction('resolve', data);
    };
    const detail = async () => ((await loadInbox(id)) as Extract<InboxView, { state: 'ready' }>).selected!;
    const dir = identityPaths(f.root).decisions;
    const pending = () => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name.endsWith('.json')).map((name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as Record<string, unknown>) : []);
    const name = async (photoId: string) => path.basename((await readRegistry(f.root)).photos[photoId].source.path);
    return { f, x, y, id, bytes, event, send, detail, dir, pending, change, name };
}
const said = (answer: Awaited<ReturnType<typeof runInboxAction>>) => (answer.status === 'idle' ? '' : answer.message);

describe('an ambiguous match, answered in the browser (m-257)', () => {
    it('shows the photographs the file may be, by name, file and series', async () => {
        const w = await world();
        const { match } = await w.detail();
        expect(match).toMatchObject({ open: true, note: null });
        expect(match!.candidates).toEqual([
            expect.objectContaining({ photoId: w.x, name: await w.name(w.x), series: [], unavailable: null }),
            expect.objectContaining({ photoId: w.y, name: await w.name(w.y), series: [], unavailable: null }),
        ]);
    });

    it('gives the file to the one pressed, once, and changes nothing else', async () => {
        const w = await world();
        const before = await readAuthoredRecord(w.f.root, 'photo', w.x);
        const answer = await w.send(w.x);
        expect(answer).toMatchObject({ status: 'done', message: matchAnswer(await w.name(w.x)) });
        expect(said(answer)).not.toMatch(NO_ID);
        expect(w.pending()).toEqual([expect.objectContaining({ type: 'bind', path: HELD, photoId: w.x, actor: 'curator:web' })]);
        expect((await w.event()).decisions.at(-1)).toMatchObject({ action: 'bind', to: w.x, by: 'curator:web' });
        expect(await readAuthoredRecord(w.f.root, 'photo', w.x)).toEqual(before);
        expect((await w.detail()).match).toMatchObject({ open: false, note: said(answer) });
        // Pressed again, from this page or one left open.
        expect(await w.send(w.y)).toMatchObject({ status: 'refused', message: expect.stringContaining('already waits') });
        expect(w.pending()).toHaveLength(1);
    });

    it('makes it a new photograph', async () => {
        const w = await world();
        expect(await w.send('new')).toMatchObject({ status: 'done', message: matchAnswer(null) });
        expect(w.pending()).toEqual([expect.objectContaining({ type: 'new', path: HELD })]);
        expect((await w.event()).decisions.at(-1)).toMatchObject({ action: 'resolve', resolveAs: 'new' });
        expect((await w.detail()).match).toMatchObject({ open: false, note: matchAnswer(null) });
    });

    it('names it by its title, once it has one', async () => {
        const w = await world();
        await writeAuthoredRecord({ kind: 'photo', id: w.x, assetRevision: w.bytes, alt: null, title: 'Pier lamps' }, { expectedVersion: 0, root: w.f.root });
        expect((await w.detail()).match!.candidates[0].name).toBe('Pier lamps');
        expect(await w.send(w.x)).toMatchObject({ status: 'done', message: matchAnswer('Pier lamps') });
    });

    it('says why one can’t be chosen, as the answer itself would refuse it', async () => {
        const w = await world();
        await w.change((registry) => {
            registry.photos[w.x].sourceHealth = 'archived';
            Object.assign(registry.photos[w.y], { sourceHealth: 'present' }, { source: { ...registry.photos[w.y].source, present: true } });
        });
        const { match } = await w.detail();
        expect(match!.candidates.map((one) => one.unavailable)).toEqual(["That photograph is archived, so this file can't be given to it.", "That photograph's own file is still in the library, so this file can't be it."]);
        for (const [index, id] of [w.x, w.y].entries()) {
            expect(await w.send(id)).toMatchObject({ status: 'refused', message: `${match!.candidates[index].unavailable} Nothing was saved.` });
        }
        expect(w.pending()).toEqual([]);
    });

    it('refuses a photograph the file was never held for, and anything else, and writes nothing', async () => {
        const w = await world();
        const other = await w.send(w.f.catalog.photos[0].id);
        expect(other).toMatchObject({ status: 'refused' });
        expect(said(other)).not.toMatch(NO_ID);
        for (const answer of ['', 'replacement-of', '../x']) expect(await w.send(answer)).toMatchObject({ status: 'invalid' });
        expect(await w.send(w.x, 99)).toMatchObject({ status: 'stale' });
        expect(w.pending()).toEqual([]);
    });

    it('knows an answer the item never came to record, so a second is never written', async () => {
        const w = await world();
        await writeDecision(w.f.root, createDecision({ type: 'bind', path: HELD, photoId: w.y, actor: 'owner', reason: 'By hand.' }));
        expect((await w.detail()).match).toMatchObject({ open: false, note: matchAnswer(await w.name(w.y)) });
        expect(await w.send(w.x)).toMatchObject({ status: 'refused' });
        expect(w.pending()).toHaveLength(1);
    });

    it('asks again when the watcher refused the answer, and stops once it holds the file no more', async () => {
        const w = await world();
        await w.send(w.x);
        const [file] = fs.readdirSync(w.dir).filter((entry) => entry.endsWith('.json'));
        fs.mkdirSync(path.join(w.dir, 'rejected'), { recursive: true });
        fs.writeFileSync(path.join(w.dir, 'rejected', file), JSON.stringify({ reason: 'the file moved' }));
        fs.rmSync(path.join(w.dir, file));
        expect((await w.detail()).match).toMatchObject({ open: true, note: MATCH_NOTE.refused });
        await w.change((registry) => { registry.holds = []; });
        expect((await w.detail()).match).toMatchObject({ open: false, note: MATCH_NOTE.ended });
        expect(await w.send(w.x)).toMatchObject({ status: 'stale', message: expect.stringContaining("isn't in doubt about this file") });
    });

    it('is asked of no other item', async () => {
        const w = await world();
        await createCurationSink({ root: w.f.root, logger: quiet })([w.f.fact('new', w.f.catalog.photos[0].id)]);
        const id = (await listEvents(w.f.root)).events.find((item) => item.type === 'new')!.id;
        const data = new FormData();
        for (const [name, value] of Object.entries({ eventId: id, version: '1', base: 'none', answer: 'new' })) data.set(name, value);
        expect(await runInboxAction('resolve', data)).toMatchObject({ status: 'refused' });
        expect(((await loadInbox(id)) as Extract<InboxView, { state: 'ready' }>).selected!.match).toBeNull();
        expect(w.pending()).toEqual([]);
    });
});

describe('a match the watcher settled (fc-16)', () => {
    /** The watcher's own pass over the answer: the hold ends with the bytes on `photoId`, and its settle closes the item. */
    async function settled(answer: 'x' | 'new') {
        const w = await world();
        await w.send(answer === 'new' ? 'new' : w.x);
        const photoId = answer === 'new' ? 'ph_00000000-0000-4000-8000-000000000777' : w.x;
        await w.change((registry) => {
            registry.holds = [];
            const from = registry.photos[w.x];
            const source = { ...from.source, path: HELD, key: HELD, present: true, observedRevision: w.bytes };
            registry.photos[photoId] = { ...structuredClone(from), photoId, sourceHealth: 'present', source };
            registry.photos[photoId].revisions[w.bytes].profiles = { [w.f.catalog.profileId]: { state: 'ready', attempts: 1 } } as never;
        });
        await settleSources(w.f.root, { logger: quiet });
        expect(await w.event()).toMatchObject({ status: 'resolved' });
        return { ...w, photoId };
    }

    it('shows the photograph it is, and names it with its series', async () => {
        const w = await settled('x');
        await writeAuthoredRecord({ kind: 'photo', id: w.x, assetRevision: w.bytes, alt: null, title: 'Pier lamps' }, { expectedVersion: 0, root: w.f.root });
        const detail = await w.detail();
        expect(detail.previewUrl).toContain(`/${w.x}/${w.bytes}/`);
        expect(systemResponse(detail, (id) => id)).toBe('This is Pier lamps, in no series.');
        expect(systemResponse({ ...detail, identified: { ...detail.identified!, series: ['Harbor', 'Pier'] } }, (id) => id)).toBe('This is Pier lamps, in Harbor and Pier.');
    });

    it('says a new photograph is one of its own, with its picture', async () => {
        const w = await settled('new');
        const detail = await w.detail();
        expect(detail.previewUrl).toContain(`/${w.photoId}/`);
        expect(systemResponse(detail, (id) => id)).toBe('This is a photograph of its own now, and its own item is where you place it.');
    });
});
