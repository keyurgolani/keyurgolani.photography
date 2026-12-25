import type { BuildOptions } from '../identity/derivatives';
import type { FactSink } from '../identity/pass';
import { currentProfileId } from '../identity/profile';
import { identityPaths, readRegistry } from '../identity/registry';
import { folderOf } from '../identity/scan';
import { PHOTO_ID_RE } from '../identity/ids';
import type { DerivativeJob, IdentityFact, PhotoRecord, Registry } from '../identity/types';
import { dataRootStatus } from '../storage/config';
import { candidateOf, readUsableEvent, replacementEventIds, type BuildFunction, type OwedSettles } from './candidates';
import fs from 'node:fs';
import path from 'node:path';
import { references, ReferenceScanError } from '../catalog/references';
import { readAuthoredRecord } from '../catalog/working-layer';
import {
    CLOSE_REASONS,
    CURATION_SCHEMA_VERSION,
    eventIdOf,
    eventKey,
    fingerprintOf,
    REOPEN_REASONS,
    watcherCloseOf,
    type Candidate,
    type CurationDecision,
    type CurationEvent,
} from './events';
import { decisionState, pendingBindOf, type DecisionState } from './binds';
import { ownerCopyOf } from './owner-copy';
import { EventMovedError, EventUnusableError, InvalidEventError, listEvents, withCurationLock, writeEvent } from './repository';
import { SINK_WAIT_MS } from './sink';

/**
 * #17's missing sources and failed builds, on the watcher's side. #14's sink
 * opens a `missing` item when #10 reports a source gone; this module then
 * keeps the inbox in step with #10's registry on every pass:
 *
 * - A missing item closes as `resolved` once its photo's source is present
 *   again. The same bytes back at any path, after a delete and a later copy
 *   or while the watcher was stopped, rebind the photo through #10's rows, so
 *   this is the same-content close. Other bytes come back only through the
 *   curator's `bind`, after which #10 reports `replaced` and the photo's
 *   replacement item reviews them. An item the watcher closed, here or in
 *   #14's sink, whose source goes missing again opens again, whether or not
 *   anything shows the photo.
 * - A `new` item closes once a `bind` merged its photo into the missing one.
 * - A missing photograph no catalog revision and no draft series lists is
 *   withdrawn (#192): its missing item, and its new item if no one has
 *   approved it yet, close as `withdrawn`, since its file going takes
 *   nothing down and there is nothing left to place. The new item opens
 *   again once the file is back, and both once something lists the
 *   photograph while its file is still gone.
 * - A `new` item closes once its photo is archived, approved or not, and
 *   opens again once a restore brings the photograph back (#192).
 * - A `new` item approved to restore an archived photograph closes as
 *   `restored` once #10 applies the restore (#192).
 * - An `ambiguous` item closes once #10 holds its bytes in doubt no more:
 *   a `photos identity bind` or `new` applied, or the held file changed or
 *   left. #14's sink opens it again if #10 holds the same bytes again.
 * - A build #10's worker left failed, after its retry at start, gets a
 *   `processing-failure` item, unless a replacement item already carries it.
 *   It closes once the set builds, as after #14's retry, or once the photo
 *   moves on to other bytes or is retired.
 *
 * A new item approved to restore an archived photograph opens again,
 * saying why, if #10 refuses the restore (#192's review); a delivery after a
 * refusal looks at every item.
 *
 * The sink's first delivery, at the watcher's start, looks at every item
 * once, which recovers what a crash left unsettled. Each later one reads
 * the registry once and settles only the photos the pass's facts name, the
 * photos whose settle after a build failed, and the photos retired since
 * the last delivery, since an archive or a merge #10 applies names no fact
 * of its own. A delivery after a hold ended looks at every item, since an
 * ambiguous item's subject is its bytes, which no photo's items list.
 *
 * Nothing here deletes, archives, unpublishes, or writes anything outside
 * `curation/`. It reads the registry without its lock and takes only the
 * curation lock, so the lock order stays `registry` then `curation`, and it
 * looks first without the lock, so an unchanged pass writes nothing.
 */

type Logger = Pick<Console, 'log' | 'warn' | 'error'>;

const STILL_OPEN = new Set(['open', 'deferred', 'failed']);

/**
 * Failures a build item is opened for. `superseded` is the source moving on, and `undecodable` has #14's own item.
 * #196 adds the codes a set fails with for good. A transient failure stays pending while it waits for a retry, so it
 * opens nothing until it is `retries-exhausted`.
 */
const ITEM_FAILURES = new Set(['build', 'integrity', 'io-error', 'decode-error', 'unsupported-format', 'too-large', 'retries-exhausted']);

/** The watcher input of a failed build's item, in the shape of #10's fact keys. */
export function failureKeyOf(photoId: string, assetRevision: string): string {
    return `build-failed:${photoId}:${assetRevision}`;
}

/** The item for a failed build of a photo's revision. */
export function failureEventId(photoId: string, assetRevision: string): string {
    return eventIdOf(eventKey('processing-failure', { photoId, assetRevision, key: failureKeyOf(photoId, assetRevision) }));
}

function isFailureItem(event: CurationEvent): boolean {
    return event.type === 'processing-failure' && event.photoId !== null && event.assetRevision !== null
        && event.key === eventKey('processing-failure', { photoId: event.photoId, assetRevision: event.assetRevision, key: failureKeyOf(event.photoId, event.assetRevision) });
}

const isRetired = (photo: PhotoRecord) => photo.sourceHealth === 'archived' || photo.mergedInto !== undefined;
const isPresent = (photo: PhotoRecord) => !isRetired(photo) && photo.sourceHealth === 'present' && photo.source.present;
const photoOf = (registry: Registry, photoId: string | null) => (photoId !== null && Object.hasOwn(registry.photos, photoId) ? registry.photos[photoId] : undefined);

function watcherDecision(action: CurationDecision['action'], at: string, reason: string): CurationDecision {
    return { action, at, by: 'watcher', baseRevisionId: null, reason };
}

const withDecision = (event: CurationEvent, decision: CurationDecision, extra: Partial<CurationEvent>): CurationEvent => ({
    ...event,
    ...extra,
    decisions: [...event.decisions, decision],
});

/**
 * A missing item with the registry's news, or null when nothing changes:
 * resolved once the photo is present again, and open again once the source
 * of an item the watcher closed is missing again with the revision the item
 * names. #14's sink reopens one only while something shows the photo.
 */
export function missingChange(event: CurationEvent, registry: Registry, at: string): CurationEvent | null {
    if (event.type !== 'missing') return null;
    const photo = photoOf(registry, event.photoId);
    if (!photo) return null;
    if (STILL_OPEN.has(event.status) && isPresent(photo)) {
        const where = photo.source.path === event.derivedFacts.sourcePath ? 'at its path' : `at ${photo.source.path}`;
        const reason = CLOSE_REASONS.back(where, photo.source.observedRevision === event.assetRevision);
        return withDecision(event, watcherDecision('close', at, reason), { status: 'resolved' });
    }
    // Closed by the watcher: resolved here, or dismissed by #14's sink when the same bytes came back at the same path.
    const last = event.decisions.at(-1);
    const closedByWatcher = last?.by === 'watcher'
        && ((event.status === 'resolved' && last.action === 'close') || (event.status === 'dismissed' && last.action === 'dismiss'));
    // A withdrawn item was closed while the source was missing: withdrawnChanges() alone opens it again.
    const withdrawn = event.status === 'resolved' && last?.resolution === 'withdrawn';
    if (closedByWatcher && !withdrawn && photo.sourceHealth === 'missing' && photo.source.observedRevision === event.assetRevision) {
        return withDecision(event, watcherDecision('reopen', at, 'The source went missing again.'), { status: 'open' });
    }
    return null;
}

/**
 * A `new` item whose photo a `bind` merged into another, resolved, or null.
 * One approved to restore the archived photograph it was merged into (#192)
 * closes too, as `restored`.
 */
export function mergedChange(event: CurationEvent, registry: Registry, at: string): CurationEvent | null {
    if (event.type !== 'new') return null;
    const into = photoOf(registry, event.photoId)?.mergedInto;
    if (into === undefined) return null;
    const restores = event.status === 'approved' && event.decisions.findLast((decision) => decision.action === 'approve')?.restores === into;
    if (restores) return withDecision(event, { ...watcherDecision('close', at, CLOSE_REASONS.restored(into)), resolution: 'restored' }, { status: 'resolved' });
    if (!STILL_OPEN.has(event.status)) return null;
    return withDecision(event, watcherDecision('close', at, CLOSE_REASONS.merged(into)), { status: 'resolved' });
}

/**
 * #192: a `new` item the watcher closed because its photo was archived, open
 * again once a restore brings the photograph back under its old ID, so the
 * Inbox can place it again, or null.
 */
export function restoredChange(event: CurationEvent, registry: Registry, at: string): CurationEvent | null {
    if (event.type !== 'new' || watcherCloseOf(event)?.cause !== 'archived') return null;
    const photo = photoOf(registry, event.photoId);
    if (!photo || isRetired(photo)) return null;
    return withDecision(event, watcherDecision('reopen', at, REOPEN_REASONS.restored), { status: 'open' });
}

/**
 * A `new` item whose photo is archived, resolved, or null. It closes open,
 * deferred, failed, or approved, since an archived photo has nothing left to
 * judge or place: without this, the takedown's publish would leave its item
 * asking for judgment, or flagged as an approval no longer placed with advice
 * to approve it again, which #10 refuses for an archived photo. Reopening it
 * works as for any resolved item.
 */
export function archivedChange(event: CurationEvent, registry: Registry, at: string): CurationEvent | null {
    if (event.type !== 'new' || !(STILL_OPEN.has(event.status) || event.status === 'approved')) return null;
    const photo = photoOf(registry, event.photoId);
    if (photo?.sourceHealth !== 'archived' || photo.mergedInto !== undefined) return null;
    return withDecision(event, watcherDecision('close', at, CLOSE_REASONS.archived), { status: 'resolved' });
}

/**
 * An open, deferred, or failed `ambiguous` item whose bytes no hold of #10's
 * registry has any more, resolved, or null. Deferred too: once nothing is in
 * doubt, there is no question left to leave for later. A deferred
 * replacement, by contrast, stays deferred (lib/curation/candidates.ts).
 * While the same bytes are held at another path, the item stays open. A decision ends the hold, and so
 * does the held file changing or leaving. The close names the photograph
 * present on those bytes, the one at the item's path first, when there is one.
 */
export function ambiguousChange(event: CurationEvent, registry: Registry, at: string): CurationEvent | null {
    if (event.type !== 'ambiguous' || event.assetRevision === null || !STILL_OPEN.has(event.status)) return null;
    if (registry.holds.some((held) => held.assetRevision === event.assetRevision)) return null;
    const owners = Object.values(registry.photos).filter((photo) => isPresent(photo) && photo.source.observedRevision === event.assetRevision);
    const owner = owners.find((photo) => photo.source.path === event.derivedFacts.sourcePath) ?? owners.sort((a, b) => (a.photoId < b.photoId ? -1 : 1))[0];
    const reason = owner ? CLOSE_REASONS.identified(owner.photoId) : CLOSE_REASONS.unheld;
    return withDecision(event, watcherDecision('close', at, reason), { status: 'resolved' });
}

const sameFailure = (a: Candidate | undefined, b: Candidate) => a?.state === b.state && a.profileId === b.profileId && a.failure === b.failure;

/**
 * A failed build's item for `photo`'s observed revision, given what the
 * listing holds: a new one, an update, or null. `existing` is the item, if
 * there is one, and `covered` says a replacement item carries the revision.
 */
export function failureChange(photo: PhotoRecord, registry: Registry, existing: CurationEvent | null, covered: boolean, at: string, profileId: string): CurationEvent | null {
    const assetRevision = photo.source.observedRevision;
    const view = candidateOf(registry, photo.photoId, assetRevision, profileId);
    if (view.state === 'failed' && ITEM_FAILURES.has(view.failure) && !isRetired(photo) && !covered) {
        const candidate: Candidate = { state: 'failed', profileId: view.profileId, failure: view.failure, at };
        if (existing === null) {
            const key = eventKey('processing-failure', { photoId: photo.photoId, assetRevision, key: failureKeyOf(photo.photoId, assetRevision) });
            const revision = photo.revisions[assetRevision];
            return {
                schemaVersion: CURATION_SCHEMA_VERSION,
                version: 1,
                id: eventIdOf(key),
                key,
                type: 'processing-failure',
                photoId: photo.photoId,
                sourceFingerprint: fingerprintOf(assetRevision),
                assetRevision,
                observedAt: at,
                lastObservedAt: at,
                factIds: [],
                status: 'failed',
                derivedFacts: {
                    factType: 'processing-failed',
                    sourcePath: photo.source.path,
                    folder: folderOf(photo.source.path),
                    // Only #10's public tier, as #14's sink keeps it.
                    ...(revision ? { capturedDate: revision.derived.capturedDate?.value ?? null, width: revision.width, height: revision.height, sourceFormat: revision.sourceFormat } : {}),
                },
                suggestions: { series: null, placement: null },
                edits: null,
                candidate,
                decisions: [],
                reviewedAt: null,
                reviewedBy: null,
            };
        }
        if (STILL_OPEN.has(existing.status)) {
            return sameFailure(existing.candidate, candidate) ? null : { ...existing, candidate, lastObservedAt: at };
        }
        if (existing.status === 'resolved') {
            return withDecision(existing, watcherDecision('reopen', at, 'Its derivative set failed again.'), { status: 'failed', candidate, lastObservedAt: at });
        }
        return null;
    }
    if (view.state === 'ready' && existing !== null && STILL_OPEN.has(existing.status)) {
        return withDecision(existing, watcherDecision('close', at, CLOSE_REASONS.built(view.profileId)), {
            status: 'resolved',
            candidate: { state: 'ready', profileId: view.profileId, at },
        });
    }
    return null;
}

/** A failed build's item whose photo moved on to other bytes, or was retired, resolved, or null. */
export function staleFailureChange(event: CurationEvent, registry: Registry, at: string): CurationEvent | null {
    if (!isFailureItem(event) || !STILL_OPEN.has(event.status)) return null;
    const photo = photoOf(registry, event.photoId);
    if (photo && !isRetired(photo) && photo.source.observedRevision === event.assetRevision) return null;
    const reason = !photo ? CLOSE_REASONS.gone : isRetired(photo) ? CLOSE_REASONS.archived : CLOSE_REASONS.moved;
    return withDecision(event, watcherDecision('close', at, reason), { status: 'resolved' });
}

export interface SourcesOptions {
    /** Settle only these photos' items, as after a build or for a pass's facts. Otherwise every item. */
    only?: Pick<DerivativeJob, 'photoId'> | readonly string[];
    clock?: () => number;
    logger?: Logger;
    /** How long to wait for the curation lock. A busy lock throws LockTimeoutError, and nothing is written. */
    waitMs?: number;
    /** #10's current profile. Defaults to currentProfileId(). */
    profileId?: string;
    /** The registry as the caller just read it, for the first look. Under the lock it is read again. */
    registry?: Registry;
}

export interface SourcesResult {
    /** Item IDs closed as resolved. */
    resolved: string[];
    /** Item IDs opened again. */
    reopened: string[];
    /** Failed-build item IDs opened. */
    failed: string[];
    /** Failed-build item IDs whose failure changed. */
    updated: string[];
}

/** Every change the registry calls for, against one listing, which holds only `only`'s items when it is set. Pure. */
function changesFor(events: readonly CurationEvent[], registry: Registry, at: string, profileId: string, only?: readonly string[]): CurationEvent[] {
    const byId = new Map(events.map((event) => [event.id, event]));
    const changes: CurationEvent[] = [];
    for (const event of events) {
        const next = missingChange(event, registry, at) ?? mergedChange(event, registry, at) ?? archivedChange(event, registry, at) ?? restoredChange(event, registry, at)
            ?? returnedChange(event, registry, at) ?? staleFailureChange(event, registry, at) ?? ambiguousChange(event, registry, at);
        if (next) changes.push(next);
    }
    const photos = only === undefined ? Object.values(registry.photos) : only.map((photoId) => photoOf(registry, photoId)).filter((photo): photo is PhotoRecord => photo !== undefined);
    for (const photo of photos) {
        if (isRetired(photo)) continue;
        const revision = photo.source.observedRevision;
        const covered = replacementEventIds(photo.photoId, revision).some((id) => byId.has(id));
        const next = failureChange(photo, registry, byId.get(failureEventId(photo.photoId, revision)) ?? null, covered, at, profileId);
        if (next) changes.push(next);
    }
    return changes;
}

/**
 * Whether an item's photograph is still missing, so whether it is listed decides if the item stays open: a missing
 * item's at the revision it names, a new item's at any.
 */
const stillMissing = (event: CurationEvent, registry: Registry) => {
    const photo = photoOf(registry, event.photoId);
    if (photo === undefined || isRetired(photo) || photo.sourceHealth !== 'missing') return false;
    return event.type === 'new' || photo.source.observedRevision === event.assetRevision;
};

/** #192: a new photograph's item withdrawn while its file was gone, open again once the file is back, or null. */
export function returnedChange(event: CurationEvent, registry: Registry, at: string): CurationEvent | null {
    if (event.type !== 'new' || watcherCloseOf(event)?.cause !== 'withdrawn') return null;
    const photo = photoOf(registry, event.photoId);
    if (!photo || !isPresent(photo)) return null;
    return withDecision(event, watcherDecision('reopen', at, 'The file is back, so the photograph needs judgment again.'), { status: 'open' });
}

/**
 * What #192's withdrawn and refused-restore rules read beyond the registry and
 * the items, read once without the curation lock (#192's review), and only when
 * there is an item to look at: the photographs a catalog revision, a
 * candidate, or a draft series lists (null when references() can't tell),
 * those whose photo record holds owner copy, those a bind waits for, and
 * what became of each pending restore.
 */
interface Outside {
    listed: Set<string> | null;
    /** The photographs withdrawnChanges() may judge: those the scan looked at. */
    checked: Set<string>;
    owned: Set<string>;
    bound: Set<string>;
    restores: Map<string, DecisionState>;
}

const isOpen = (event: CurationEvent) => event.status === 'open';
const isWithdrawn = (event: CurationEvent) => watcherCloseOf(event)?.cause === 'withdrawn';
/** Items the withdrawn rule looks at: an open missing or new item, or a withdrawn one, whose photograph's file is still gone. */
const withdrawable = (events: readonly CurationEvent[], registry: Registry, skip: ReadonlySet<string>) =>
    events.filter((event) => (event.type === 'missing' || event.type === 'new') && !skip.has(event.id) && (isOpen(event) || isWithdrawn(event)) && stillMissing(event, registry));
/** A new item approved to restore an archived photograph, with that approval, while its photograph isn't merged yet. */
function restoreOf(event: CurationEvent, registry: Registry): CurationDecision | null {
    if (event.type !== 'new' || event.status !== 'approved') return null;
    const approve = event.decisions.findLast((decision) => decision.action === 'approve');
    if (approve?.restores === undefined || approve.identityDecisionId === undefined) return null;
    return photoOf(registry, event.photoId)?.mergedInto === undefined ? approve : null;
}

async function readOutside(root: string, events: readonly CurationEvent[], registry: Registry, skip: ReadonlySet<string>): Promise<Outside> {
    const outside: Outside = { listed: null, checked: new Set(), owned: new Set(), bound: new Set(), restores: new Map() };
    const looked = withdrawable(events, registry, skip);
    if (looked.length > 0) {
        try {
            outside.listed = new Set((await references(root)).filter((entry) => entry.source !== 'working-layer-photo').map((entry) => entry.photoId));
        } catch (error) {
            if (!(error instanceof ReferenceScanError)) throw error;
        }
        for (const photoId of new Set(looked.map((event) => event.photoId as string))) {
            // A record that can't be read might hold copy, so it counts as owned, and nothing withdraws on a guess.
            const record = await readAuthoredRecord(root, 'photo', photoId).catch(() => undefined);
            if (record === undefined || (record !== null && ownerCopyOf(record).length > 0)) outside.owned.add(photoId);
            if (looked.some((event) => event.type === 'missing' && event.photoId === photoId)) {
                const bind = await pendingBindOf(root, photoId).catch(() => ({ decisionId: 'unreadable', path: '' }));
                if (bind !== null) outside.bound.add(photoId);
            }
            outside.checked.add(photoId);
        }
    }
    for (const event of events) {
        const approve = skip.has(event.id) ? null : restoreOf(event, registry);
        if (approve?.identityDecisionId) outside.restores.set(approve.identityDecisionId, await decisionState(root, approve.identityDecisionId).catch((): DecisionState => ({ state: 'pending' })));
    }
    return outside;
}

/**
 * #17: a photograph whose file is gone and that no catalog revision,
 * candidate, or draft series lists, and whose photo record holds no owner
 * copy, is withdrawn: its open missing item and its open new item close as
 * `withdrawn`, and withdrawn ones open again once one lists it. A deferred
 * item is the curator's and stays (#192's review). So does a missing item a bind
 * waits for, and the items of a photograph whose failed build still asks for
 * judgment, which `curation archive` settles. A scan that can't tell
 * changes nothing, so a damaged file never closes an item.
 */
function withdrawnChanges(events: readonly CurationEvent[], registry: Registry, at: string, skip: ReadonlySet<string>, outside: Outside): CurationEvent[] {
    if (outside.listed === null) return [];
    const changes: CurationEvent[] = [];
    for (const event of withdrawable(events, registry, skip)) {
        const photoId = event.photoId as string;
        if (!outside.checked.has(photoId)) continue;
        const listed = outside.listed.has(photoId) || outside.owned.has(photoId);
        const failing = events.some((other) => other.type === 'processing-failure' && other.photoId === photoId && (other.status === 'open' || other.status === 'failed'));
        const waiting = event.type === 'missing' && outside.bound.has(photoId);
        if (isOpen(event) && !listed && !failing && !waiting) {
            changes.push(withDecision(event, { ...watcherDecision('close', at, CLOSE_REASONS.withdrawn), resolution: 'withdrawn' }, { status: 'resolved' }));
        } else if (isWithdrawn(event) && listed) {
            changes.push(withDecision(event, watcherDecision('reopen', at, 'A catalog revision, a draft series, or the copy on its photo record lists the photograph again, and its source is still missing.'), { status: 'open' }));
        }
    }
    return changes;
}

/**
 * #192's review: a new item approved to restore an archived photograph whose
 * restore the watcher refused, as when the file moved first, a second
 * duplicate's restore went first, or a v1.7.x rollback didn't know the
 * decision, opens again for judgment, saying why, so the owner's decision is
 * never dropped silently.
 */
function refusedRestoreChanges(events: readonly CurationEvent[], registry: Registry, at: string, skip: ReadonlySet<string>, outside: Outside): CurationEvent[] {
    const changes: CurationEvent[] = [];
    for (const event of events) {
        const approve = skip.has(event.id) ? null : restoreOf(event, registry);
        if (!approve?.identityDecisionId) continue;
        const found = outside.restores.get(approve.identityDecisionId);
        if (found === undefined || found.state === 'pending' || found.state === 'applied') continue;
        const why = found.state === 'rejected' ? found.reason : `the decision ${approve.identityDecisionId} can't be found or read`;
        const reason = `The watcher refused the restore of ${approve.restores}: ${why}. Nothing changed: ${approve.restores} stays archived. Approve it again, or dismiss it.`;
        changes.push(withDecision(event, watcherDecision('reopen', at, reason), { status: 'open' }));
    }
    return changes;
}

/** Every change for one listing: the registry's, then what #192's rules call for on the items those leave alone. */
function allChangesFor(events: readonly CurationEvent[], registry: Registry, at: string, profileId: string, only: readonly string[] | undefined, outside: Outside): CurationEvent[] {
    const changes = changesFor(events, registry, at, profileId, only);
    const changed = new Set(changes.map((event) => event.id));
    return [...changes, ...withdrawnChanges(events, registry, at, changed, outside), ...refusedRestoreChanges(events, registry, at, changed, outside)];
}

/** The pure changes, and what #192's rules read outside the lock for the items those leave alone. */
async function outsideFor(root: string, events: readonly CurationEvent[], registry: Registry, at: string, profileId: string, only?: readonly string[]): Promise<Outside> {
    const changed = new Set(changesFor(events, registry, at, profileId, only).map((event) => event.id));
    return readOutside(root, events, registry, changed);
}

/** The items this module settles for one photo: per revision, its missing, new, and failed-build items, and the observed revision's replacement items. */
function itemIdsOf(photo: PhotoRecord): string[] {
    const { photoId } = photo;
    const perRevision = Object.keys(photo.revisions).flatMap((assetRevision) => [
        eventIdOf(eventKey('missing', { photoId, assetRevision, key: `missing:${photoId}:${assetRevision}` })),
        eventIdOf(eventKey('new', { photoId, assetRevision, key: `new:${photoId}:${assetRevision}` })),
        failureEventId(photoId, assetRevision),
    ]);
    return [...perRevision, failureEventId(photoId, photo.source.observedRevision), ...replacementEventIds(photoId, photo.source.observedRevision)];
}

/** The items `only`'s photos could need, read one by one, or every item. Damaged ones are left out, as #14's sink leaves them. */
async function eventsFor(root: string, registry: Registry, only: readonly string[] | undefined): Promise<CurationEvent[]> {
    if (only === undefined) return (await listEvents(root)).events;
    const ids = new Set(only.flatMap((photoId) => {
        const photo = photoOf(registry, photoId);
        return photo ? itemIdsOf(photo) : [];
    }));
    const found: CurationEvent[] = [];
    for (const id of ids) {
        const event = await readUsableEvent(root, id);
        if (event) found.push(event);
    }
    return found;
}

/**
 * Bring missing and failed-build items in step with #10's registry. It looks
 * without the curation lock and takes it only when an item needs a write.
 * Under the lock it reads the registry and the items again and writes each
 * with compare-and-swap, a new item only if none exists. A damaged item is
 * skipped, as #14's sink skips one. I/O errors and a busy lock are thrown.
 */
export async function settleSources(root: string, options: SourcesOptions = {}): Promise<SourcesResult> {
    const { clock = Date.now, logger = console, waitMs = SINK_WAIT_MS } = options;
    const profileId = options.profileId ?? currentProfileId();
    const only = options.only === undefined ? undefined : 'photoId' in options.only ? [options.only.photoId] : [...new Set(options.only as readonly string[])];
    const result: SourcesResult = { resolved: [], reopened: [], failed: [], updated: [] };
    if (only !== undefined && only.length === 0) return result;
    const at = () => new Date(clock()).toISOString();

    const looked = options.registry ?? await readRegistry(root);
    const first = await eventsFor(root, looked, only);
    // Read once, without the curation lock: the catalog scan and the decision folders are the costly reads.
    const outside = await outsideFor(root, first, looked, at(), profileId, only);
    const due = allChangesFor(first, looked, at(), profileId, only, outside);
    if (due.length === 0) return result;

    await withCurationLock(root, { waitMs }, async (hold) => {
        const registry = await readRegistry(root);
        const current = await eventsFor(root, registry, only);
        const byId = new Map(current.map((event) => [event.id, event]));
        const wanted = new Set(due.map((event) => event.id));
        for (const next of allChangesFor(current, registry, at(), profileId, only, outside)) {
            if (!wanted.has(next.id)) continue;
            const before = byId.get(next.id) ?? null;
            hold.signal.throwIfAborted();
            try {
                await writeEvent(root, next, before?.version ?? 0, hold);
            } catch (error) {
                // Only a writer past its lease gets between the read and the write. The next pass looks again.
                if (error instanceof EventMovedError) continue;
                if (error instanceof InvalidEventError || (error instanceof EventUnusableError && error.problem.reason !== 'unreadable')) {
                    logger.error(`[curation] Could not update ${next.id}: ${error.message}`);
                    continue;
                }
                throw error;
            }
            if (before === null) result.failed.push(next.id);
            else if (next.status === 'resolved' && before.status !== 'resolved') result.resolved.push(next.id);
            else if (next.status !== before.status) result.reopened.push(next.id);
            else result.updated.push(next.id);
        }
    });
    const total = result.resolved.length + result.reopened.length + result.failed.length + result.updated.length;
    if (total > 0) {
        logger.log(`[curation] Sources: ${result.resolved.length} resolved, ${result.reopened.length} reopened, ${result.failed.length} failed builds opened, ${result.updated.length} updated.`);
    }
    return result;
}

export interface SourcesSinkOptions extends Omit<SourcesOptions, 'only' | 'registry'> {
    /** Defaults to the data root at each delivery. */
    root?: string;
    /**
     * The photos whose settle after a build failed, shared between the sink
     * and recordingFailuresAfterBuild(), as 17-1's candidate sink shares its
     * own. The sink settles them on its next delivery.
     */
    owed?: OwedSettles;
}

function readyRoot(root: string | undefined): string {
    const status = dataRootStatus({ versioned: true, ...(root === undefined ? {} : { root }) });
    if (status.state !== 'ready' || status.root === null) throw new Error(`The data root is ${status.state}, so the curation inbox can't be written.`);
    return status.root;
}

/** The photos a pass's facts name, each once. A fact without a well-formed photo ID is left out. */
export function namedPhotos(facts: readonly IdentityFact[]): string[] {
    return [...new Set(facts.flatMap((fact) => (typeof fact.photoId === 'string' && PHOTO_ID_RE.test(fact.photoId) ? [fact.photoId] : [])))];
}

/** The decisions #10 has refused so far, by file name. A new one may be a restore whose item opens again (#192's review). */
async function rejectedIn(root: string): Promise<Set<string>> {
    try {
        return new Set(await fs.promises.readdir(path.join(/*turbopackIgnore: true*/ identityPaths(root).decisions, 'rejected')));
    } catch {
        return new Set();
    }
}

const retiredIn = (registry: Registry) => new Set(Object.values(registry.photos).filter(isRetired).map((photo) => photo.photoId));
const heldIn = (registry: Registry) => new Set(registry.holds.map((held) => `${held.assetRevision}|${held.path}`));
/** Whether a delivered `ambiguous` fact's bytes are held by no hold now: one that started and ended between deliveries. */
const unheldFact = (facts: readonly IdentityFact[], registry: Registry) => facts.some((fact) => fact.type === 'ambiguous' && !registry.holds.some((held) => held.assetRevision === fact.assetRevision));

/**
 * A fact sink that runs after #14's sink has opened the pass's items. Its
 * first delivery settles every item, which recovers what a crash left
 * unsettled. Each later one reads the registry once and settles only the
 * photos the facts name, those `owed` holds, whose settle after a build
 * failed, and those retired since the last delivery that succeeded, since
 * #10 applies an archive, or retires a merged photo, without a fact for it.
 * One after a hold ended settles every item, as the first does, so the
 * ambiguous item it held closes: a hold this sink saw last time and doesn't
 * now, or the bytes of a delivered `ambiguous` fact that no hold has, as
 * when the hold started and ended between two of this sink's deliveries. The pass delivers its pending facts until every sink has them, so a
 * delivery that failed names them again, and an owed photo stays owed until
 * a delivery settles it. Like #14's sink, an I/O or lock error fails the
 * delivery.
 */
export function createSourcesSink(options: SourcesSinkOptions = {}): FactSink {
    const { root, owed, ...rest } = options;
    let retired: Set<string> | null = null;
    let held: Set<string> | null = null;
    let refused: Set<string> | null = null;
    return async (facts) => {
        const at = readyRoot(root);
        const registry = await readRegistry(at);
        const now = retiredIn(registry);
        const holding = heldIn(registry);
        const rejected = await rejectedIn(at);
        const known = retired;
        const ended = held === null || [...held].some((hold) => !holding.has(hold)) || unheldFact(facts, registry);
        // A refusal names no fact, and a refused restore's item is the duplicate's, which no fact may name either.
        const newlyRefused = refused === null || [...rejected].some((name) => !refused?.has(name));
        const taken = owed?.take();
        if (known === null || ended || newlyRefused) await settleSources(at, { ...rest, registry });
        else {
            const owedPhotos = (taken?.refs ?? []).map((ref) => ref.photoId);
            await settleSources(at, { ...rest, registry, only: [...namedPhotos(facts), ...owedPhotos, ...[...now].filter((photoId) => !known.has(photoId))] });
        }
        taken?.settled();
        retired = now;
        held = holding;
        refused = rejected;
    };
}

/**
 * `build`, then settle the built photo's failed-build item, for #10's
 * worker, so a failure that stays shows without waiting for the next pass.
 * A build that throws settles nothing, and a settle that fails is logged and
 * added to `owed`, so the sources sink settles it on its next delivery, the
 * next pass's. When the process ends first, as `--once` can, or
 * with no `owed`, the watcher's next start does, since its first delivery
 * looks at every item. Neither ever
 * changes the build's outcome.
 */
export function recordingFailuresAfterBuild(build: BuildFunction, options: Omit<SourcesSinkOptions, 'root'> = {}): BuildFunction {
    const { logger = console, owed, ...settleOptions } = options;
    return async (job: DerivativeJob, buildOptions: BuildOptions) => {
        const outcome = await build(job, buildOptions);
        if (outcome.status !== 'ready' && outcome.status !== 'failed') return outcome;
        try {
            await settleSources(readyRoot(buildOptions.root), { ...settleOptions, logger, only: job });
        } catch (error) {
            owed?.add(job);
            const when = owed ? "the next pass settles it, or the watcher's next start if this process ends first, as --once can" : "the watcher's next start settles it";
            logger.warn(`[curation] Could not record the build of ${job.photoId} ${job.assetRevision} in the inbox yet; ${when}: ${error instanceof Error ? error.message : String(error)}`);
        }
        return outcome;
    };
}
