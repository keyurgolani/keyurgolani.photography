// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { setDataDir } from '../../../test/helpers/tempDataRoot';
import { loadInbox } from '../inbox';
import { runInboxAction } from '../inbox-form';
import { readRegistry, writeRegistry } from '../../identity/registry';
import { failureNotice, type InboxView } from '../inbox-view';
import { listEvents, readEvent } from '../repository';
import { createCurationSink } from '../sink';
import { createCurationFixture } from './curationFixtures';
import { sendFrom } from './waitingWorld';

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

describe('a retry the watcher has not made yet (m-415)', () => {
    it('is not offered again until the watcher has taken it', async () => {
        const f = await createCurationFixture();
        cleanups.push(() => f.cleanup());
        cleanups.push(setDataDir(f.root));
        const fact = f.fact('processing-failed', f.fresh[0], { reason: 'undecodable' });
        await createCurationSink({ root: f.root, logger: { log() {}, warn() {}, error() {} } })([fact]);
        const { id } = (await listEvents(f.root)).events[0];
        const shown = async () => ((await loadInbox(id)) as Extract<InboxView, { state: 'ready' }>).selected!;

        expect(await shown()).toMatchObject({ can: { retry: true }, retryWaiting: null });
        expect(await runInboxAction('retry', sendFrom((await readEvent(f.root, id))!, null))).toMatchObject({ status: 'done' });
        const waiting = await shown();
        expect(waiting.can.retry).toBe(false);
        expect(waiting.retryWaiting).toBe((await readEvent(f.root, id))!.decisions.at(-1)!.at);
        expect(failureNotice(waiting)).toMatchObject({ next: null });

        // The watcher takes the decision, and the file still fails: Retry is back.
        const dir = path.join(f.root, 'identity', 'decisions');
        const [name] = fs.readdirSync(dir).filter((entry) => entry.endsWith('.json'));
        fs.mkdirSync(path.join(dir, 'applied'), { recursive: true });
        fs.renameSync(path.join(dir, name), path.join(dir, 'applied', name));
        expect(await shown()).toMatchObject({ can: { retry: true }, retryWaiting: null, retried: null });
        // Said to have failed again only once the build it asked for has (gc-5).
        const registry = await readRegistry(f.root);
        Object.values(registry.photos[f.fresh[0]].revisions[fact.assetRevision!].profiles)[0].state = 'failed';
        await writeRegistry(f.root, registry, registry.version);
        expect(await shown()).toMatchObject({ can: { retry: true }, retried: waiting.retryWaiting });
    });
});
