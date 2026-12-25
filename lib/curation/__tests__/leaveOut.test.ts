// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applySequenceOp } from '../../catalog/sequence';
import { readAuthoredRecord } from '../../catalog/working-layer';
import { folderBytes } from '../../../test/helpers/folderBytes';
import { setDataDir } from '../../../test/helpers/tempDataRoot';
import { loadInbox } from '../inbox';
import { runInboxBulk } from '../inbox-bulk';
import { runInboxAction } from '../inbox-form';
import { listPage, parseInboxQuery } from '../inbox-list';
import type { InboxActionKind } from '../inbox-view';
import { leftOutDir, readLeftOut } from '../left-out';
import { countInNoSeries } from '../placement';
import { readEvent } from '../repository';
import { eventIdOf, eventKey } from '../events';
import { createCurationSink } from '../sink';
import { createCurationFixture, DRAFT } from './curationFixtures';

/** r5 cm-leave-out: an approved photograph in no series, left out on purpose, through the form the page sends. */

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
    vi.restoreAllMocks();
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
const quiet = { log: () => undefined, warn: () => undefined, error: () => undefined };

/** Two new photographs, both approved with no series. */
async function approved() {
    const f = await createCurationFixture({ fresh: 2 });
    cleanups.push(() => f.cleanup());
    cleanups.push(setDataDir(f.root));
    const facts = [f.fact('new', f.fresh[0]), f.fact('new', f.fresh[1])];
    await createCurationSink({ root: f.root, logger: quiet })(facts);
    const ids = facts.map((fact) => eventIdOf(eventKey('new', fact)));
    const event = async (id: string) => (await readEvent(f.root, id))!;
    const send = async (kind: InboxActionKind, id: string, version?: number, extra: Record<string, string> = {}) => {
        const form = new FormData();
        for (const [name, value] of Object.entries({ eventId: id, version: String(version ?? (await event(id)).version), base: 'none', ...extra })) form.set(name, value);
        return runInboxAction(kind, form);
    };
    const approve = (id: string, series = 'unassigned') => send('approve', id, undefined, { series, decorative: 'off' });
    for (const id of ids) expect(await approve(id)).toMatchObject({ status: 'done' });
    const listed = async (status: string) => {
        const view = await loadInbox(null);
        if (view.state !== 'ready') throw new Error(view.state);
        return listPage(view.items, parseInboxQuery({ status })).items.map((item) => item.id).sort();
    };
    const bulk = async (kind: 'leaveOut' | 'listAgain' | 'defer', of: string[]) => {
        const form = new FormData();
        form.set('base', 'none');
        for (const id of of) form.append('items', `${id}:${(await event(id)).version}`);
        return runInboxBulk(kind, form);
    };
    return { f, ids, event, send, approve, listed, bulk };
}

describe('left out on purpose', () => {
    it('leaves the list and the count, is found again, and is listed again', async () => {
        const { f, ids, send, listed, event } = await approved();
        const before = { catalog: folderBytes(path.join(f.root, 'catalog')), authored: folderBytes(path.join(f.root, 'authored')), events: folderBytes(path.join(f.root, 'curation', 'events')) };
        expect(await countInNoSeries(f.root)).toBe(2);
        expect(await send('leaveOut', ids[0])).toMatchObject({ status: 'done', message: expect.stringMatching(/^Left out on purpose\./) });
        expect(await listed('no-series')).toEqual([ids[1]]);
        expect(await listed('left-out')).toEqual([ids[0]]);
        expect(await countInNoSeries(f.root)).toBe(1);
        const view = await loadInbox(ids[0]);
        expect(view).toMatchObject({ selected: { leftOut: true, group: 'settled' } });
        // Pressed again, as after an answer that was lost, it's the same, and nothing more is written.
        const versions = fs.readdirSync(leftOutDir(f.root)).length;
        expect(await send('leaveOut', ids[0])).toMatchObject({ status: 'done' });
        expect(fs.readdirSync(leftOutDir(f.root))).toHaveLength(versions);
        expect(await send('listAgain', ids[0])).toMatchObject({ status: 'done' });
        expect(await listed('no-series')).toEqual([...ids].sort());
        expect(await countInNoSeries(f.root)).toBe(2);
        // The item, the draft and every revision are byte for byte as they were.
        expect({ catalog: folderBytes(path.join(f.root, 'catalog')), authored: folderBytes(path.join(f.root, 'authored')), events: folderBytes(path.join(f.root, 'curation', 'events')) }).toEqual(before);
        expect((await event(ids[0])).status).toBe('approved');
    });

    it('takes several at once, each answered on its own', async () => {
        const { ids, bulk, listed, send } = await approved();
        expect(await bulk('leaveOut', ids)).toMatchObject({ status: 'done', message: 'Left 2 photographs out on purpose. The Status filter lists them under Left out on purpose.' });
        expect(await listed('no-series')).toEqual([]);
        await send('reopen', ids[1]);
        // One reopened since isn't approved any more, so it's left alone, and says why.
        const some = await bulk('listAgain', ids);
        expect(some).toMatchObject({ status: 'partial', message: 'Put 1 of 2 photographs back in Approved, in no series.' });
        expect(some.status !== 'idle' && some.results.map((result) => result.status)).toEqual(['done', 'refused']);
        expect(await listed('no-series')).toEqual([ids[0]]);
    });

    it('ends with the approval it was about', async () => {
        const { ids, send, approve, listed } = await approved();
        await send('leaveOut', ids[0]);
        await send('reopen', ids[0]);
        await approve(ids[0]);
        expect(await listed('left-out')).toEqual([]);
        expect(await listed('no-series')).toEqual([...ids].sort());
    });

    it('ends when a series takes the photograph, so taking it out later lists it', async () => {
        const { f, ids, send, listed } = await approved();
        await send('leaveOut', ids[0]);
        const change = async (op: Parameters<typeof applySequenceOp>[1]) => {
            const { version } = (await readAuthoredRecord(f.root, 'series', DRAFT))!;
            expect(await applySequenceOp({ dataRoot: f.root }, op, { expectedVersion: version, actor: { kind: 'editor' } })).toMatchObject({ ok: true, changed: true });
        };
        await change({ kind: 'insert', seriesId: DRAFT, photoId: f.fresh[0], at: 'end' });
        expect((await readLeftOut(f.root)).size).toBe(0);
        // In a series, it can't be left out, and nothing is written.
        expect(await send('leaveOut', ids[0])).toMatchObject({ status: 'refused', message: expect.stringMatching(/Nothing was saved\.$/) });
        await change({ kind: 'remove', seriesId: DRAFT, photoId: f.fresh[0] });
        expect(await listed('no-series')).toEqual([...ids].sort());
    });

    it('refuses an item the page showed before it changed', async () => {
        const { f, ids, event, send } = await approved();
        expect(await send('leaveOut', ids[0], (await event(ids[0])).version - 1)).toMatchObject({ status: 'stale' });
        expect(fs.existsSync(leftOutDir(f.root))).toBe(false);
    });

    it('hides nothing when the folder is damaged', async () => {
        const { f, ids, send, listed } = await approved();
        await send('leaveOut', ids[0]);
        const dir = leftOutDir(f.root);
        for (const file of fs.readdirSync(dir)) fs.writeFileSync(path.join(dir, file), '{"schemaVersion": 1, "mar');
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        expect(await listed('no-series')).toEqual([...ids].sort());
        expect(await countInNoSeries(f.root)).toBe(2);
        expect(await send('leaveOut', ids[0])).toMatchObject({ status: 'failed' });
    });
});
