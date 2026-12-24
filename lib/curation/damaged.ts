import { isUndecodable } from '../identity/reconcile';
import type { Registry } from '../identity/types';
import type { CurationEvent } from './events';

/**
 * A file the watcher can't decode opens two items: the new photograph's, and
 * the processing failure that says why. Nothing can be placed until a good
 * copy replaces it, so the failure is the one the Inbox shows and counts.
 * Both stay stored as they are, and a good copy moves the new photograph's
 * item on to its own bytes, which shows it again.
 */

/** Whether the registry holds these bytes as ones that can't be decoded. */
export function cannotBeRead(registry: Registry | null, photoId: string | null, assetRevision: string | null): boolean {
    if (registry === null || photoId === null || assetRevision === null || !Object.hasOwn(registry.photos, photoId)) return false;
    const revision = registry.photos[photoId].revisions[assetRevision];
    return revision !== undefined && isUndecodable(revision);
}

/** Whether the item's photograph has a file with other bytes now, so trying the item's own again would make nothing. */
export function movedOn(event: Pick<CurationEvent, 'photoId' | 'assetRevision'>, registry: Registry | null): boolean {
    if (registry === null || event.photoId === null || event.assetRevision === null || !Object.hasOwn(registry.photos, event.photoId)) return false;
    return registry.photos[event.photoId].source.observedRevision !== event.assetRevision;
}

/**
 * Each new photograph's item that its own failure stands for, with that failure's ID: the failure is for the same
 * bytes, dismissed or not, so dismissing it settles the file. An item approved once is never one, since what it
 * put in the draft may need its decision.
 */
export function damagedTwins(events: readonly CurationEvent[], registry: Registry | null): Map<string, string> {
    const failures = new Map<string, string>();
    for (const event of events) {
        if (event.type === 'processing-failure' && event.derivedFacts.failure === 'undecodable' && event.photoId !== null) failures.set(`${event.photoId}:${event.assetRevision}`, event.id);
    }
    const twins = new Map<string, string>();
    for (const event of events) {
        const failure = event.type === 'new' && (event.status === 'open' || event.status === 'deferred') ? failures.get(`${event.photoId}:${event.assetRevision}`) : undefined;
        if (failure === undefined || event.decisions.some((decision) => decision.action === 'approve')) continue;
        if (cannotBeRead(registry, event.photoId, event.assetRevision)) twins.set(event.id, failure);
    }
    return twins;
}
