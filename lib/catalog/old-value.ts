import { oldValueOf, type OldValue } from './old-value-rules';
import { readRevisionFile } from './repository';
import { readReviewContext } from './review-context';
import type { AuthoredKind } from './schema';
import type { AuthoredRecord } from './types';
import { LockTimeoutError, withLock } from '../storage/lock';
import { readActivePointer, readWorkingLayer } from './working-layer';
import { AUTHORED_LEASE_MS, AUTHORED_LOCK, AUTHORED_WAIT_MS, AuthoredWriteError, writeAuthoredRecord } from './working-layer-writer';

export interface OldValueWrite {
    root: string;
    record: { kind: AuthoredKind; id: string };
    field: string;
    /** The revision whose value goes back, and the live one the page showed. */
    beforeRevisionId: string;
    liveRevisionId: string;
    /** The hashValue() of the value the page showed as the draft's, and of the old one it offered. */
    valueHash: string;
    oldHash: string;
    actor: string;
}

/** Why an old value didn't go back. Nothing was written. */
export class OldValueRefusedError extends Error {
    constructor(readonly code: 'active-moved' | Exclude<OldValue, { ok: true }>['code']) {
        super(`The old value can't go back: ${code}.`);
        this.name = 'OldValueRefusedError';
    }
}

/**
 * History's "Put the old one back": one field of the draft gets the value it
 * had in the revision before the live one, as an authored write the curator
 * reviewed, through the one write path. It reads that revision and writes
 * the draft, so no published revision changes and visitors see nothing until
 * the next publish.
 *
 * One hold on the authored lock covers every check and the write: the live
 * revision is still the page's, and the draft still holds its value, whatever
 * else of the record changed. `wrote` is false when the old value is there
 * already, as after a press whose answer was lost.
 */
export async function putOldValueBack(input: OldValueWrite, options: { waitMs?: number } = {}): Promise<{ record: AuthoredRecord; wrote: boolean }> {
    const { root, record: ref, field } = input;
    try {
        return await withLock(AUTHORED_LOCK, { root, leaseMs: AUTHORED_LEASE_MS, waitMs: options.waitMs ?? AUTHORED_WAIT_MS }, async (lock) => {
            const pointer = await readActivePointer(root);
            if (pointer === null || pointer.revisionId !== input.liveRevisionId) throw new OldValueRefusedError('active-moved');
            const [live, before, layer] = await Promise.all([readRevisionFile(root, pointer.revisionId), readRevisionFile(root, input.beforeRevisionId), readWorkingLayer(root)]);
            if (live === null || before === null) throw new Error('A revision named by History has no file.');
            const review = await readReviewContext(root, layer, live.revisionId);
            const old = oldValueOf({ layer, review, before: before.content, live, ref, field });
            if (!old.ok) {
                const record = (ref.kind === 'series' ? layer.series : layer.photos).find((entry) => entry.id === ref.id);
                if (old.code === 'back' && record) return { record, wrote: false };
                throw new OldValueRefusedError(old.code);
            }
            if (old.liveHash !== input.valueHash || old.oldHash !== input.oldHash) throw new OldValueRefusedError('moved');
            const next = { ...old.record } as Record<string, unknown>;
            if (old.value === undefined) delete next[field];
            else next[field] = old.value;
            lock.signal.throwIfAborted();
            const record = await writeAuthoredRecord(next as never, {
                expectedVersion: old.record.version,
                lock,
                root,
                review: { baseRevisionId: live.revisionId, origin: 'curator', actor: input.actor, reviewedAt: new Date().toISOString() },
            });
            return { record, wrote: true };
        });
    } catch (error) {
        if (error instanceof LockTimeoutError) throw new AuthoredWriteError('AUTHORED_LOCKED', ref, error.message, { holder: error.holder });
        throw error;
    }
}
