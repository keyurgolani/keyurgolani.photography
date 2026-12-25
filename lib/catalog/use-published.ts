import { readRevisionFile } from './repository';
import { coverAssetOf, hashValue, noteHandMade, publishedValue, stampsOf } from './review';
import { readReviewContext } from './review-context';
import { ReviewRefusedError, reviewNow } from './review-write';
import { parseAuthoredRecord, type AuthoredKind } from './schema';
import type { AuthoredRecord, RevisionContent } from './types';
import { authoredFromPublished, canUsePublished, publishedValueCheck } from './use-published-rules';
import { readDocumentVersion } from '../storage/document';
import { LockTimeoutError, withLock } from '../storage/lock';
import { authoredRecordDir, readActivePointer, readAuthoredRecord, readWorkingLayer } from './working-layer';
import { AUTHORED_LEASE_MS, AUTHORED_LOCK, AUTHORED_WAIT_MS, AuthoredWriteError, writeAuthoredRecord } from './working-layer-writer';

/**
 * #198's "Use the published value" (#182): the one writer behind the Publish
 * screen's button and `photos review --use-published`. It puts the live
 * revision's value of one field back into the draft as an authored write,
 * through #13's one write path, so the field is stamped as the curator's
 * review against the live revision, and a rebase conflict on it is settled.
 *
 * One hold on the authored lock covers every check and the write. It refuses
 * when the live revision isn't the one the caller compared against, when the
 * record's version or the field's value moved since the caller read them,
 * when an Inbox item the field rests on needs a decision again, and when the
 * field's review isn't stale against the live revision nor in conflict. All
 * of that is checked before the write, so a refusal writes nothing.
 */

export interface UsePublishedInput {
    root: string;
    record: { kind: AuthoredKind; id: string };
    field: string;
    /** The record version the caller read. */
    version: number;
    /** The hashValue() of the draft's value the caller showed. */
    valueHash: string;
    /** The live revision the caller compared against, null before the first activation. */
    baseRevisionId: string | null;
    actor: string;
}

/**
 * Write the published value of `input.field`, or throw: ReviewRefusedError
 * (`active-moved`, `inbox`, `not-clearable`), or AuthoredWriteError with
 * VERSION_CONFLICT when the version or the value moved, AUTHORED_LOCKED
 * when the lock stays busy. Returns the record as written, by this call or
 * by the same one just before it, whose answer may have been lost: nothing
 * is written twice, and its undo can still be offered.
 */
export async function writePublishedValue(input: UsePublishedInput, options: { waitMs?: number } = {}): Promise<AuthoredRecord> {
    const { root, record: ref, field, baseRevisionId } = input;
    if (!canUsePublished(ref.kind, field)) throw new ReviewRefusedError('not-clearable', `Use the published value doesn't cover the ${field} of a ${ref.kind}.`);
    try {
        return await withLock(AUTHORED_LOCK, { root, leaseMs: AUTHORED_LEASE_MS, waitMs: options.waitMs ?? AUTHORED_WAIT_MS }, async (lock) => {
            const pointer = await readActivePointer(root);
            if ((pointer?.revisionId ?? null) !== baseRevisionId) {
                throw new ReviewRefusedError('active-moved', `The live revision is ${pointer?.revisionId ?? 'none'} now, not ${baseRevisionId ?? 'none'}.`);
            }
            if (pointer === null) throw new ReviewRefusedError('not-clearable', 'Nothing is published yet, so there is no published value.');
            const record = (await readAuthoredRecord(root, ref.kind, ref.id)) as AuthoredRecord | null;
            const active = await readRevisionFile(root, pointer.revisionId);
            if (active === null) throw new Error('The active pointer names a revision with no file.');
            if (record !== null && (await alreadyWritten(root, record, input, active.content))) return record;
            if (record === null || record.version !== input.version || hashValue((record as unknown as Record<string, unknown>)[field]) !== input.valueHash) {
                throw new AuthoredWriteError('VERSION_CONFLICT', ref, 'The value moved.');
            }
            const layer = await readWorkingLayer(root);
            const [{ state, inbox }] = await reviewNow(root, ref, [field], { pointer, active, layer });
            // The same check the screen and photos diff offer by, the new-image guard included (#198's review).
            const review = await readReviewContext(root, layer, active.revisionId);
            const value = publishedValueCheck({ record, field, state, inbox, layer, active: active.content, review });
            if (!value.ok) throw new ReviewRefusedError(value.code ?? 'not-clearable', value.why);
            const next = { ...record } as Record<string, unknown>;
            if (value.value === undefined) delete next[field];
            else next[field] = value.value;
            // Settling the field settles its conflict: the writer stamps a field whose conflicts entry goes.
            const conflicts = (record.conflicts ?? []).filter((entry) => entry.field !== field && !entry.field.startsWith(`${field}[`));
            if (conflicts.length > 0) next.conflicts = conflicts;
            else delete next.conflicts;
            lock.signal.throwIfAborted();
            return writeAuthoredRecord(next as never, { expectedVersion: record.version, lock, root, review: { baseRevisionId, origin: 'curator', actor: input.actor, reviewedAt: new Date().toISOString() } });
        });
    } catch (error) {
        if (error instanceof LockTimeoutError) throw new AuthoredWriteError('AUTHORED_LOCKED', input.record, error.message, { holder: error.holder });
        throw error;
    }
}

/** What writing the published value may change beside the field itself. */
const WRITTEN_WITH = new Set(['version', 'review', 'conflicts']);

/**
 * The record as it was before version `written.version` put the published
 * value of `field` in, or null when that can't be told or put back: the
 * version before is gone, or more than the field changed with it, as a
 * carry-over marker that went does, which only `photos carry-over` writes.
 */
async function beforePublished(root: string, written: AuthoredRecord, field: string): Promise<AuthoredRecord | null> {
    const ref = { kind: written.kind, id: written.kind === 'site' ? 'site' : written.id };
    const stored = written.version > 1 ? await readDocumentVersion(authoredRecordDir(root, ref.kind, ref.id), written.version - 1) : null;
    const parsed = stored && parseAuthoredRecord(ref.kind, stored.value);
    if (!stored || !parsed?.ok) return null;
    const before = parsed.value;
    noteHandMade(before, stored.handMade);
    const [was, is] = [before, written] as unknown as Record<string, unknown>[];
    const others = [...new Set([...Object.keys(was), ...Object.keys(is)])].filter((key) => key !== field && !WRITTEN_WITH.has(key));
    return others.every((key) => hashValue(was[key]) === hashValue(is[key])) ? before : null;
}

/** Whether `record`, one version on from the caller's, is what this very call would have written: the caller's value then, the published one now, and nothing else changed. */
async function alreadyWritten(root: string, record: AuthoredRecord, { record: ref, field, version, valueHash }: UsePublishedInput, active: RevisionContent): Promise<boolean> {
    if (record.version !== version + 1) return false;
    const before = await beforePublished(root, record, field);
    if (before === null || hashValue((before as unknown as Record<string, unknown>)[field]) !== valueHash) return false;
    const published = authoredFromPublished(record, field, publishedValue(active, { record: ref, field }));
    return published.ok && hashValue(published.value) === hashValue((record as unknown as Record<string, unknown>)[field]);
}

/** Whether undoPublishedValue() can take back what writePublishedValue() just wrote, so the screen offers only what it can do. */
export async function canUndoPublished(root: string, written: AuthoredRecord, field: string): Promise<boolean> {
    try {
        return (await beforePublished(root, written, field)) !== null;
    } catch {
        return false;
    }
}

/**
 * Take back writePublishedValue(): the draft's own value of `input.field`
 * goes in again, with the conflict it was in and the review it had, so the
 * change waits for the owner's decision exactly as it did and nothing counts
 * as reviewed for having been put back. It's an authored write like any
 * other, to a new version, so the publish model never sees an undo.
 *
 * `input.version` is the version that write made and `input.valueHash` the
 * published value it wrote. The version before it holds the owner's value,
 * so a record anything has written since refuses (VERSION_CONFLICT), as does
 * a moved live revision (`active-moved`). A refusal writes nothing.
 */
export async function undoPublishedValue(input: UsePublishedInput, options: { waitMs?: number } = {}): Promise<AuthoredRecord> {
    const { root, record: ref, field, baseRevisionId } = input;
    if (!canUsePublished(ref.kind, field)) throw new ReviewRefusedError('not-clearable', `Use the published value doesn't cover the ${field} of a ${ref.kind}.`);
    try {
        return await withLock(AUTHORED_LOCK, { root, leaseMs: AUTHORED_LEASE_MS, waitMs: options.waitMs ?? AUTHORED_WAIT_MS }, async (lock) => {
            const pointer = await readActivePointer(root);
            if (pointer === null || pointer.revisionId !== baseRevisionId) {
                throw new ReviewRefusedError('active-moved', `The live revision is ${pointer?.revisionId ?? 'none'} now, not ${baseRevisionId ?? 'none'}.`);
            }
            const moved = () => new AuthoredWriteError('VERSION_CONFLICT', ref, 'The value moved.');
            const record = (await readAuthoredRecord(root, ref.kind, ref.id)) as AuthoredRecord | null;
            if (record === null || record.version !== input.version || hashValue((record as unknown as Record<string, unknown>)[field]) !== input.valueHash) throw moved();
            const before = await beforePublished(root, record, field);
            if (before === null) throw moved();
            const layer = await readWorkingLayer(root);
            const { backfill } = await readReviewContext(root, layer, pointer.revisionId);
            const cover = coverAssetOf(layer, before);
            const value = (before as unknown as Record<string, unknown>)[field];
            const stamp = stampsOf(before, cover, undefined, backfill)[field];
            const reviewed = stamp !== undefined && stamp.valueHash === hashValue(value) ? stamp : null;
            // The writer stamps the image the field describes as it is now, so a cover whose photograph got new bytes since isn't put back as reviewed.
            if (field === 'cover' && reviewed?.assetRevision !== undefined && reviewed.assetRevision !== cover) throw moved();
            const next = { ...record } as Record<string, unknown>;
            for (const key of [field, 'conflicts']) {
                const was = (before as unknown as Record<string, unknown>)[key];
                if (was === undefined) delete next[key];
                else next[key] = was;
            }
            lock.signal.throwIfAborted();
            return writeAuthoredRecord(next as never, {
                expectedVersion: record.version,
                lock,
                root,
                // The review it had, not one made now. A value nobody had reviewed, as after a hand edit, goes back as unreviewed.
                review: reviewed
                    ? { baseRevisionId: reviewed.baseRevisionId, origin: reviewed.origin === 'generated' ? 'generated' : 'curator', ...(reviewed.event ? { event: reviewed.event } : {}), actor: reviewed.actor, reviewedAt: reviewed.reviewedAt }
                    : { baseRevisionId, origin: 'generated', actor: input.actor, reviewedAt: new Date().toISOString() },
            });
        });
    } catch (error) {
        if (error instanceof LockTimeoutError) throw new AuthoredWriteError('AUTHORED_LOCKED', input.record, error.message, { holder: error.holder });
        throw error;
    }
}
