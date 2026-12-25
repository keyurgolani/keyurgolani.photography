import { isDeletedSeries } from '../catalog/deleted-series';
import { readActivePointer, readAuthoredRecord, readAuthoredSeries } from '../catalog/working-layer';
import type { AuthoredPhoto } from '../catalog/types';
import { heartbeatStale, watcherHeartbeatAge } from '../identity/heartbeat';
import { currentProfileId } from '../identity/profile';
import { readRegistry } from '../identity/registry';
import { keyOf } from '../identity/scan';
import type { ProfileEntry, Registry } from '../identity/types';
import { configuredLibraryRoot, dataRootStatus } from '../storage/config';
import { decisionState, pendingAnswerAt, pendingArchiveOf, pendingBindOf, pendingMergeOf } from './binds';
import { candidateOf } from './candidates';
import { inFolders, inInboxOrder } from './capture-order';
import { printable, scrub } from './commands';
import { cannotBeRead, damagedTwins, movedOn } from './damaged';
import { backAtItsPath, closeCauseOf, EVENT_ID_RE, FAILURE_TEXT, identifiedAs, needsJudgment, waitingReason, type CurationEvent } from './events';
import { photoHolderEntries, type ReferenceCache } from './holders';
import {
    bindWaitingText,
    CONFIRM_UNAVAILABLE,
    DAMAGED_FILE,
    fileParts,
    humanDate,
    itemName,
    itemTitle,
    MATCH_NOTE,
    matchAnswer,
    MISSING_HINT,
    replacementHint,
    seriesName,
    settledMissingTitle,
    shortIdOf,
    SUPERSEDED_TITLE,
    unseenByVisitors,
    type CopyOf,
    type HolderRef,
    type NamedPhoto,
    type InboxDetail,
    type InboxItem,
    type InboxLibrary,
    type InboxSummary,
    type InboxView,
    type InboxWatcher,
    type BindWaiting,
    type ItemGroup,
    type ReplacementDraft,
    type ResolvedCause,
    type GoneSeries,
    type SeriesOption,
} from './inbox-view';
import { cursorIssued, readArrivals } from './arrivals';
import { ANY_QUERY, matchesQuery, type InboxQuery } from './inbox-list';
import type { InboxPictures } from './inbox-watch';
import { heldMissingIds, LIBRARY_EVENT_ID, libraryCauseText, libraryOpen } from './library';
import { readDraftPlan } from './pins';
import { placedItems } from './placement';
import { listEvents, readEvent } from './repository';
import { pageWording } from './inbox-form';
import { bindSuggestions, linkedNewItems, matchRefusal } from './resolutions';
import { seriesName as seriesTitle } from './series-view';
import { currentEdits, outdatedWords, recordWords } from './words';

/**
 * Reads the inbox for the curator's page (#14's 14-3): every event, grouped
 * as the page lists them, and the one the URL selects in full. It writes
 * nothing and takes no lock, and what it returns names no host path, only
 * library-relative source paths and IDs. Only app/curation/ loads it, behind
 * requireCurator(), and lib/curation/__tests__/boundary.test.ts holds every
 * public route away from it.
 */

/** The curator-only URL of a derivative set's w800 WebP. app/api/curation/media serves it. */
export function curatorPreviewUrl(photoId: string, assetRevision: string, profileId: string): string {
    return `/api/curation/media/${photoId}/${assetRevision}/${profileId}/w800.webp`;
}

/** The same route's smallest WebP, w400, for a list row's thumbnail. Never the original. */
export function curatorThumbnailUrl(photoId: string, assetRevision: string, profileId: string): string {
    return `/api/curation/media/${photoId}/${assetRevision}/${profileId}/w400.webp`;
}

/** A photograph's name on the page: its title, or its file's name. Never its ID. */
export function photoName(photo: Pick<AuthoredPhoto, 'title'> | null | undefined, registry: Registry | null, photoId: string): string {
    const title = photo?.title?.trim();
    if (title) return title;
    const source = registry?.photos[photoId]?.source.path;
    return source ? fileParts(source).name : 'A photograph';
}

/** The w400 thumbnail of the set a photograph pins, from the curator-only route, or null while none is ready. */
export function photoThumbnail(registry: Registry | null, photoId: string, assetRevision: string | undefined): string | null {
    const known = registry?.photos[photoId];
    const revision = assetRevision ?? known?.source.observedRevision;
    if (!known || revision === undefined) return null;
    const profiles = known.revisions[revision]?.profiles ?? {};
    const profileId = profiles[currentProfileId()]?.state === 'ready' ? currentProfileId() : Object.entries(profiles).find(([, entry]) => entry.state === 'ready')?.[0];
    return profileId === undefined ? null : curatorThumbnailUrl(photoId, revision, profileId);
}

/** Where an item sits, the way `curation list` counts it, from D6's shared placement lookup (lib/curation/placement.ts). */
function groupOf(event: CurationEvent, waiting: string | null, placed: boolean, unplaced: boolean): ItemGroup {
    if (unplaced) return 'unplaced';
    if (event.status === 'approved' || event.status === 'dismissed' || event.status === 'resolved') return 'settled';
    if (placed) return 'placed';
    if (event.status === 'deferred') return 'deferred';
    return needsJudgment(event, waiting, placed) ? 'judgment' : 'waiting';
}

const GROUP_ORDER: Record<ItemGroup, number> = { judgment: 0, unplaced: 1, waiting: 2, deferred: 3, placed: 5, settled: 6 };
/** Approved photographs in no series come after what's left to decide, and those left out on purpose with what's done. Items the open library item holds come after all there is to decide or look at again, and before what's done. */
const orderOf = (item: InboxItem): number => (item.held ? 4 : item.leftOut ? 5.5 : item.group === 'settled' && item.noSeries ? 3.5 : GROUP_ORDER[item.group]);

/** What's left to decide stands by folder (inFolders()), since a folder is what's decided together. The rest keep the inbox's own order. */
const byFolder = (item: InboxItem): boolean => !item.held && (item.group === 'judgment' || item.group === 'deferred');

function itemOf(event: CurationEvent, registry: Registry | null, waiting: string | null, placed: string | null, reopened: string | null, unplaced: string | null, held: boolean, noSeries: boolean, leftOut: boolean): InboxItem {
    const thumbnailUrl = thumbnailOf(event, registry);
    return {
        id: event.id,
        version: event.version,
        type: event.type,
        status: event.status,
        group: groupOf(event, waiting, placed !== null, unplaced !== null),
        title: unplaced !== null
            ? 'Approved, no longer placed'
            : ((event.type === 'missing' ? settledMissingTitle(event.status, fileBackOf(event, registry) ? { kind: 'same-file' } : resolvedCauseOf(event, registry)) : null) ?? (supersededBy(event, registry) ? SUPERSEDED_TITLE : itemTitle(event.type, waiting !== null))),
        photoId: event.photoId,
        shortId: shortIdOf(event.photoId),
        sourcePath: printable(event.derivedFacts.sourcePath),
        thumbnailUrl,
        ...(thumbnailUrl === null && pictureOnItsWay(event, registry) ? { making: true } : {}),
        waiting,
        placedBy: placed ?? reopened,
        unplacedSeries: unplaced,
        observedAt: event.observedAt,
        // A saved series, not a saved "Leave unassigned", which Leave unassigned keeps.
        seriesChosen: typeof event.edits?.seriesId === 'string',
        held,
        ...(noSeries ? { noSeries } : {}),
        ...(leftOut ? { leftOut } : {}),
    };
}

/**
 * #17: what closed a resolved item, from the watcher's last close (CLOSE_REASONS). A missing item whose source came
 * back with other bytes was bound when a bind sits between its last opening and the close. A missing item the
 * watcher dismissed because the same bytes came back at its path (SAME_BYTES_BACK) is `same-file` too. Null for any
 * other status, and for a close the page doesn't know.
 */
function resolvedCauseOf(event: CurationEvent, registry: Registry | null): ResolvedCause | null {
    if (backAtItsPath(event)) return { kind: 'same-file' };
    if (event.status !== 'resolved') return null;
    const at = event.decisions.findLastIndex((decision) => decision.action === 'close');
    const close = event.decisions[at];
    if (close === undefined || close.by !== 'watcher' || close.reason === undefined) return null;
    const cause = closeCauseOf(close.reason);
    if (cause === 'other-bytes') {
        const before = event.decisions.slice(0, at);
        const opened = before.findLastIndex((decision) => decision.action === 'reopen');
        return { kind: before.slice(opened + 1).some((decision) => decision.action === 'bind') ? 'bound' : 'other-bytes' };
    }
    if (cause === 'merged') {
        const into = event.photoId === null ? undefined : registry?.photos[event.photoId]?.mergedInto;
        const intoPath = into === undefined ? undefined : registry?.photos[into]?.source.path;
        return { kind: 'merged', into: intoPath === undefined ? null : printable(intoPath) };
    }
    return cause === null ? null : { kind: cause };
}

/**
 * #17: a bind waiting for the watcher that involves the item's photograph: one that merges a new photograph's open
 * item, or one that gives a missing item's photograph a file. Null when none waits, and when a decision file can't be
 * read: the page then claims nothing, and approve still refuses under the lock.
 */
async function bindWaitingOf(root: string, event: CurationEvent, registry: Registry | null): Promise<BindWaiting | null> {
    if (event.photoId === null || !(event.status === 'open' || event.status === 'deferred')) return null;
    try {
        if (event.type === 'new') {
            const merge = await pendingMergeOf(root, event.photoId);
            if (merge === null) return null;
            const intoPath = registry?.photos[merge.into]?.source.path;
            return { kind: 'merge', into: intoPath === undefined ? null : printable(intoPath) };
        }
        if (event.type === 'missing') {
            const bind = await pendingBindOf(root, event.photoId);
            return bind === null ? null : { kind: 'bind', path: printable(bind.path) };
        }
    } catch {
        return null;
    }
    return null;
}

/** Where a photograph's file stands, as the registry has it. */
const HEALTH: Record<Registry['photos'][string]['sourceHealth'], string> = { present: 'In the library', missing: 'Missing from the library', ambiguous: 'Matches more than one photograph', archived: 'Archived' };

function identityText(event: CurationEvent, registry: Registry | null): string {
    // The photo ID itself shows once, at the top of the item, so this says only what the registry knows of it.
    if (event.photoId === null) return 'None yet. This file has no photo ID.';
    const photo = registry?.photos[event.photoId];
    if (!photo) return 'The watcher no longer holds its photo ID.';
    const parts = [HEALTH[photo.sourceHealth]];
    if (photo.mergedInto) parts.push(`merged into ${photo.mergedInto}`);
    if (photo.duplicateOf) parts.push(`a copy of ${photo.duplicateOf}`);
    if (event.assetRevision !== null && photo.source.observedRevision !== event.assetRevision) parts.push(`its file is now version ${photo.source.observedRevision}`);
    return parts.join(', ');
}

/** The profile of the item's ready derivative set, the current profile first, or null when none is ready. */
function readyProfile(event: CurationEvent, registry: Registry | null): string | null {
    if (event.photoId === null || event.assetRevision === null) return null;
    const revision = registry?.photos[event.photoId]?.revisions[event.assetRevision];
    if (!revision) return null;
    const profileId = currentProfileId();
    if (revision.profiles[profileId]?.state === 'ready') return profileId;
    return Object.entries(revision.profiles).find(([, entry]) => entry.state === 'ready')?.[0] ?? null;
}

/** The w400 thumbnail of the item's own ready set, or null when none is ready. */
function thumbnailOf(event: CurationEvent, registry: Registry | null): string | null {
    const ready = readyProfile(event, registry);
    return ready && event.photoId && event.assetRevision ? curatorThumbnailUrl(event.photoId, event.assetRevision, ready) : null;
}

/** Whether the watcher is still making the set of the file the item is about, which its photograph still has. */
function pictureOnItsWay(event: CurationEvent, registry: Registry | null): boolean {
    if (registry === null || event.photoId === null || event.assetRevision === null || movedOn(event, registry) || cannotBeRead(registry, event.photoId, event.assetRevision)) return false;
    return registry.photos[event.photoId]?.sourceHealth === 'present' && candidateOf(registry, event.photoId, event.assetRevision).state === 'pending';
}

/** Each profile's state, and how many tries a failed one took. A build's error text may name a host path, so it never shows. */
/**
 * #17: a replacement whose set the writer refused because the source moved on, while the source still holds other
 * bytes. The watcher closes an open one; one left in draft stays, and reads as superseded, not failed, as
 * `photos status` counts it (lib/curation/alerts.ts).
 */
function supersededBy(event: CurationEvent, registry: Registry | null): boolean {
    if (event.type !== 'replacement' || event.candidate?.state !== 'failed' || event.candidate.failure !== 'superseded' || event.photoId === null) return false;
    const photo = registry?.photos[event.photoId];
    return photo !== undefined && photo.source.observedRevision !== event.assetRevision;
}

/** How a profile's entry reads: a refusal because the source moved on is no build failure (#17). */
const entryText = (id: string, entry: ProfileEntry) => entry.state === 'failed' && entry.error === 'source-superseded'
    ? `${id} superseded by a newer file`
    : `${id} ${entry.state}${entry.state === 'failed' ? ` after ${entry.attempts} attempt${entry.attempts === 1 ? '' : 's'}` : ''}`;

function derivativeText(event: CurationEvent, registry: Registry | null): { text: string; ready: string | null } {
    if (event.photoId === null || event.assetRevision === null) return { text: 'None. Nothing was made from it.', ready: null };
    const revision = registry?.photos[event.photoId]?.revisions[event.assetRevision];
    const profiles = revision ? Object.entries(revision.profiles) : [];
    if (profiles.length === 0) return { text: 'None made yet.', ready: null };
    const ready = readyProfile(event, registry);
    const text = profiles.map(([id, entry]) => entryText(id, entry)).join(', ');
    return { text, ready };
}

function factsOf(event: CurationEvent): InboxDetail['facts'] {
    const facts = event.derivedFacts;
    const rows: InboxDetail['facts'] = [];
    if (facts.capturedDate) rows.push({ label: 'Capture date', value: humanDate(facts.capturedDate) ?? facts.capturedDate, dateTime: facts.capturedDate });
    else if (facts.capturedDate === null) rows.push({ label: 'Capture date', value: 'None in the file' });
    if (facts.width && facts.height) rows.push({ label: 'Size', value: `${facts.width} x ${facts.height}` });
    if (facts.sourceFormat) rows.push({ label: 'Format', value: facts.sourceFormat });
    if (facts.folder) rows.push({ label: 'Folder', value: printable(facts.folder) });
    if (facts.duplicateOf) rows.push({ label: 'Same file as', value: facts.duplicateOf });
    // A6's library item (#14, A8): what the watcher found, in words that name no path.
    if (event.type === 'library-unavailable') {
        const cause = libraryCauseText(facts.library);
        rows.push({ label: 'Cause', value: `${cause[0].toUpperCase()}${cause.slice(1)}` });
    }
    return rows;
}

/** Evidence names a series by ID with its title after it, which would read as the title twice. */
const TWICE = /\b(\S.*) \(\1\)/;

/** A line that names series by ID, as a suggestion's evidence does, with their titles instead. */
const titled = (text: string, series: readonly SeriesOption[]) =>
    text.replace(/\bser_[a-z0-9][a-z0-9_-]*/g, (id) => seriesName(series, id)).replace(TWICE, '$1');

/** What a decision did, by title and file name. The records it wrote, and any identity decision, are `curation show`'s, by ID. */
function decisionDetail(decision: CurationEvent['decisions'][number], series: readonly SeriesOption[], registry: Registry | null): string {
    const parts: string[] = [];
    if (decision.seriesId === null) parts.push('left unassigned');
    else if (decision.seriesId !== undefined) parts.push(seriesName(series, decision.seriesId));
    if (decision.placement) parts.push(typeof decision.placement === 'string' ? `at the ${decision.placement}` : `after ${photoName(null, registry, decision.placement.after)}`);
    if (decision.reason) parts.push(`"${printable(decision.reason)}"`);
    return parts.join(', ');
}

/**
 * #118: why an open replacement can't be confirmed now, by what confirmReplacement() checks first: the photograph
 * still on these bytes, and their set ready. Null when it can be, or the item isn't an open replacement. The writer
 * checks again under the lock, and detailOf() adds a photograph with no photo record once it has read the record.
 */
function confirmBlock(event: CurationEvent, registry: Registry | null): string | null {
    if (event.type !== 'replacement' || !(event.status === 'open' || event.status === 'deferred' || event.status === 'failed')) return null;
    if (event.photoId === null || event.assetRevision === null) return CONFIRM_UNAVAILABLE.changed;
    if (registry === null) return CONFIRM_UNAVAILABLE.unknown;
    const photo = Object.hasOwn(registry.photos, event.photoId) ? registry.photos[event.photoId] : undefined;
    if (!photo || photo.mergedInto || photo.sourceHealth !== 'present' || photo.source.observedRevision !== event.assetRevision) return CONFIRM_UNAVAILABLE.changed;
    const candidate = candidateOf(registry, event.photoId, event.assetRevision);
    if (candidate.state === 'pending') return CONFIRM_UNAVAILABLE.building;
    if (candidate.state === 'failed') return CONFIRM_UNAVAILABLE.failed;
    return candidate.state === 'ready' ? null : CONFIRM_UNAVAILABLE.changed;
}

/** Whether an archived missing item's photograph has its file in the library now, as when it came back before the watcher's pass, or a Restore did. */
function fileBackOf(event: CurationEvent, registry: Registry | null): boolean {
    if (event.type !== 'missing' || event.status !== 'approved' || event.photoId === null || !registry || !Object.hasOwn(registry.photos, event.photoId)) return false;
    const photo = registry.photos[event.photoId];
    return photo.sourceHealth === 'present' && photo.source.present && !photo.mergedInto;
}

/**
 * #118: whether a missing item's photograph can still be bound or archived, as bindReplacement() and
 * archiveMissing() check it first: the registry still holds it, unmerged, and its source is still missing. A
 * source back, which the watcher closes the item for, can't be either. Bind also needs it not archived yet.
 */
function missingSettles(event: CurationEvent, registry: Registry | null): { bind: boolean; archive: boolean; back: boolean } {
    const none = { bind: false, archive: false, back: false };
    if (event.type !== 'missing' || event.photoId === null || registry === null || !(event.status === 'open' || event.status === 'deferred' || event.status === 'failed')) return none;
    const photo = Object.hasOwn(registry.photos, event.photoId) ? registry.photos[event.photoId] : undefined;
    if (!photo || photo.mergedInto) return none;
    if (photo.sourceHealth === 'present' && photo.source.present) return { ...none, back: true };
    return { bind: photo.sourceHealth !== 'archived', archive: true, back: false };
}

/**
 * Which of 14-1's and #17's actions would get past their state and type checks. The
 * action checks again, under the lock. A missing photograph that something
 * still shows can't be dismissed either, and one a bind waits for can't be bound
 * or archived (detailOf() decides those once it knows the references and the bind).
 */
function abilities(event: CurationEvent, registry: Registry | null): InboxDetail['can'] {
    const open = event.status === 'open' || event.status === 'deferred' || event.status === 'failed';
    const failure = event.derivedFacts.failure;
    const revision = event.photoId !== null && event.assetRevision !== null ? registry?.photos[event.photoId]?.revisions[event.assetRevision] : undefined;
    const failedBuild = revision !== undefined && Object.values(revision.profiles).some((profile) => profile.state === 'failed');
    const merged = event.photoId !== null && registry?.photos[event.photoId]?.mergedInto !== undefined;
    const settles = missingSettles(event, registry);
    return {
        approve: event.type === 'new' && (event.status === 'open' || event.status === 'deferred') && !cannotBeRead(registry, event.photoId, event.assetRevision),
        edit: open,
        defer: event.status === 'open' || event.status === 'failed',
        dismiss: open,
        // As retryEvent() decides: an identified photograph still on a file that couldn't be decoded, or whose build failed.
        retry: open && !movedOn(event, registry) && event.photoId !== null && event.assetRevision !== null && failure !== 'unsupported-format' && failure !== 'digest-collision' && (failure === 'undecodable' || failedBuild),
        // As reopenEvent() decides, which takes #17's resolved items back too, but not a missing item the watcher
        // resolved, or dismissed because the same bytes came back at its path: its source is present again, so
        // reopened it would read as missing and unresolved until the watcher's next start. Nor a new item whose photo
        // a bind merged, whose approve can only be refused, nor an archived item whose file is back. `curation reopen` takes them all.
        reopen: event.status === 'deferred' || (event.status === 'dismissed' && !backAtItsPath(event)) || (event.status === 'approved' && !fileBackOf(event, registry)) || (event.status === 'resolved' && event.type !== 'missing' && !merged),
        // #118: as confirmReplacement(), bindReplacement() and archiveMissing() decide before they take a lock.
        confirm: event.type === 'replacement' && open && confirmBlock(event, registry) === null,
        bind: settles.bind,
        archive: settles.archive,
    };
}

/**
 * The hint under the actions. Only while Decide later is offered, since it names Decide later: for a replacement, what
 * Decide later does with the draft now; for a missing source, what settles it, or why Bind and Archive wait (#118). A
 * settled item (approved, dismissed, or #17's resolved or archived missing item) offers no Decide later, so it gets none.
 */
function primaryUnavailable(event: CurationEvent, can: InboxDetail['can'], replacement: ReplacementDraft | null, bindWaiting: BindWaiting | null, archiveWaiting: boolean, registry: Registry | null, references: HolderRef[] | null): string | null {
    // #17: a new photograph a pending bind merges can't be approved, so the page says why before any click.
    if (event.type === 'new' && bindWaiting?.kind === 'merge') return bindWaitingText(bindWaiting, printable(event.derivedFacts.sourcePath));
    if (event.type === 'new' && (event.status === 'open' || event.status === 'deferred') && cannotBeRead(registry, event.photoId, event.assetRevision)) return DAMAGED_FILE;
    if (!can.defer) return null;
    if (event.type === 'replacement') return replacementHint(replacement);
    if (event.type !== 'missing') return null;
    if (bindWaiting?.kind === 'bind') return MISSING_HINT.bindWaiting;
    if (archiveWaiting) return MISSING_HINT.archiveWaiting;
    if (missingSettles(event, registry).back) return MISSING_HINT.back;
    return unseenByVisitors(references) ? MISSING_HINT.unseen : MISSING_HINT.open;
}

/**
 * #118: whether an archive of the missing item's photograph waits for the watcher, as after an archive and a reopen.
 * A decision file that can't be read counts as one, so Bind and Archive stay withdrawn, and their writers say why.
 */
async function archiveWaitingOf(root: string, event: CurationEvent): Promise<boolean> {
    if (event.type !== 'missing' || event.photoId === null || !(event.status === 'open' || event.status === 'deferred' || event.status === 'failed')) return false;
    return (await pendingArchiveOf(root, event.photoId).catch(() => ({ decisionId: '' }))) !== null;
}

/**
 * #118: the new files linked at a missing photograph's last path, which Bind offers, by their items. The form sends
 * the item's ID and the server reads the path again, since the page's copy is escaped. Empty when none is linked, or
 * they can't be read.
 */
async function linkedFilesOf(root: string, event: CurationEvent, can: InboxDetail['can'], registry: Registry | null): Promise<InboxDetail['linkedFiles']> {
    if (event.type !== 'missing' || event.photoId === null || registry === null || !can.bind) return [];
    try {
        return (await linkedNewItems(root, event.photoId, registry)).map((item) => ({ id: item.id, path: printable(item.derivedFacts.sourcePath) }));
    } catch {
        return [];
    }
}

/**
 * #17: the files the watcher suggests for an open missing source, which Bind offers after the linked ones, from
 * bindSuggestions(), the function `curation show` lists them with. The form sends the path itself, as
 * `curation bind --path` takes it, so `libraryPath` is the path unescaped and `path` the page's copy.
 */
async function suggestedFilesOf(root: string, event: CurationEvent, can: InboxDetail['can'], registry: Registry | null): Promise<InboxDetail['suggestedFiles']> {
    if (event.type !== 'missing' || event.photoId === null || !can.bind) return [];
    return (await bindSuggestions(root, event.photoId, registry)).map(({ item, by }) => ({ id: item.id, path: printable(item.derivedFacts.sourcePath), libraryPath: item.derivedFacts.sourcePath, by }));
}

/** The new files waiting in the inbox that nothing has placed, for Bind to offer by path, but the ones it lists already. */
function arrivalPathsOf(events: readonly CurationEvent[], placed: ReadonlyMap<string, string>, registry: Registry | null, listed: readonly { id: string }[]): string[] {
    const paths = events
        .filter((event) => {
            if (event.type !== 'new' || event.photoId === null || !(event.status === 'open' || event.status === 'deferred') || placed.has(event.id) || listed.some((file) => file.id === event.id)) return false;
            const photo = registry !== null && Object.hasOwn(registry.photos, event.photoId) ? registry.photos[event.photoId] : undefined;
            return photo !== undefined && photo.mergedInto === undefined && photo.sourceHealth === 'present' && photo.source.path === event.derivedFacts.sourcePath;
        })
        .map((event) => event.derivedFacts.sourcePath);
    return [...new Set(paths)].sort();
}

/**
 * #17: the archived photograph an approval of this new photograph restores, as approveEvent() decides it: the
 * registry says its bytes are a copy of a photograph that is archived and not merged. Its file name, as the page names
 * files, or null for any other item and while the item can't be approved.
 */
function restoresOf(event: CurationEvent, can: InboxDetail['can'], registry: Registry | null): InboxDetail['restores'] {
    if (event.type !== 'new' || event.photoId === null || !can.approve || registry === null) return null;
    const photo = Object.hasOwn(registry.photos, event.photoId) ? registry.photos[event.photoId] : undefined;
    const archived = photo?.duplicateOf ? (Object.hasOwn(registry.photos, photo.duplicateOf) ? registry.photos[photo.duplicateOf] : undefined) : undefined;
    if (!archived || archived.sourceHealth !== 'archived' || archived.mergedInto !== undefined) return null;
    return { name: fileParts(printable(archived.source.path)).name };
}

/**
 * The restore an approved item waits for: only a restore's approval records what it brings back, and the watcher closes
 * the item once it applies it, or opens it again when it refuses it. So one that's still approved still waits.
 */
function restoreWaitingOf(event: CurationEvent, registry: Registry | null): InboxDetail['restoreWaiting'] {
    const restores = event.status === 'approved' ? event.decisions.findLast((decision) => decision.action === 'approve')?.restores : undefined;
    if (restores === undefined) return null;
    const archived = registry !== null && Object.hasOwn(registry.photos, restores) ? registry.photos[restores] : undefined;
    return { name: archived ? fileParts(printable(archived.source.path)).name : 'the archived photograph' };
}

/**
 * #17: a replacement's draft, and what Decide later does with it, from the plan leaveInDraft() acts on. `cache` holds
 * the references() scan photoHolderEntries() already made, whose active-revision entry says which bytes are live. Null
 * for any other item, and when the photo record or the inbox's pins can't be read: the page then claims nothing.
 */
async function replacementOf(root: string, event: CurationEvent, registry: Registry | null, cache: ReferenceCache): Promise<ReplacementDraft | null> {
    if (event.type !== 'replacement' || event.photoId === null || event.assetRevision === null || registry === null) return null;
    const photoId = event.photoId;
    const revision = event.assetRevision;
    let pinned: string | null;
    let plan: Awaited<ReturnType<typeof readDraftPlan>>;
    try {
        // 16-1: readDraftPlan() takes the photo record, not its pinned revision, so it can see the confirm stamp.
        const record = await readAuthoredRecord(root, 'photo', photoId);
        pinned = record?.assetRevision ?? null;
        plan = await readDraftPlan(root, event, async () => record, registry);
    } catch {
        return null;
    }
    const list = Array.isArray(cache.list) ? cache.list : [];
    const live = list.some((entry) => entry.source === 'active-revision' && entry.photoId === photoId && entry.assetRevision === revision);
    return {
        draft: pinned === null ? 'none' : pinned === revision ? 'new' : 'other',
        live,
        // readDraftPlan() makes a put back of an earlier version with no ready set `blocked`, as leaveInDraft() checks it.
        decideLater: plan.kind === 'put-back' ? 'put-back' : plan.kind === 'blocked' ? 'blocked' : plan.kind === 'moved' ? 'refuses' : 'keeps',
    };
}

/** The picture visitors see now and the new file's, for a replacement that isn't live yet, from the same scan as replacementOf(). */
function versionsOf(event: CurationEvent, registry: Registry | null, cache: ReferenceCache): InboxDetail['versions'] {
    if (event.type !== 'replacement' || event.photoId === null || event.assetRevision === null) return null;
    const { photoId, assetRevision } = event;
    const live = (Array.isArray(cache.list) ? cache.list : []).find((entry) => entry.source === 'active-revision' && entry.photoId === photoId)?.assetRevision;
    if (!live || live === assetRevision) return null;
    return { live: photoThumbnail(registry, photoId, live), next: photoThumbnail(registry, photoId, assetRevision) };
}

/** The photo record and the series holding it, for a photograph an approval already placed. */
async function placedOf(root: string, event: CurationEvent, series: readonly SeriesOption[]): Promise<InboxDetail['placed']> {
    if (event.type !== 'new' || event.photoId === null) return null;
    const photoId = event.photoId;
    const record = await readAuthoredRecord(root, 'photo', photoId);
    if (record === null) return null;
    return {
        // Only a reviewed description fills the form, since the form sends what it shows as reviewed text.
        alt: recordWords(record).description,
        ...(record.title === undefined ? {} : { title: record.title }),
        seriesIds: series.filter((option) => option.members.some((member) => member.photoId === photoId)).map((option) => option.id),
        ...(record.alt?.kind === 'described' && !record.alt.reviewed ? { suggested: true as const } : {}),
    };
}

/**
 * When the item's last retry was asked for: `retryWaiting` while its decision still waits for the watcher's next pass,
 * and `retried` once the watcher has made that try and it failed again. A decision that can't be found or read counts
 * as taken, so Retry is offered again rather than held back for good, and nothing is said of how it went.
 */
async function lastRetryOf(root: string, event: CurationEvent, registry: Registry | null): Promise<{ retryWaiting: string | null; retried: string | null }> {
    const last = event.decisions.findLast((decision) => decision.action === 'retry');
    const found = last?.identityDecisionId === undefined ? null : await decisionState(root, last.identityDecisionId).catch(() => null);
    const revision = event.photoId === null || event.assetRevision === null ? undefined : registry?.photos[event.photoId]?.revisions[event.assetRevision];
    // The try puts the build back to pending, so one that's failed now has failed since.
    const failed = revision !== undefined && Object.values(revision.profiles).some((profile) => profile.state === 'failed') && !Object.values(revision.profiles).some((profile) => profile.state === 'pending');
    return { retryWaiting: found?.state === 'pending' ? last!.at : null, retried: found?.state === 'applied' && failed ? last!.at : null };
}

/**
 * For a failure, the item about its photograph's file as it is now, once other bytes have taken the failed ones'
 * place: an undecided one first. The watcher closes a failed build's item then, and leaves one that couldn't be
 * decoded, which is the curator's to dismiss.
 */
function newerOf(event: CurationEvent, registry: Registry | null, events: readonly CurationEvent[]): InboxDetail['newer'] {
    if (event.type !== 'processing-failure' || event.photoId === null || !movedOn(event, registry)) return null;
    const now = registry?.photos[event.photoId].source.observedRevision;
    const about = events.filter((other) => other.photoId === event.photoId && other.assetRevision === now && other.type !== 'missing');
    const undecided = about.find((other) => other.status === 'open' || other.status === 'failed' || other.status === 'deferred');
    return { itemId: (undecided ?? about[0])?.id ?? null };
}

/** Another photograph as the page names it, or null when the registry doesn't hold it. */
async function namedPhoto(root: string, registry: Registry | null, photoId: string, series: readonly SeriesOption[]): Promise<NamedPhoto | null> {
    if (registry === null || !Object.hasOwn(registry.photos, photoId)) return null;
    const record = await readAuthoredRecord(root, 'photo', photoId).catch(() => null);
    return { name: printable(photoName(record, registry, photoId)), series: series.filter((option) => option.members.some((member) => member.photoId === photoId)).map((option) => option.label) };
}

/** The photograph the registry says a new one copies, followed through a merge. An archived one is Restore's to say. */
async function copyOfPhoto(root: string, event: CurationEvent, registry: Registry | null, series: readonly SeriesOption[]): Promise<CopyOf | null> {
    if (event.type !== 'new' || event.photoId === null || event.assetRevision === null || registry === null || !(event.status === 'open' || event.status === 'deferred')) return null;
    const held = (id: string | null | undefined) => (id && Object.hasOwn(registry.photos, id) ? registry.photos[id] : undefined);
    const own = held(event.photoId);
    const first = held(own?.duplicateOf);
    const original = held(first?.mergedInto) ?? first;
    if (own === undefined || original === undefined || original === own || original.sourceHealth === 'archived') return null;
    const record = await readAuthoredRecord(root, 'photo', original.photoId).catch(() => null);
    const named = await namedPhoto(root, registry, original.photoId, series);
    // The registry compares every version it has seen, by bytes and then by pixels, and the picture shown is the current one.
    const current = record?.assetRevision ?? original.source.observedRevision;
    const pixels = own.revisions[event.assetRevision]?.pixelDigest ?? null;
    const match = current === event.assetRevision ? 'file' : pixels !== null && original.revisions[current]?.pixelDigest === pixels ? 'picture' : 'earlier';
    return named && { ...named, match, thumbnailUrl: photoThumbnail(registry, original.photoId, record?.assetRevision) };
}

/** The photograph the watcher settled a match on, from its close. One the file was never in doubt with is its own. */
function matchedPhoto(event: CurationEvent): string | null {
    if (event.type !== 'ambiguous' || event.status !== 'resolved') return null;
    const close = event.decisions.findLast((decision) => decision.action === 'close');
    return close?.by === 'watcher' && close.reason !== undefined ? identifiedAs(close.reason) : null;
}

async function detailOf(root: string, event: CurationEvent, item: InboxItem, registry: Registry | null, scrubbed: (text: string) => string, series: readonly SeriesOption[], events: readonly CurationEvent[], placed: ReadonlyMap<string, string>): Promise<InboxDetail> {
    const derivatives = derivativeText(event, registry);
    let references: HolderRef[] | null = null;
    const cache: ReferenceCache = {};
    if (event.photoId !== null) {
        const found = await photoHolderEntries(root, event.photoId, cache);
        references = 'unknown' in found ? null : found.entries;
    } else {
        references = [];
    }
    const replacement = await replacementOf(root, event, registry, cache);
    const bindWaiting = await bindWaitingOf(root, event, registry);
    const archiveWaiting = await archiveWaitingOf(root, event);
    const able = abilities(event, registry);
    const { retryWaiting, retried } = able.retry ? await lastRetryOf(root, event, registry) : { retryWaiting: null, retried: null };
    // #118: confirmReplacement() refuses a photograph with no photo record, which replacementOf() has read. Only an
    // item Confirm could take needs a reason; a settled one shows no Confirm at all.
    const confirmable = event.type === 'replacement' && (event.status === 'open' || event.status === 'deferred' || event.status === 'failed');
    const confirmUnavailable = confirmBlock(event, registry) ?? (confirmable && replacement?.draft === 'none' ? CONFIRM_UNAVAILABLE.noRecord : null);
    const can = {
        ...able,
        // One try at a time: a second press before the watcher's pass would ask for the same thing.
        ...(retryWaiting !== null ? { retry: false } : {}),
        ...(event.type === 'missing' && references?.length !== 0 ? { dismiss: false } : {}),
        // approveEvent() refuses a photograph a pending bind merges, so the page doesn't offer it.
        ...(bindWaiting?.kind === 'merge' ? { approve: false } : {}),
        ...(confirmUnavailable !== null ? { confirm: false } : {}),
        // #118: archiveMissing() and bindReplacement() refuse while a bind or an archive of the photograph waits.
        ...(bindWaiting?.kind === 'bind' || archiveWaiting ? { bind: false, archive: false } : {}),
    };
    const linkedFiles = await linkedFilesOf(root, event, can, registry);
    const suggestedFiles = await suggestedFilesOf(root, event, can, registry);
    const match = await matchOf(root, event, registry, series);
    const matched = matchedPhoto(event);
    const matchedName = matched === null ? null : await namedPhoto(root, registry, matched, series);
    const identified = matchedName && { ...matchedName, own: !(event.derivedFacts.candidates ?? []).includes(matched as string) };
    const suggestedSeries = event.suggestions.series;
    const placement = event.suggestions.placement;
    const held = await placedOf(root, event, series);
    const outdated = held === null ? {} : outdatedWords(event.edits, { title: held.title ?? null, description: held.alt });
    const edits = currentEdits(event.edits, outdated);
    return {
        ...item,
        assetRevision: event.assetRevision,
        lastObservedAt: event.lastObservedAt,
        capturedDate: event.derivedFacts.capturedDate ?? null,
        fromPath: event.derivedFacts.fromPath ? printable(event.derivedFacts.fromPath) : null,
        identity: identityText(event, registry),
        derivatives: derivatives.text,
        previewUrl: derivatives.ready && event.photoId && event.assetRevision ? curatorPreviewUrl(event.photoId, event.assetRevision, derivatives.ready) : previewOf(event, registry, matched === null ? (match?.candidates ?? []).map((one) => one.photoId) : [matched]),
        facts: factsOf(event),
        failure: event.derivedFacts.failure ? FAILURE_TEXT[event.derivedFacts.failure] : null,
        failureCode: event.derivedFacts.failure ?? null,
        candidates: event.derivedFacts.candidates ?? [],
        references,
        suggestions: {
            series: suggestedSeries ? { value: suggestedSeries.value, confidence: suggestedSeries.confidence, producedBy: suggestedSeries.producedBy, producedAt: suggestedSeries.producedAt, evidence: suggestedSeries.evidence.map((line) => titled(scrubbed(printable(line)), series)) } : null,
            placement: placement ? { value: placement.value, confidence: placement.confidence, producedBy: placement.producedBy, producedAt: placement.producedAt, evidence: placement.evidence.map((line) => scrubbed(printable(line))) } : null,
        },
        edits: edits
            ? {
                  ...(edits.seriesId === undefined ? {} : { seriesId: edits.seriesId }),
                  ...(edits.placement === undefined ? {} : { placement: edits.placement }),
                  ...(edits.description === undefined ? {} : { description: edits.description }),
                  ...(edits.title === undefined ? {} : { title: edits.title }),
                  editedAt: edits.editedAt,
                  editedBy: printable(edits.editedBy),
              }
            : null,
        outdated: Object.keys(outdated).length === 0 ? null : outdated,
        placed: held,
        lastApprovedSeries: event.decisions.filter((decision) => decision.action === 'approve').at(-1)?.seriesId ?? null,
        decisions: event.decisions.map((decision) => ({ action: decision.action, at: decision.at, by: printable(decision.by), detail: decisionDetail(decision, series, registry) })),
        reviewedAt: event.reviewedAt,
        reviewedBy: event.reviewedBy === null ? null : printable(event.reviewedBy),
        can,
        primaryUnavailable: primaryUnavailable(event, can, replacement, bindWaiting, archiveWaiting, registry, references),
        confirmUnavailable,
        linkedFiles,
        suggestedFiles,
        arrivalPaths: can.bind ? arrivalPathsOf(events, placed, registry, [...linkedFiles, ...suggestedFiles]) : [],
        restores: restoresOf(event, can, registry),
        retryWaiting,
        retried,
        identified,
        versions: versionsOf(event, registry, cache),
        copyOf: await copyOfPhoto(root, event, registry, series),
        newer: newerOf(event, registry, events),
        restoreWaiting: restoreWaitingOf(event, registry),
        fileBack: fileBackOf(event, registry),
        // #17: `curation confirm-missing`, which releases a held item, takes one whose photograph is still missing.
        release: item.held && missingSettles(event, registry).bind,
        replacement,
        resolvedBy: resolvedCauseOf(event, registry),
        bindWaiting,
        match,
    };
}

/**
 * m-257: the question an open ambiguous match asks, with the photographs #10 holds its file in doubt between, and for
 * each why bindAmbiguous() would refuse it now. It reads only; the answer's own checks run again under the lock.
 */
async function matchOf(root: string, event: CurationEvent, registry: Registry | null, series: readonly SeriesOption[]): Promise<InboxDetail['match']> {
    if (event.type !== 'ambiguous' || !(event.status === 'open' || event.status === 'deferred' || event.status === 'failed')) return null;
    if (registry === null) return { candidates: [], open: false, note: MATCH_NOTE.unknown };
    const at = event.derivedFacts.sourcePath;
    const hold = registry.holds.find((entry) => keyOf(entry.path) === keyOf(at) && entry.assetRevision === event.assetRevision);
    const ids = (hold?.candidates ?? event.derivedFacts.candidates ?? []).filter((id) => Object.hasOwn(registry.photos, id));
    try {
        const records = new Map(await Promise.all(ids.map(async (id) => [id, await readAuthoredRecord(root, 'photo', id).catch(() => null)] as const)));
        const nameOf = (id: string) => photoName(records.get(id), registry, id);
        const waiting = await pendingAnswerAt(root, at);
        const last = event.decisions.findLast((decision) => (decision.action === 'bind' || decision.action === 'resolve') && decision.identityDecisionId !== undefined);
        const refused = waiting === null && last?.identityDecisionId !== undefined && (await decisionState(root, last.identityDecisionId)).state === 'rejected';
        const open = hold !== undefined && waiting === null;
        return {
            candidates: await Promise.all(
                ids.map(async (id) => {
                    const refusal = open ? await matchRefusal(root, registry, id, at) : null;
                    return {
                        photoId: id,
                        name: nameOf(id),
                        path: printable(registry.photos[id].source.path),
                        series: series.filter((option) => option.members.some((member) => member.photoId === id)).map((option) => option.label),
                        thumbnailUrl: photoThumbnail(registry, id, records.get(id)?.assetRevision),
                        unavailable: refusal === null ? null : pageWording(refusal).replace(/ Nothing was saved\.$/, ''),
                    };
                }),
            ),
            open,
            note: waiting !== null ? matchAnswer(waiting.to === null ? null : nameOf(waiting.to)) : hold === undefined ? MATCH_NOTE.ended : refused ? MATCH_NOTE.refused : null,
        };
    } catch (error) {
        console.error(`[curation] The match on ${event.id} can't be read:`, error);
        return { candidates: [], open: false, note: MATCH_NOTE.unknown };
    }
}

/** The held file's own picture: #10 makes none for it, but a photograph it may be, or was settled on, can have a set of the same bytes. */
function previewOf(event: CurationEvent, registry: Registry | null, photoIds: readonly string[]): string | null {
    for (const photoId of photoIds) {
        const profile = readyProfile({ ...event, photoId }, registry);
        if (profile !== null && event.assetRevision !== null) return curatorPreviewUrl(photoId, event.assetRevision, profile);
    }
    return null;
}

/** `series` names every one a past decision can name; `offered` leaves out those deleted since, which `gone` names. */
async function seriesOptions(root: string): Promise<{ series: SeriesOption[]; offered: SeriesOption[]; gone: GoneSeries[]; problem: string | null }> {
    const { series, problems } = await readAuthoredSeries(root);
    const options = series.map((entry) => ({
        id: entry.id,
        label: seriesTitle(entry.title),
        visibility: entry.visibility,
        members: entry.photoIds.map((photoId) => ({ photoId, shortId: shortIdOf(photoId) })),
    }));
    const unreadable = problems.filter((problem) => problem.kind === 'series').map((problem) => problem.id);
    const deleted = new Set(series.filter(isDeletedSeries).map((entry) => entry.id));
    return { series: options, offered: options.filter((option) => !deleted.has(option.id)), gone: options.filter((option) => deleted.has(option.id)).map(({ id, label }) => ({ id, label })), problem: unreadable.length > 0 ? `Some series can't be read (${unreadable.join(', ')}), so they aren't offered.` : null };
}

/**
 * The series with each photograph's name and thumbnail, as the Series page shows them, so a place in the sequence is
 * chosen by sight. It reads every member's record, so only an item that offers a position asks for it. A record that
 * can't be read is named by its file.
 */
async function withMemberNames(root: string, series: SeriesOption[], registry: Registry | null): Promise<SeriesOption[]> {
    const ids = [...new Set(series.flatMap((option) => option.members.map((member) => member.photoId)))];
    const photos = new Map(await Promise.all(ids.map(async (id) => [id, await readAuthoredRecord(root, 'photo', id).catch(() => null)] as const)));
    return series.map((option) => ({
        ...option,
        members: option.members.map((member) => ({
            ...member,
            name: photoName(photos.get(member.photoId), registry, member.photoId),
            thumbnailUrl: photoThumbnail(registry, member.photoId, photos.get(member.photoId)?.assetRevision),
        })),
    }));
}

/** #14: the watcher's heartbeat as the Inbox's warning reads it. A reason names the data root, so it stays out. */
async function watcherOf(root: string): Promise<InboxWatcher> {
    const heartbeat = await watcherHeartbeatAge(root);
    if (!heartbeat.found) return { state: 'missing' };
    return heartbeatStale(heartbeat.ageMs) ? { state: 'stale', heartbeatAt: heartbeat.heartbeatAt, ageMs: heartbeat.ageMs } : { state: 'running' };
}

/**
 * Every event as a list row, in the list's order, with the counts the summary line and `curation list` share. The
 * page and the summary route (#14, A8) both read the inbox through this, so they count alike.
 */
async function readItems(root: string) {
    // The sequence first: an item that arrives between the two reads is counted on the next check, never skipped.
    const arrivals = await readArrivals(root);
    const { events: stored, problems } = await listEvents(root);
    const registry = stored.length > 0 ? await readRegistry(root).catch(() => null) : null;
    // Before the groups are split off, so each keeps it, and the next item and a group's placement follow the list.
    // A file that can't be read is its failure's item alone.
    const twins = damagedTwins(stored, registry);
    const events = inInboxOrder(stored, registry).filter((event) => !twins.has(event.id));
    // #17: the missing items the open library item holds, as `photos status` counts them (lib/curation/alerts.ts).
    const library = events.find((event) => event.id === LIBRARY_EVENT_ID) ?? null;
    const held = new Set(heldMissingIds(events, library));
    const profileId = currentProfileId();
    // The same lookup `curation list` and `show` use, so the page and the CLI count alike.
    const placements = await placedItems(root, events, registry);
    const place = new Map(inFolders(events, registry).map((event, index) => [event.id, index]));
    const items = events
        .map((event) => itemOf(event, registry, waitingReason(event, registry, profileId) && 'its new web copies are still being made', placements.placed.get(event.id) ?? null, placements.reopened.get(event.id) ?? null, placements.unplaced.get(event.id) ?? null, held.has(event.id), placements.noSeries.has(event.id), placements.leftOut.has(event.id)))
        .sort((a, b) => orderOf(a) - orderOf(b) || (byFolder(a) && byFolder(b) ? place.get(a.id)! - place.get(b.id)! : 0));
    const counts = {
        // A held item waits for the library, so it's left out of the judgment count, here and in the summary.
        needsJudgment: items.filter((item) => item.group === 'judgment' && !item.held).length,
        waiting: items.filter((item) => item.group === 'waiting').length,
        placed: placements.placed.size,
        unplaced: placements.unplaced.size,
    };
    // The held count and the banner are the page's alone: the summary the poll reads carries neither.
    const banner: InboxLibrary | null = libraryOpen(library) ? { cause: libraryCauseText(library.derivedFacts.library), held: held.size, itemId: library.id } : null;
    return { events, twins, problems, registry, placements, items, counts, arrivals, held: held.size, banner };
}

export interface LoadInboxOptions {
    /** The list's filters (#14, A8): with no item in the URL, the first item they keep that needs judgment opens. */
    query?: Pick<InboxQuery, 'status' | 'type'> & Partial<Pick<InboxQuery, 'page'>>;
    /** When the inbox is read, for the age labels. */
    now?: () => number;
}

/**
 * The inbox as the page shows it, with `selectedId`'s event in full. With no
 * selection, the first item that needs judgment, and that the list's filters
 * keep, is selected, and none when nothing does, so the page shows its empty
 * state (as it does once the last decision opens no next item). A data root
 * that isn't ready is `not-ready`, and nothing else is read.
 */
export async function loadInbox(selectedId: string | null, options: LoadInboxOptions = {}): Promise<InboxView> {
    const status = dataRootStatus();
    if (status.state !== 'ready' || status.root === null) {
        return { state: 'not-ready', message: `The data folder is ${status.state}, so the inbox can't be read. Nothing was changed.` };
    }
    const root = status.root;
    const readAt = new Date((options.now ?? Date.now)()).toISOString();
    const scrubbed = (text: string) => scrub(text, [root, configuredLibraryRoot()]);
    const { events, twins, problems, registry, placements, items, counts, arrivals, held, banner } = await readItems(root);
    const active = (await readActivePointer(root))?.revisionId ?? null;
    const { series, offered, gone, problem } = await seriesOptions(root);

    // A link to an item its failure stands for opens the failure.
    const wanted = selectedId !== null && EVENT_ID_RE.test(selectedId) ? (twins.get(selectedId) ?? selectedId) : null;
    const query = options.query ?? ANY_QUERY;
    const candidates = items.filter((item) => item.group === 'judgment' && matchesQuery(item, query));
    // A held item waits for the library, so it opens by itself only where a filter leaves nothing else to open.
    const fallback = candidates.find((item) => !item.held) ?? (query.status !== null || query.type !== null ? candidates[0] : undefined) ?? null;
    const chosen = selectedId === null ? fallback : wanted === null ? null : (items.find((item) => item.id === wanted) ?? null);
    const event = chosen ? events.find((entry) => entry.id === chosen.id) ?? null : null;
    const selected = event && chosen ? await detailOf(root, event, chosen, registry, scrubbed, series, events, new Map([...placements.placed, ...placements.reopened])) : null;

    return {
        state: 'ready',
        watcher: await watcherOf(root),
        readAt,
        cursor: arrivals.cursor,
        activeRevisionId: active,
        ...counts,
        held,
        library: banner,
        placementUnknown: placements.unknown !== null,
        items,
        problems: problems.map((entry) => ({ id: entry.id, message: scrubbed(printable(`${entry.reason}: ${entry.message}`)) })),
        series: selected?.type === 'new' && selected.can.edit ? await withMemberNames(root, offered, registry) : offered,
        ...(gone.length > 0 ? { gone } : {}),
        seriesProblem: problem,
        selected,
        missingSelection: selectedId !== null && chosen === null ? (wanted ?? 'that item') : null,
    };
}

/** What an item is called, for the browser's tab, from its own record alone. Null for no such item, or one that can't be read: the page says which. */
export async function loadItemName(itemId: string): Promise<string | null> {
    const status = dataRootStatus();
    if (status.state !== 'ready' || status.root === null || !EVENT_ID_RE.test(itemId)) return null;
    const event = await readEvent(status.root, itemId).catch(() => null);
    return event && itemName({ type: event.type, sourcePath: printable(event.derivedFacts.sourcePath) });
}

/**
 * #14 (A8): the summary the Inbox's poll reads through /api/curation/inbox/summary, counted as loadInbox() counts:
 * the counts, the watcher, how many items there are and how many can't be read, and for `itemId`, the item the page
 * has open, its version and status, so the page can tell it changed. It names no path, file or photo, and writes
 * nothing. A data root that isn't ready is `not-ready`, with nothing else read.
 */
export async function loadInboxSummary(itemId: string | null, options: Pick<LoadInboxOptions, 'now'> & { since?: number | null } = {}): Promise<InboxSummary> {
    const status = dataRootStatus();
    if (status.state !== 'ready' || status.root === null) return { state: 'not-ready' };
    const root = status.root;
    const readAt = new Date((options.now ?? Date.now)()).toISOString();
    const { events, problems, counts, items, arrivals } = await readItems(root);
    const since = options.since ?? null;
    // A8 review, 4a: only a cursor this server issued, so a forged or future one is refused, not read as zero arrivals.
    if (since !== null && !cursorIssued(since, arrivals)) return { state: 'bad-cursor' };
    const arrived = since === null ? null : items.filter((item) => item.group === 'judgment' && !item.held && (arrivals.seqOf.get(item.id) ?? 0) > since).length;
    const open = itemId !== null && EVENT_ID_RE.test(itemId) ? events.find((event) => event.id === itemId) : undefined;
    return {
        state: 'ready',
        readAt,
        cursor: arrivals.cursor,
        arrived,
        ...counts,
        total: events.length,
        unreadable: problems.length,
        watcher: await watcherOf(root),
        item: open ? { id: open.id, version: open.version, status: open.status } : null,
    };
}

/**
 * The pictures of `itemIds` that settled, for the list's rows still waiting for one: each ready thumbnail's URL, or null
 * for one that won't come. One still being made is left out, so the list asks again. It writes nothing.
 */
export async function loadInboxPictures(itemIds: readonly string[]): Promise<InboxPictures | null> {
    const status = dataRootStatus();
    if (status.state !== 'ready' || status.root === null) return null;
    const root = status.root;
    const registry = await readRegistry(root);
    const pictures: InboxPictures = {};
    for (const id of itemIds) {
        const event = EVENT_ID_RE.test(id) ? await readEvent(root, id).catch(() => null) : null;
        const url = event && thumbnailOf(event, registry);
        if (url !== null || event === null || !pictureOnItsWay(event, registry)) pictures[id] = url;
    }
    return pictures;
}
