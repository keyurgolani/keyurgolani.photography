import fs from 'node:fs';
import path from 'node:path';
import { readPendingDecisions } from '../identity/decisions';
import { identityPaths } from '../identity/registry';
import { hasErrorCode } from '../storage/fsx';

/**
 * What became of the #10 `bind` decisions #17's curator writes. A decision
 * waits in `identity/decisions/` until the watcher's next pass, which moves
 * it to `applied/`, or to `rejected/` with #10's reason. These read those
 * folders and write nothing.
 */

export interface PendingMerge {
    decisionId: string;
    /** A bind's merge, or a restore's (A5). */
    kind: 'bind' | 'restore';
    /** The photo the merge gives this one's bytes to. */
    into: string;
    path: string;
}

/**
 * The pending bind or restore decision that merges `photoId` into another
 * photo, or null. A decision file that can't be read could be one, so it throws.
 */
export async function pendingMergeOf(root: string, photoId: string): Promise<PendingMerge | null> {
    for (const file of await readPendingDecisions(root)) {
        if (file.raw === null) throw new Error(`The identity decision ${file.name} can't be read, so nothing shows whether it merges ${photoId}`);
        const decision = file.decision;
        // A5: a restore merges the duplicate it names into the archived photograph, as a bind's merge does.
        if ((decision?.type === 'bind' || decision?.type === 'restore') && decision.merge === photoId) return { decisionId: decision.decisionId, kind: decision.type, into: decision.photoId, path: decision.path };
    }
    return null;
}

export interface PendingBind {
    decisionId: string;
    path: string;
}

/**
 * The pending bind decision that gives `photoId` a file, or null. A decision
 * file that can't be read could be one, so it throws.
 */
export async function pendingBindOf(root: string, photoId: string): Promise<PendingBind | null> {
    for (const file of await readPendingDecisions(root)) {
        if (file.raw === null) throw new Error(`The identity decision ${file.name} can't be read, so nothing shows whether it binds ${photoId}`);
        const decision = file.decision;
        if (decision?.type === 'bind' && decision.photoId === photoId) return { decisionId: decision.decisionId, path: decision.path };
    }
    return null;
}

/**
 * m-257: the answer already waiting for the file at `at`, or null: the photograph a bind gives it to, or `to` null for
 * one that makes it a new photograph. A decision file that can't be read could be one, so it throws.
 */
export async function pendingAnswerAt(root: string, at: string): Promise<{ to: string | null } | null> {
    for (const file of await readPendingDecisions(root)) {
        if (file.raw === null) throw new Error(`The identity decision ${file.name} can't be read, so nothing shows whether it answers for ${at}`);
        const decision = file.decision;
        if ((decision?.type === 'bind' || decision?.type === 'new') && decision.path === at) return { to: decision.type === 'bind' ? decision.photoId : null };
    }
    return null;
}

/**
 * A5: the pending restore decision that brings `photoId` back, or null, so a
 * second duplicate's approval isn't written beside it. A decision file that
 * can't be read could be one, so it throws.
 */
export async function pendingRestoreOf(root: string, photoId: string): Promise<PendingBind | null> {
    for (const file of await readPendingDecisions(root)) {
        if (file.raw === null) throw new Error(`The identity decision ${file.name} can't be read, so nothing shows whether it restores ${photoId}`);
        const decision = file.decision;
        if (decision?.type === 'restore' && decision.photoId === photoId) return { decisionId: decision.decisionId, path: decision.path };
    }
    return null;
}

export interface PendingArchive {
    decisionId: string;
}

/**
 * #118: the pending archive decision for `photoId`, or null. Until the watcher applies it, the registry still calls
 * the photo missing, so this is what shows an archive already waits. A decision file that can't be read could be
 * one, so it throws.
 */
export async function pendingArchiveOf(root: string, photoId: string): Promise<PendingArchive | null> {
    for (const file of await readPendingDecisions(root)) {
        if (file.raw === null) throw new Error(`The identity decision ${file.name} can't be read, so nothing shows whether it archives ${photoId}`);
        const decision = file.decision;
        if (decision?.type === 'archive' && decision.photoId === photoId) return { decisionId: decision.decisionId };
    }
    return null;
}

export type DecisionState =
    | { state: 'pending' }
    | { state: 'applied' }
    | { state: 'rejected'; reason: string }
    /** No file names it, or its record can't be read. */
    | { state: 'unknown' };

async function findIn(dir: string, decisionId: string): Promise<string | null> {
    try {
        const name = (await fs.promises.readdir(dir)).find((entry) => entry.endsWith(`-${decisionId}.json`));
        return name === undefined ? null : path.join(/*turbopackIgnore: true*/ dir, name);
    } catch (error) {
        if (hasErrorCode(error, 'ENOENT', 'ENOTDIR')) return null;
        throw error;
    }
}

/** Where the decision `decisionId` is now: waiting, applied, or rejected with #10's reason, which names only library paths and photo IDs. */
export async function decisionState(root: string, decisionId: string): Promise<DecisionState> {
    const dir = identityPaths(root).decisions;
    if (await findIn(dir, decisionId)) return { state: 'pending' };
    if (await findIn(path.join(/*turbopackIgnore: true*/ dir, 'applied'), decisionId)) return { state: 'applied' };
    const rejected = await findIn(path.join(/*turbopackIgnore: true*/ dir, 'rejected'), decisionId);
    if (rejected === null) return { state: 'unknown' };
    try {
        const record: unknown = JSON.parse(await fs.promises.readFile(/*turbopackIgnore: true*/ rejected, 'utf8'));
        const reason = typeof record === 'object' && record !== null && typeof (record as { reason?: unknown }).reason === 'string' ? (record as { reason: string }).reason : null;
        return reason === null ? { state: 'unknown' } : { state: 'rejected', reason };
    } catch {
        return { state: 'unknown' };
    }
}
