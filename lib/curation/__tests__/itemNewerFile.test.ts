// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { setDataDir } from '../../../test/helpers/tempDataRoot';
import { readRegistry, writeRegistry } from '../../identity/registry';
import { retryEvent } from '../actions';
import { eventIdOf, eventKey } from '../events';
import { loadInbox } from '../inbox';
import { runInboxAction } from '../inbox-form';
import { failureNotice, type InboxView } from '../inbox-view';
import { readEvent } from '../repository';
import { createCurationSink } from '../sink';
import { createCurationFixture } from './curationFixtures';
import { sendFrom } from './waitingWorld';

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

describe('a failed file with a good copy in its place since (fc-15)', () => {
    /** The failure's item, and the step that puts a good copy at its path, with or without the item it opens. */
    async function failed() {
        const f = await createCurationFixture();
        cleanups.push(() => f.cleanup());
        cleanups.push(setDataDir(f.root));
        const [photoId] = f.fresh;
        const sink = createCurationSink({ root: f.root, logger: { log() {}, warn() {}, error() {} } });
        const fact = f.fact('processing-failed', photoId, { reason: 'undecodable' });
        await sink([fact]);
        const id = eventIdOf(eventKey('processing-failure', fact));
        const good = `sha256-${'b'.repeat(64)}`;
        const replace = async (item = true) => {
            const registry = await readRegistry(f.root);
            const photo = registry.photos[photoId];
            photo.revisions[good] = { ...structuredClone(photo.revisions[photo.source.observedRevision]), assetRevision: good };
            photo.source.observedRevision = good;
            await writeRegistry(f.root, registry, registry.version);
            const now = f.fact('new', photoId, { assetRevision: good });
            if (item) await sink([now]);
            return eventIdOf(eventKey('new', now));
        };
        const event = async () => (await readEvent(f.root, id))!;
        const shown = async () => ((await loadInbox(id)) as Extract<InboxView, { state: 'ready' }>).selected!;
        return { f, id, replace, event, shown };
    }

    it('offers no retry, says a newer version is there, and names its item', async () => {
        const { replace, shown } = await failed();
        expect(await shown()).toMatchObject({ can: { retry: true }, newer: null });
        const newer = await replace();
        const detail = await shown();
        expect(detail).toMatchObject({ can: { retry: false, dismiss: true }, retryWaiting: null, newer: { itemId: newer } });
        expect(failureNotice(detail)).toEqual({ reason: 'A newer version of this file is in the library.', next: 'This item is about the one it replaced, so there is nothing to try again. Dismiss it with a reason.' });
    });

    it('promises no try for one asked before the copy arrived', async () => {
        const { event, replace, shown } = await failed();
        expect(await runInboxAction('retry', sendFrom(await event(), null))).toMatchObject({ status: 'done' });
        expect((await shown()).retryWaiting).not.toBeNull();
        await replace();
        expect(await shown()).toMatchObject({ retryWaiting: null, can: { retry: false } });
    });

    it('refuses a retry from an old page or the CLI, and writes nothing', async () => {
        const { f, id, event, replace } = await failed();
        await replace();
        const before = await event();
        expect(await runInboxAction('retry', sendFrom(before, null))).toMatchObject({ status: 'refused', message: "A newer version of this file is in the library, so there's nothing to try again. Nothing was saved. Refresh to see the newer one." });
        expect(await retryEvent({ root: f.root, eventId: id, expectedVersion: before.version, actor: 'curator:cli' })).toMatchObject({ ok: false });
        expect(await event()).toEqual(before);
        const decisions = path.join(f.root, 'identity', 'decisions');
        expect(fs.existsSync(decisions) ? fs.readdirSync(decisions).filter((name) => name.endsWith('.json')) : []).toEqual([]);
    });

    it('says so with no link while the watcher has opened no item for the copy', async () => {
        const { replace, shown } = await failed();
        await replace(false);
        expect((await shown()).newer).toEqual({ itemId: null });
    });
});
