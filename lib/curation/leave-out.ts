import path from 'node:path';
import { AUTHORED_LEASE_MS, AUTHORED_LOCK, AUTHORED_WAIT_MS } from '../catalog/working-layer-writer';
import { readRegistry } from '../identity/registry';
import { dataRootStatus } from '../storage/config';
import { LockTimeoutError, withLock } from '../storage/lock';
import type { ActionInput, ActionOutcome } from './actions';
import { approvalOf, isLeftOut, readLeftOut, writeLeftOut } from './left-out';
import { placedItems } from './placement';
import { EventUnusableError, readEvent, withCurationLock } from './repository';

/**
 * Leave an approved photograph out on purpose, or, with `on` false, list it
 * under "Approved, in no series" again (left-out.ts). It writes only that
 * folder: not the item, whose version stays, nor the draft, nor anything a
 * publish reads. So it takes no active revision to check: whether a series
 * holds the photograph is read again under the locks, which is all it stands
 * on. Asked for what already is, it writes nothing and answers the same.
 */
export async function leaveOut(input: Omit<ActionInput, 'expectedBase'> & { on: boolean }): Promise<ActionOutcome> {
    const root = path.resolve(/*turbopackIgnore: true*/ input.root);
    const status = dataRootStatus({ versioned: true, root });
    if (status.state !== 'ready') return { ok: false, code: 'not-ready', message: `The data root is ${status.state}. Nothing was written.` };
    try {
        return await withCurationLock(root, { waitMs: input.waitMs }, async () => {
            const event = await readEvent(root, input.eventId);
            if (event === null) return { ok: false, code: 'not-found', message: `There is no event ${input.eventId}.` };
            if (event.version !== input.expectedVersion) return { ok: false, code: 'stale', message: `The event ${event.id} is at version ${event.version}, not ${input.expectedVersion}. Nothing was written.` };
            return withLock(AUTHORED_LOCK, { root, leaseMs: AUTHORED_LEASE_MS, waitMs: input.waitMs ?? AUTHORED_WAIT_MS }, async (hold): Promise<ActionOutcome> => {
                const { noSeries, leftOut, unknown } = await placedItems(root, [event], await readRegistry(root));
                if (unknown !== null) return { ok: false, code: 'refused', message: "A file that says which series hold this photograph can't be read. Nothing was written." };
                const approvedAt = approvalOf(event);
                if ((!noSeries.has(event.id) && !leftOut.has(event.id)) || event.photoId === null || approvedAt === null) {
                    return { ok: false, code: 'refused', message: "It isn't an approved photograph in no series any more, so there's nothing to leave out. Refresh the inbox. Nothing was written." };
                }
                if (isLeftOut(event, await readLeftOut(root)) !== input.on) {
                    await writeLeftOut(root, event.id, input.on ? { eventId: event.id, photoId: event.photoId, approvedAt, at: new Date((input.clock ?? Date.now)()).toISOString(), by: input.actor } : null, hold);
                }
                return { ok: true, event, notes: [] };
            });
        });
    } catch (error) {
        if (error instanceof EventUnusableError) return { ok: false, code: 'damaged', message: `${error.message}. Nothing was written.` };
        if (error instanceof LockTimeoutError) return { ok: false, code: 'locked', message: `The ${error.lockName} lock is busy. Nothing was written. Try again shortly.` };
        throw error;
    }
}
