import path from 'node:path';
import { readVersionedDocument, writeVersionedDocument } from '../storage/document';
import { ensureDirectory } from '../storage/fsx';
import type { LockContext } from '../storage/lock';
import type { CurationEvent } from './events';

/**
 * The approved photographs the owner left out of every series on purpose, so
 * the Inbox's "Approved, in no series" and Publish's count name only the ones
 * still to place (r5 cm-leave-out).
 *
 * It's one version folder, `curation/left-out/` (lib/storage/document.ts),
 * written under the authored lock, and private: no revision, candidate or
 * published file knows of it. It isn't in the item's own record, whose
 * schema an older version would refuse, so one that doesn't know the folder
 * lists these photographs under "Approved, in no series" again, as does this
 * one if the folder is lost or can't be read.
 *
 * A mark is about one approval, by its time: approved again after a reopen,
 * the photograph is listed until it's left out again. Putting it in a series,
 * or taking it out of one, ends the mark too (forgetLeftOut(), which
 * applySequenceOp() calls), so a photograph taken out later is never hidden
 * by what was decided before.
 */

export interface LeftOutMark {
    eventId: string;
    photoId: string;
    /** When the approval it's about was made. */
    approvedAt: string;
    at: string;
    by: string;
}

export const leftOutDir = (root: string) => path.join(/*turbopackIgnore: true*/ root, 'curation', 'left-out');

const isMark = (value: unknown): value is LeftOutMark =>
    typeof value === 'object' && value !== null && (['eventId', 'photoId', 'approvedAt', 'at', 'by'] as const).every((name) => typeof (value as Record<string, unknown>)[name] === 'string');

async function read(root: string): Promise<{ version: number; marks: LeftOutMark[] }> {
    const stored = await readVersionedDocument(leftOutDir(root));
    const marks = stored?.value.marks;
    return { version: stored?.version ?? 0, marks: Array.isArray(marks) ? marks.filter(isMark) : [] };
}

async function write(root: string, version: number, marks: readonly LeftOutMark[], hold: LockContext): Promise<void> {
    hold.signal.throwIfAborted();
    const dir = leftOutDir(root);
    await ensureDirectory(path.dirname(dir));
    await writeVersionedDocument(dir, { schemaVersion: 1, version: version + 1, marks: [...marks] }, version);
}

/** The time of the approval an item stands on, which its mark names, or null for none. */
export const approvalOf = (event: Pick<CurationEvent, 'decisions'>): string | null => event.decisions.findLast((decision) => decision.action === 'approve')?.at ?? null;

/** Every mark by its item. A folder that can't be read marks nothing, so each photograph is listed, never hidden. */
export async function readLeftOut(root: string): Promise<Map<string, LeftOutMark>> {
    try {
        return new Map((await read(root)).marks.map((mark) => [mark.eventId, mark]));
    } catch (error) {
        console.warn('[curation] The photographs left out on purpose could not be read, so each is listed as in no series:', error);
        return new Map();
    }
}

/** Whether `event`'s approval is the one a mark is about. */
export const isLeftOut = (event: Pick<CurationEvent, 'id' | 'decisions'>, marks: ReadonlyMap<string, LeftOutMark>): boolean => {
    const mark = marks.get(event.id);
    return mark !== undefined && mark.approvedAt === approvalOf(event);
};

/** Set an item's mark, or with null take it off. The caller holds the authored lock and has checked the item. */
export async function writeLeftOut(root: string, eventId: string, mark: LeftOutMark | null, hold: LockContext): Promise<void> {
    const { version, marks } = await read(root);
    await write(root, version, [...marks.filter((entry) => entry.eventId !== eventId), ...(mark === null ? [] : [mark])], hold);
}

/** A photograph a series now holds, or no longer does, is decided afresh. Never what stops the series from changing. */
export async function forgetLeftOut(root: string, photoId: string, hold: LockContext): Promise<void> {
    try {
        const { version, marks } = await read(root);
        const kept = marks.filter((mark) => mark.photoId !== photoId);
        if (kept.length < marks.length) await write(root, version, kept, hold);
    } catch (error) {
        console.warn(`[curation] The mark that left ${photoId} out on purpose could not be taken off:`, error);
    }
}
