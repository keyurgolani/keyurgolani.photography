import path from 'node:path';
import { restampable, STAMPED_FIELDS } from '../catalog/review';
import { applySequenceOp, applySeriesOp, sequenceContext, type Consequence, type SeriesOp } from '../catalog/sequence';
import type { AuthoredAlt, AuthoredPhoto, AuthoredSeries } from '../catalog/types';
import { isDeletedSeries } from '../catalog/deleted-series';
import { readActivePointer, readAuthoredRecord, readAuthoredSeries } from '../catalog/working-layer';
import { AUTHORED_LEASE_MS, AUTHORED_LOCK, AUTHORED_WAIT_MS, AuthoredWriteError, writeAuthoredRecord } from '../catalog/working-layer-writer';
import { createDecision, writeDecision } from '../identity/decisions';
import { readRegistry } from '../identity/registry';
import type { Registry } from '../identity/types';
import { dataRootStatus } from '../storage/config';
import { LockTimeoutError, withLock, type LockContext } from '../storage/lock';
import { pendingMergeOf, pendingRestoreOf } from './binds';
import { cannotBeRead, movedOn } from './damaged';
import { backAtItsPath, unplacedApproval, type CurationDecision, type CurationEvent, type CurationEventStatus, type CuratorDescription, type CuratorEdits, type Placement } from './events';
import { mergeBlockers, photoHolders } from './holders';
import { ownerCopyOf } from './owner-copy';
import { placementIndex } from './placement';
import { draftPlanText, readDraftPlan, replacedBy } from './pins';
import { EventMovedError, EventUnusableError, readEvent, withCurationLock, writeEvent } from './repository';
import { PLACEMENT_PRODUCER, placementFor } from './suggest';
import { currentEdits, outdatedWords, recordWords, savedOver, typedOverOlder, unseenNewer, type ItemWords, type WordsName } from './words';

/**
 * The curator's actions on an inbox event: edit, approve, defer, dismiss,
 * retry, and reopen. Each one runs under the `curation` lock, checks that the
 * event is still at the version the curator reviewed and the active revision
 * is still the one they reviewed against, and writes nothing when either
 * moved. None of them touches `catalog/`, so none changes what visitors see.
 *
 * Approve is the only one that writes the working layer: under the
 * `authored` lock too, it writes the photo record through #13's
 * writeAuthoredRecord() and places it through #8's applySequenceOp(), each
 * with compare-and-swap, and copies no EXIF or other derived fact into them.
 * Retry writes a #10 `retry` decision for the next pass. Only the CLI and the
 * curator process load this module; the watcher can't (eslint.config.js and
 * the import-graph test).
 */

export type ActionErrorCode = 'not-found' | 'refused' | 'needs-choice' | 'stale' | 'locked' | 'not-ready' | 'damaged';

/** Exit codes for each failure, as the `photos` commands use them: 1 refused, 2 usage, 3 conflict or stop, 4 storage. */
export const ACTION_EXIT_CODES: Record<ActionErrorCode, 1 | 2 | 3 | 4> = {
    'not-found': 1,
    refused: 1,
    'needs-choice': 2,
    stale: 3,
    locked: 3,
    'not-ready': 3,
    damaged: 4,
};

export interface WrittenRecord {
    record: string;
    version: number;
}

export type ActionOutcome =
    | { ok: true; event: CurationEvent; notes: string[] }
    | { ok: false; code: ActionErrorCode; message: string; /** Working-layer writes that landed before the failure. */ writes?: WrittenRecord[] };

export interface ActionInput {
    root: string;
    eventId: string;
    /** The event version the curator reviewed. */
    expectedVersion: number;
    /** The active revision the curator reviewed against, null for none yet. Undefined takes whatever is active. */
    expectedBase?: string | null;
    /** Who acted, recorded as `reviewedBy`. */
    actor: string;
    clock?: () => number;
    /** How long to wait for each lock. */
    waitMs?: number;
}

/** What an edit or an approval sets. Undefined leaves a field as it is; a null `seriesId` is "Leave unassigned". */
export interface Choices {
    seriesId?: string | null;
    placement?: Placement;
    /** Null clears an edited description. */
    description?: CuratorDescription | null;
    /** Null takes the title off. */
    title?: string | null;
    /** The title and description the page showed, null for none: one typed over what the photo record no longer holds is refused. */
    shown?: Partial<ItemWords>;
}

/** Exported for the resolutions' matchRefusal(), which reads one without acting. */
export class ActionFailure extends Error {
    readonly code: ActionErrorCode;
    readonly writes?: WrittenRecord[];

    constructor(code: ActionErrorCode, message: string, writes?: WrittenRecord[]) {
        super(message);
        this.code = code;
        this.writes = writes;
    }
}

/** Stop an action with `code`. Exported for #17's resolutions, which share these steps. */
export const fail = (code: ActionErrorCode, message: string, writes?: WrittenRecord[]): never => {
    throw new ActionFailure(code, message, writes);
};

export interface Step {
    event: CurationEvent;
    active: string | null;
    at: string;
    hold: LockContext;
}

export type Change = { event: CurationEvent; notes?: string[] };

/** The checks every action shares, then `change`, then the event write, all under the curation lock. */
export async function act(input: ActionInput, change: (step: Step) => Promise<Change>): Promise<ActionOutcome> {
    const root = path.resolve(/*turbopackIgnore: true*/ input.root);
    const status = dataRootStatus({ versioned: true, root });
    if (status.state !== 'ready') return { ok: false, code: 'not-ready', message: `The data root is ${status.state}. Nothing was written.` };
    if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 1) return { ok: false, code: 'needs-choice', message: '--version takes the event version list or show printed.' };
    try {
        return await withCurationLock(root, { waitMs: input.waitMs }, async (hold) => {
            let event: CurationEvent | null;
            try {
                event = await readEvent(root, input.eventId);
            } catch (error) {
                if (error instanceof EventUnusableError) return fail('damaged', `${error.message}. Nothing was written.`);
                throw error;
            }
            if (event === null) return fail('not-found', `There is no event ${input.eventId}.`);
            if (event.version !== input.expectedVersion) {
                return fail('stale', `The event ${event.id} is at version ${event.version}, not ${input.expectedVersion}: it changed since it was shown. Show it again and review it. Nothing was written.`);
            }
            let active: string | null;
            try {
                active = (await readActivePointer(root))?.revisionId ?? null;
            } catch (error) {
                return fail('damaged', `The active pointer can't be read: ${(error as Error).message}. Nothing was written.`);
            }
            if (input.expectedBase !== undefined && input.expectedBase !== active) {
                return fail('stale', `The active revision is ${active ?? 'none yet'}, not ${input.expectedBase ?? 'none yet'}: a publish or rollback happened since it was shown. Show it again and review it. Nothing was written.`);
            }
            const at = new Date((input.clock ?? Date.now)()).toISOString();
            const { event: next, notes = [] } = await change({ event, active, at, hold });
            hold.signal.throwIfAborted();
            const written = await writeEvent(root, next, event.version, hold);
            return { ok: true as const, event: written, notes };
        });
    } catch (error) {
        if (error instanceof ActionFailure) return { ok: false, code: error.code, message: error.message, ...(error.writes ? { writes: error.writes } : {}) };
        if (error instanceof EventMovedError) return { ok: false, code: 'stale', message: `${error.message} Nothing more was written.` };
        if (error instanceof LockTimeoutError) return { ok: false, code: 'locked', message: `The ${error.lockName} lock is busy. Nothing was written. Try again shortly.` };
        throw error;
    }
}

export function requireStatus(event: CurationEvent, allowed: readonly CurationEventStatus[], action: string): void {
    if (allowed.includes(event.status)) return;
    const hint = event.status === 'approved' || event.status === 'dismissed' || event.status === 'resolved' ? ' Reopen it first.' : '';
    fail('refused', `The event ${event.id} is ${event.status}, so it can't be ${action}.${hint}`);
}

export function decided(step: Step, input: ActionInput, decision: Omit<CurationDecision, 'at' | 'by' | 'baseRevisionId'>, status: CurationEventStatus, extra: Partial<CurationEvent> = {}): CurationEvent {
    return {
        ...step.event,
        ...extra,
        status,
        decisions: [...step.event.decisions, { ...decision, at: step.at, by: input.actor, baseRevisionId: step.active }],
        reviewedAt: step.at,
        reviewedBy: input.actor,
    };
}

/** The photo record's title or description changed after the page showed it, as from the series' page, so nothing is written over it. */
const wordsMoved = (photoId: string | null, name: WordsName): never =>
    fail('stale', `${photoId}'s ${name} changed since the item was shown. Show it again and review it. Nothing was written.`);

const OPEN_STATES: readonly CurationEventStatus[] = ['open', 'deferred', 'failed'];

/** Save the curator's edits to the suggestions. Writes only the event. */
export function editEvent(input: ActionInput & { choices: Choices }): Promise<ActionOutcome> {
    return act(input, async (step) => {
        const { event } = step;
        requireStatus(event, OPEN_STATES, 'edited');
        const { choices } = input;
        if (choices.seriesId === undefined && choices.placement === undefined && choices.description === undefined && choices.title === undefined) {
            fail('needs-choice', 'edit needs a series, a position, a title, or a description to save.');
        }
        if ((choices.seriesId !== undefined || choices.placement !== undefined) && event.type !== 'new') {
            fail('refused', `A ${event.type} event keeps its series and position. Only a new photograph's can be edited.`);
        }
        if (choices.placement !== undefined) {
            const series = choices.seriesId !== undefined ? choices.seriesId : event.edits?.seriesId !== undefined ? event.edits.seriesId : event.suggestions.series?.value ?? null;
            if (series === null) fail('needs-choice', 'A position needs a series: pass --series <id> with it.');
        }
        const before = event.edits;
        const words = choices.title === undefined && choices.description === undefined ? null : recordWords(event.photoId === null ? null : await readAuthored<AuthoredPhoto>(path.resolve(/*turbopackIgnore: true*/ input.root), 'photo', event.photoId));
        const older = words && typedOverOlder(choices, choices.shown, currentEdits(before, outdatedWords(before, words)), words);
        if (older) wordsMoved(event.photoId, older);
        const edits: CuratorEdits = {
            ...(before?.seriesId === undefined ? {} : { seriesId: before.seriesId }),
            ...(before?.placement === undefined ? {} : { placement: before.placement }),
            ...(before?.description === undefined ? {} : { description: before.description }),
            ...(before?.title === undefined ? {} : { title: before.title }),
            ...(choices.seriesId === undefined ? {} : { seriesId: choices.seriesId }),
            ...(choices.placement === undefined ? {} : { placement: choices.placement }),
            ...(choices.description === undefined ? {} : { description: choices.description }),
            ...(choices.title === undefined ? {} : { title: choices.title }),
            ...(words === null ? (before?.over === undefined ? {} : { over: before.over }) : savedOver(choices, before, words)),
            editedAt: step.at,
            editedBy: input.actor,
        };
        // A series picked without a position keeps no position chosen for another series.
        if (choices.seriesId !== undefined && choices.placement === undefined && before?.seriesId !== choices.seriesId) delete edits.placement;
        if (edits.seriesId === null) delete edits.placement;
        const next = decided(step, input, {
            action: 'edit',
            ...(choices.seriesId === undefined ? {} : { seriesId: choices.seriesId }),
            ...(choices.placement === undefined ? {} : { placement: choices.placement }),
        }, event.status, { edits });
        return { event: next, notes: ['Saved the edits. Nothing in the working layer changed.'] };
    });
}

/** Defer: leave it in the draft for later. The CLI's defer and the inbox's Decide later run #17's leaveInDraft(), which is this for every type but a confirmed replacement. */
export function deferEvent(input: ActionInput & { reason?: string }): Promise<ActionOutcome> {
    return act(input, async (step) => {
        requireStatus(step.event, ['open', 'failed'], 'deferred');
        return { event: decided(step, input, { action: 'defer', ...(input.reason ? { reason: input.reason } : {}) }, 'deferred'), notes: ['Left in draft.'] };
    });
}

/** The series and published revision that still show the photo. Fails closed when the data root can't tell. */
async function publishedReferences(root: string, photoId: string): Promise<string[]> {
    const found = await photoHolders(root, photoId);
    if ('unknown' in found) return fail('damaged', `${found.unknown.message.replace(' Nothing was deleted.', '')} So nothing shows whether the photograph is still referenced. Nothing was written.`);
    return found.holders;
}

/** Dismiss with a reason. A missing photograph that is still published or in a series can't be dismissed. */
export function dismissEvent(input: ActionInput & { reason: string }): Promise<ActionOutcome> {
    return act(input, async (step) => {
        const { event } = step;
        requireStatus(event, OPEN_STATES, 'dismissed');
        if (!input.reason) fail('needs-choice', 'dismiss needs a reason.');
        if (event.type === 'missing' && event.photoId !== null) {
            const holders = await publishedReferences(path.resolve(/*turbopackIgnore: true*/ input.root), event.photoId);
            if (holders.length > 0) {
                fail('refused', `${event.photoId}'s source is missing, and ${holders.join(' and ')} still ${holders.length === 1 ? 'references' : 'reference'} it, so it can't be dismissed. Restore the source, or remove it from the series and publish first. Nothing was written.`);
            }
        }
        return { event: decided(step, input, { action: 'dismiss', reason: input.reason }, 'dismissed'), notes: ['Dismissed.', ...(await stillHeld(path.resolve(/*turbopackIgnore: true*/ input.root), event))] };
    });
}

/** That a dismissal takes a photograph an approval placed out of no series, naming each that holds it (gc-1). */
async function stillHeld(root: string, event: CurationEvent): Promise<string[]> {
    if (event.type !== 'new' || event.photoId === null || !event.decisions.some((decision) => decision.action === 'approve')) return [];
    const index = await placementIndex(root);
    if ('unknown' in index) return ["Can't tell whether a series still holds this photograph."];
    return (index.get(event.photoId)?.seriesIds ?? []).map((id) => `${id} still holds this photograph, since dismissing takes it out of no series.`);
}

/**
 * Put a deferred, dismissed, approved, or resolved event back in the inbox. An approval's working-layer writes stay.
 * `keepResolvedMissing` is the inbox page's: it refuses a missing item the watcher resolved, or dismissed because the
 * same bytes came back at its path, whose source is present again, so the page never brings back an item that says
 * it's missing. `curation reopen` takes either back.
 */
export function reopenEvent(input: ActionInput & { reason?: string; keepResolvedMissing?: boolean }): Promise<ActionOutcome> {
    return act(input, async (step) => {
        const { event } = step;
        requireStatus(event, ['deferred', 'dismissed', 'approved', 'resolved'], 'reopened');
        if (input.keepResolvedMissing && event.type === 'missing' && event.status === 'resolved') {
            fail('refused', `${event.id} is a missing item the watcher resolved once its source was present again, so the inbox doesn't reopen it. curation reopen does. Nothing was written.`);
        }
        if (input.keepResolvedMissing && backAtItsPath(event)) {
            fail('refused', `${event.id} is a missing item the watcher dismissed once the same bytes came back at its path, so the inbox doesn't reopen it. curation reopen does. Nothing was written.`);
        }
        const status: CurationEventStatus = event.type === 'processing-failure' ? 'failed' : 'open';
        const notes = event.status !== 'approved'
            ? ['Reopened.']
            : event.type === 'replacement'
                ? [`Reopened. The photo record keeps the revision it pins. ${await draftNote(path.resolve(/*turbopackIgnore: true*/ input.root), event)}`]
                : [await reopenedApprovalNote(path.resolve(/*turbopackIgnore: true*/ input.root), event)];
        return { event: decided(step, input, { action: 'reopen', ...(input.reason ? { reason: input.reason } : {}) }, status), notes };
    });
}

/**
 * What reopening an approved item says about its draft placement: it stays
 * while a working-layer series holds the photo. When none does, after a
 * rollback or a `sequence remove`, even with the live revision still showing
 * it, there is none to keep, and it names the series the last approval chose.
 * When the data root can't tell, it says only that.
 */
async function reopenedApprovalNote(root: string, event: CurationEvent): Promise<string> {
    if (event.photoId === null) return 'Reopened.';
    const index = await placementIndex(root);
    if ('unknown' in index) return `Reopened. Can't tell whether a series in the draft still holds its photo, since ${index.unknown.file} can't be used (${index.unknown.reason}).`;
    if ((index.get(event.photoId)?.seriesIds.length ?? 0) > 0) return 'Reopened. The draft placement stays in the working layer; approve with a position flag to move it.';
    const series = unplacedApproval({ ...event, status: 'approved' }, []);
    return `Reopened. No series in the draft holds its photo, so there is no draft placement to keep.${series === null ? '' : ` Approve it with --series ${series} to place it again, at the end.`}`;
}

/** #17: what leaving a replacement in draft would do now, from the plan leaveInDraft() acts on, so the two can't disagree. */
async function draftNote(root: string, event: CurationEvent): Promise<string> {
    try {
        const plan = await readDraftPlan(root, event, (photoId) => readAuthoredRecord(root, 'photo', photoId));
        return draftPlanText(plan, replacedBy(event)) ?? '';
    } catch (error) {
        return `What leaving it in draft (defer) would do can't be told now: ${(error as Error).message.replace(/\.$/, '')}.`;
    }
}

/** Whether the registry shows a failed derivative build for this revision. */
function hasFailedBuild(registry: Registry, photoId: string, assetRevision: string): boolean {
    const revision = registry.photos[photoId]?.revisions[assetRevision];
    return revision !== undefined && Object.values(revision.profiles).some((profile) => profile.state === 'failed');
}

/** Ask #10 to process the photograph again: one `retry` decision, which the watcher's next pass applies. */
export function retryEvent(input: ActionInput & { reason?: string }): Promise<ActionOutcome> {
    return act(input, async (step) => {
        const { event } = step;
        requireStatus(event, OPEN_STATES, 'retried');
        const root = path.resolve(/*turbopackIgnore: true*/ input.root);
        if (event.photoId === null || event.assetRevision === null) fail('refused', `The event ${event.id} has no photo ID, so there is nothing to retry. Retry needs a photograph #10 has identified.`);
        const failure = event.derivedFacts.failure;
        if (failure === 'unsupported-format' || failure === 'digest-collision') {
            fail('refused', `Retrying won't help: ${failure === 'unsupported-format' ? 'the format is not one the watcher reads' : 'the file collides with another one by digest'}. Dismiss it, or replace the file.`);
        }
        const registry = await readRegistry(root).catch((error: unknown) => fail('damaged', `The identity registry can't be read: ${(error as Error).message}. Nothing was written.`));
        const photoId = event.photoId as string;
        const assetRevision = event.assetRevision as string;
        if (!Object.hasOwn(registry.photos, photoId)) fail('refused', `The registry has no photo ${photoId}. Nothing was written.`);
        if (movedOn(event, registry)) {
            fail('refused', `The file of ${photoId} is ${registry.photos[photoId].source.observedRevision} now, so trying ${assetRevision} again would make nothing. Review the newer file's own item, and dismiss this one. Nothing was written.`);
        }
        if (failure !== 'undecodable' && !hasFailedBuild(registry, photoId, assetRevision)) {
            fail('refused', `Nothing failed for ${photoId} at ${assetRevision}, so there is nothing to retry.`);
        }
        const decision = createDecision({ type: 'retry', photoId, assetRevision, actor: input.actor, reason: input.reason ?? `curation ${event.id}` }, { clock: input.clock });
        await writeDecision(root, decision);
        const next = decided(step, input, { action: 'retry', identityDecisionId: decision.decisionId, ...(input.reason ? { reason: input.reason } : {}) }, event.status);
        return { event: next, notes: [`Wrote the retry decision ${decision.decisionId}. The watcher applies it on its next pass, and the derivatives build after that.`] };
    });
}

function altOf(description: CuratorDescription): AuthoredAlt {
    // Only text the curator typed, or the decorative flag, is stored as reviewed. Nothing generated reaches here.
    return description.kind === 'decorative' ? { kind: 'decorative' } : { kind: 'described', text: description.text, reviewed: true };
}

/** The series and position an approval uses: the command's, then the saved edits, then the suggestion for that same series. */
function resolveChoices(event: CurationEvent, choices: Choices): { seriesId: string | null; placement: Placement | null; picked: boolean; suggested: boolean; description: CuratorDescription | null | undefined } {
    const edits = event.edits;
    let seriesId = choices.seriesId;
    let fromSuggestion = false;
    if (seriesId === undefined) seriesId = edits?.seriesId;
    if (seriesId === undefined && event.suggestions.series?.value) {
        seriesId = event.suggestions.series.value;
        fromSuggestion = true;
    }
    if (seriesId === undefined) {
        return fail('needs-choice', 'Nothing chooses a series: no series is suggested and none was edited. Pass --series <id> or --unassigned.');
    }
    if (seriesId === null) {
        if (choices.placement !== undefined) fail('needs-choice', 'A photograph left unassigned has no position.');
        return { seriesId: null, placement: null, picked: false, suggested: false, description: choices.description !== undefined ? choices.description : edits?.description };
    }
    let placement = choices.placement;
    // Edits made without picking a series apply to the suggested one.
    if (placement === undefined && edits?.placement !== undefined && (edits.seriesId ?? event.suggestions.series?.value) === seriesId) placement = edits.placement;
    // Only the command or a saved edit picks a position. A generated one is a suggestion, never an authored move.
    const picked = placement !== undefined;
    const suggested = placement === undefined && (fromSuggestion || event.suggestions.series?.value === seriesId) && event.suggestions.placement !== null;
    if (suggested) placement = event.suggestions.placement?.value;
    return { seriesId, placement: placement ?? 'end', picked, suggested, description: choices.description !== undefined ? choices.description : edits?.description };
}

/**
 * A8 review S3: the suggested position, again, against the series now. A capture-date suggestion (placement@2) is
 * worked out again among the series' dated photographs, the photograph itself left out; any other suggestion keeps
 * its position while its anchor is still in the series, and goes at the end once it isn't.
 */
function suggestedPlacementNow(event: CurationEvent, series: AuthoredSeries, registry: Registry, stored: Placement, at: string): Placement {
    const photoId = event.photoId as string;
    const members = series.photoIds.filter((id) => id !== photoId);
    if (event.suggestions.placement?.producedBy === PLACEMENT_PRODUCER) {
        const dated = members.map((id) => {
            const photo = Object.hasOwn(registry.photos, id) ? registry.photos[id] : undefined;
            return { photoId: id, capturedDate: photo?.revisions[photo.source.observedRevision]?.derived.capturedDate?.value ?? null };
        });
        return placementFor(event.derivedFacts.capturedDate ?? null, dated, series.id, at, photoId).value;
    }
    return typeof stored === 'object' && !members.includes(stored.after) ? 'end' : stored;
}

/** What taking a photograph out of a series changed besides, by ID. Archive's notes and a move's both say it. */
export function consequenceText(consequence: Consequence): string {
    switch (consequence.kind) {
        case 'cover-cleared':
            return `${consequence.seriesId} has no cover now. A published series needs one, so set another before publishing.`;
        case 'focal-point-dropped':
            return `${consequence.seriesId}'s cover focal point went with it.`;
        case 'opening-cleared':
            return `${consequence.seriesId} has no opening photograph now.`;
        case 'chapter-anchor-moved':
            return `${consequence.seriesId}'s chapter ${consequence.chapterId} starts at ${consequence.toPhotoId} now.`;
    }
}

/** The refusal for "unassigned" while a series that might hold the photo can't be read. The page words it through lib/curation/inbox-form.ts. */
function unreadableSeriesMessage(unreadable: readonly string[], photoId: string): string {
    return `The series ${unreadable.join(' and ')} can't be read, so nothing shows whether one holds ${photoId}. Fix the series first. Nothing was written.`;
}

/**
 * Approve a new photograph into the draft: its photo record at the event's
 * asset revision, and, unless it's left unassigned, its place in the chosen
 * series. Never publishes, and leaves `catalog/` byte-identical.
 */
export interface ApproveFaults {
    /** After the photo record is written, before the placement. A test can commit the series here as a writer past its lease would. */
    beforePlacement?(): void | Promise<void>;
    /** After a move's new place is written, before the photograph leaves the old series. */
    beforeLeaving?(): void | Promise<void>;
}

export function approveEvent(
    input: ActionInput & {
        choices: Choices;
        faults?: ApproveFaults;
        /**
         * Refuse "unassigned" for a photograph a series holds, or while a series
         * can't be read. The inbox page sets it, since "Leave unassigned" there
         * reads as taking the photo out. The CLI leaves it off: `--unassigned`
         * records that the last approval chose no series, which D6's placement
         * lookup reads once the series drops the photo.
         */
        keepPlaced?: boolean;
        /**
         * A8 review S2: refuse any other choice for an item with a series saved on it, which the inbox's bulk Leave
         * unassigned and Put in series would otherwise drop. Checked under the lock, so a series saved after the page
         * loaded counts, and so does another series that holds the photograph by then.
         */
        keepSavedSeries?: boolean;
        /**
         * The inbox's Restore: go through only as the archived restore below, never as a plain approval. Checked
         * under the lock against the registry, so a photograph whose bytes are no archived photograph's by then,
         * which a page loaded earlier offered Restore for, is stale and nothing is written.
         */
        restoreOnly?: boolean;
        /**
         * The series the photograph moves out of, as the inbox page showed it, when the approval puts it in another
         * one. The page sets it; the CLI leaves it off, so its approve only ever adds. Every step is checked before
         * anything is written, and the new place is written first. A series that no longer holds it has nothing to leave.
         */
        moveFrom?: string;
    },
): Promise<ActionOutcome> {
    return act(input, async (step) => {
        const { event } = step;
        // A saved "Leave unassigned" (null) isn't a series to keep, so only a saved series is refused.
        if (input.keepSavedSeries && typeof event.edits?.seriesId === 'string' && event.edits.seriesId !== input.choices.seriesId) {
            const other = input.choices.seriesId === null ? 'leaving it unassigned' : 'putting it in another';
            fail('refused', `${event.id} has the series ${event.edits.seriesId} saved on it, so ${other} would drop that choice. Approve it with that series, or change it first. Nothing was written.`);
        }
        if (event.type !== 'new') {
            const owner = event.type === 'ambiguous' ? 'curation resolve or curation bind --to' : event.type === 'replacement' || event.type === 'missing' ? "#17's confirm and archive steps" : 'dismiss';
            fail('refused', `Only a new photograph is approved into the draft. A ${event.type} event is settled with ${owner}.`);
        }
        requireStatus(event, ['open', 'deferred'], 'approved');
        if (input.expectedBase === undefined && step.active !== null) {
            fail('needs-choice', `approve needs --base ${step.active}, the active revision it was reviewed against. Show it again if that isn't the one. Nothing was written.`);
        }
        const photoId = event.photoId as string;
        const assetRevision = event.assetRevision as string;
        const root = path.resolve(/*turbopackIgnore: true*/ input.root);
        // Resolved under the authored lock, so the series that hold the photo can't change between the read and the write.
        let resolved!: ReturnType<typeof resolveChoices>;
        let kept = false;

        // #17's bind writes its decision under the curation lock this holds, so no new one appears from here on. This
        // looks first: the watcher commits a merge to the registry before it files the decision as applied, so a
        // pending decision is either seen here or already a merge in the registry read below, which is then stale.
        const merge = await pendingMergeOf(root, photoId).catch((error: unknown) => fail('damaged', `${(error as Error).message}. Nothing was written.`));
        if (merge) {
            fail('refused', `${photoId} is merged into ${merge.into} by the ${merge.kind} decision ${merge.decisionId}, which the watcher applies on its next pass. A series would then list a retired photograph, so it can't be approved. If the watcher refuses the ${merge.kind}, approve it then. Nothing was written.`);
        }
        const registry = await readRegistry(root).catch((error: unknown) => fail('damaged', `The identity registry can't be read: ${(error as Error).message}. Nothing was written.`));
        const photo = registry.photos[photoId];
        if (!photo || photo.mergedInto !== undefined || photo.sourceHealth !== 'present' || photo.source.observedRevision !== assetRevision) {
            const now = !photo ? 'is not in the registry' : photo.mergedInto !== undefined ? `was merged into ${photo.mergedInto}` : photo.sourceHealth !== 'present' ? `is ${photo.sourceHealth}` : `is now ${photo.source.observedRevision}`;
            fail('stale', `The source changed since this event: ${photoId} ${now}. Review the newer event instead. Nothing was written.`);
        }
        // #17, A5 (Decided 10): an archived photograph whose bytes came back returns under its old ID.
        const original = photo.duplicateOf === null ? undefined : registry.photos[photo.duplicateOf];
        if (original !== undefined && original.sourceHealth === 'archived' && original.mergedInto === undefined) {
            return restoreArchived(step, input, root, photoId, original.photoId, photo.source.path);
        }
        if (!input.restoreOnly && cannotBeRead(registry, photoId, assetRevision)) {
            fail('refused', `${photoId}'s file can't be decoded, so there is nothing to place. Put a good copy in its place in the library. Nothing was written.`);
        }
        if (input.restoreOnly) fail('stale', `${photoId}'s bytes are no archived photograph's now, so there is nothing to restore. Nothing was written.`);

        const writes: WrittenRecord[] = [];
        const notes: string[] = [];
        let moved: string[] = [];
        try {
            await withLock(AUTHORED_LOCK, { root, leaseMs: AUTHORED_LEASE_MS, waitMs: input.waitMs ?? AUTHORED_WAIT_MS }, async (authored) => {
                // A publish may have moved the active revision while this waited for the hold.
                if (((await readActivePointer(root))?.revisionId ?? null) !== step.active) {
                    fail('stale', 'The active revision moved while the approval waited for the authored lock. Show it again and review it. Nothing was written.');
                }
                // A photograph an earlier approval placed starts from where it is now, as the page shows it: the one
                // series that holds it, or unassigned when none does. A first approval takes the suggestion, on both.
                let choices = input.choices;
                const approvedBefore = event.decisions.some((decision) => decision.action === 'approve');
                if (approvedBefore && choices.seriesId === undefined && event.edits?.seriesId === undefined) {
                    const all = await readAuthoredSeries(root);
                    const holding = all.series.filter((entry) => entry.photoIds.includes(photoId));
                    if (holding.length === 1) choices = { ...choices, seriesId: holding[0].id };
                    else if (holding.length === 0) {
                        // A series that can't be read might hold it, so "unassigned" would be a guess. Refused as keepPlaced refuses it below.
                        const unreadable = all.problems.filter((problem) => problem.kind === 'series').map((problem) => problem.id);
                        if (unreadable.length > 0) fail('refused', unreadableSeriesMessage(unreadable, photoId));
                        choices = { ...choices, seriesId: null };
                    }
                }
                const existing = await readAuthored<AuthoredPhoto>(root, 'photo', photoId);
                const words = recordWords(existing);
                const outdated = outdatedWords(event.edits, words);
                // Words saved here before the photo record's own changed give way to them.
                const edits = currentEdits(event.edits, outdated);
                resolved = resolveChoices({ ...event, edits }, choices);
                const { seriesId, picked, description } = resolved;
                let placement = resolved.placement;
                // Check the placement before writing anything, so a refused one leaves the working layer as it was.
                let op: SeriesOp | null = null;
                let series: AuthoredSeries | null = null;
                let leaving: AuthoredSeries | null = null;
                if ((seriesId === null && input.keepPlaced) || (seriesId !== null && input.keepSavedSeries)) {
                    // Approving never takes a photograph out of a series, so the page can't record "unassigned" for one a
                    // series holds, nor its bulk Put in series put one that another series holds in a second.
                    const all = await readAuthoredSeries(root);
                    const unreadable = all.problems.filter((problem) => problem.kind === 'series').map((problem) => problem.id);
                    // As #8's membership check does: a series that can't be read might hold it, so nothing shows it's free.
                    if (unreadable.length > 0) fail('refused', unreadableSeriesMessage(unreadable, photoId));
                    const holding = all.series.filter((entry) => entry.id !== seriesId && entry.photoIds.includes(photoId)).map((entry) => entry.id);
                    if (holding.length > 0) fail('refused', `${photoId} is already in ${holding.join(' and ')}, and an approval doesn't take a photograph out of a series. Nothing was written.`);
                }
                if (seriesId !== null && placement !== null) {
                    series = await readAuthored<AuthoredSeries>(root, 'series', seriesId);
                    if (series === null || isDeletedSeries(series)) fail('refused', `There is no series ${seriesId}. Nothing was written.`);
                    const target = series as AuthoredSeries;
                    // A8 review S3: a suggested position was worked out when the item opened, so it's worked out again
                    // here, against the series as the authored lock holds it: a batch then lands in date order, and an
                    // anchor that left the series falls back to the end. A position the curator picked is theirs.
                    if (!picked && resolved.suggested) {
                        placement = suggestedPlacementNow(event, target, registry, placement as Placement, step.at);
                        resolved = { ...resolved, placement };
                    }
                    if (input.moveFrom !== undefined && input.moveFrom !== seriesId) {
                        const from = await readAuthored<AuthoredSeries>(root, 'series', input.moveFrom);
                        leaving = from?.photoIds.includes(photoId) ? from : null;
                    }
                    if (leaving !== null) {
                        const checked = applySeriesOp(leaving, { kind: 'remove', seriesId: leaving.id, photoId }, sequenceContext({ registry, series: [leaving] }));
                        if (!checked.ok) fail('refused', `${photoId} can't leave ${leaving.id}: ${checked.error.message} (${checked.error.code}). Nothing was written.`);
                    }
                    const member = target.photoIds.includes(photoId);
                    if (member && !picked) {
                        // Already placed, and nobody picked a position: it keeps its place.
                        kept = true;
                    } else {
                        op = member ? { kind: 'move', seriesId, photoId, at: placement } : { kind: 'insert', seriesId, photoId, at: placement };
                        const all = await readAuthoredSeries(root);
                        const context = sequenceContext({ registry, series: all.series.filter((entry) => entry.id !== leaving?.id), unreadable: all.problems.filter((problem) => problem.kind === 'series').map((problem) => problem.id) });
                        const checked = applySeriesOp(target, op, context);
                        if (!checked.ok) fail('refused', `${checked.error.message} (${checked.error.code}). Nothing was written.`);
                        if (checked.ok && !checked.changed) op = null;
                    }
                }

                if (existing && existing.assetRevision !== assetRevision) {
                    fail('refused', `${photoId}'s photo record pins ${existing.assetRevision}, not this event's ${assetRevision}. Confirming new bytes for a photograph is #17's. Nothing was written.`);
                }
                const unseen = unseenNewer(choices, choices.shown, outdated, words);
                const older = typedOverOlder(choices, choices.shown, edits, words) ?? (choices.shown ? unseen : null);
                if (older) wordsMoved(photoId, older);
                // With no page to have shown them, as from the list's bulk actions or the CLI, the curator chooses on the item.
                if (unseen) fail('stale', `${photoId}'s ${unseen} changed after one was saved on this item, so approving it would use the older one or drop it. Open the item in the Inbox to choose. Nothing was written.`);
                // As the description's: the command's, then the saved edit's, then what the photo record holds. Null takes it off.
                const wanted = choices.title !== undefined ? choices.title : edits?.title;
                const title = wanted === undefined ? existing?.title : wanted ?? undefined;
                // A clear wins over what the photo record holds, so a reopened item can withdraw a description or the decorative flag.
                const alt: AuthoredAlt = description === null ? null : description ? altOf(description) : existing?.alt ?? null;
                const unchanged = existing !== null && JSON.stringify(existing.alt) === JSON.stringify(alt) && existing.title === title;
                // #16: what the curator reviewed, stamped on every field these writes change. The approval also vouches
                // again for the photo record it places, so each field reviewed against another base, as after a
                // rollback, is stamped against this one. A hand edit, a suggestion, or a confirm's bytes stay as they were.
                const restamp = existing ? restampable(existing, STAMPED_FIELDS.photo, step.active) : [];
                const review = { baseRevisionId: step.active, event: { id: event.id, version: event.version }, actor: input.actor, reviewedAt: step.at, ...(restamp.length > 0 ? { restamp } : {}) };
                if (!unchanged || restamp.length > 0) {
                    const record = { ...(existing ?? { kind: 'photo' as const, id: photoId, assetRevision }), alt, title };
                    if (title === undefined) delete record.title;
                    const written = await writeAuthoredRecord(record, { expectedVersion: existing?.version ?? 0, lock: authored, root, review });
                    writes.push({ record: `photo:${photoId}`, version: written.version });
                }
                if (alt === null) notes.push('It has no description yet, so publishing it waits until one is added and reviewed.');
                else if (alt.kind === 'described' && !alt.reviewed) notes.push('Its description is not reviewed yet, so publishing it waits until it is.');

                if (op !== null && series !== null) {
                    await input.faults?.beforePlacement?.();
                    const result = await applySequenceOp({ dataRoot: root }, op, { expectedVersion: series.version, actor: { kind: 'inbox-approval', ref: event.id }, lock: authored, review, ...(leaving ? { leaving: leaving.id } : {}) });
                    if (!result.ok) {
                        const code = result.error.code === 'version-conflict' || result.error.code === 'authored-locked' ? 'stale' : 'refused';
                        // The placement was checked before anything was written, so only a writer past its lease or a hand edit gets here.
                        const landed = writes.length > 0
                            ? `${writes.map((entry) => `${entry.record} v${entry.version}`).join(', ')} landed, but ${op.seriesId} did not change: ${result.error.message} (${result.error.code}). The event is unchanged. Approve again to finish it.`
                            : `${result.error.message} (${result.error.code}). Nothing was written.`;
                        fail(code, landed, writes);
                    }
                    if (result.ok && result.changed) writes.push({ record: `series:${op.seriesId}`, version: result.version });
                }
                if (leaving !== null) {
                    await input.faults?.beforeLeaving?.();
                    const result = await applySequenceOp({ dataRoot: root }, { kind: 'remove', seriesId: leaving.id, photoId }, { expectedVersion: leaving.version, actor: { kind: 'inbox-approval', ref: event.id }, lock: authored, review });
                    if (!result.ok) {
                        // Checked before anything was written, so only a hand edit or a writer past its lease gets here.
                        const landed = writes.length > 0 ? `${writes.map((entry) => `${entry.record} v${entry.version}`).join(', ')} landed, but ${leaving.id} still lists ${photoId}` : `${leaving.id} still lists ${photoId}`;
                        fail(result.error.code === 'version-conflict' ? 'stale' : 'refused', `${landed}: ${result.error.message} (${result.error.code}). The event is unchanged. Approve again to finish it.`, writes);
                    }
                    if (result.ok) {
                        writes.push({ record: `series:${leaving.id}`, version: result.version });
                        moved = [`Moved from ${leaving.id} to ${seriesId}.`, ...result.consequences.map(consequenceText)];
                    }
                }
            });
        } catch (error) {
            if (error instanceof LockTimeoutError) fail('locked', `The authored lock is busy. Nothing was written. Try again shortly.`);
            if (error instanceof AuthoredWriteError) {
                const code = error.code === 'VERSION_CONFLICT' || error.code === 'AUTHORED_LOCKED' || error.code === 'LOCK_NOT_HELD' ? 'stale' : error.code === 'DATA_ROOT_NOT_READY' ? 'not-ready' : 'damaged';
                fail(code, `${error.message} Nothing was written.`);
            }
            throw error;
        }

        const { seriesId, placement } = resolved;
        notes.unshift(...moved);
        if (seriesId === null) notes.unshift('Approved and left unassigned: the photo record is in the draft, in no series.');
        else if (kept) notes.unshift(`Approved into ${seriesId}, where it kept its place, in the draft. Nothing is published until photos publish runs.`);
        else notes.unshift(`Approved into ${seriesId} at ${placementText(placement as Placement)}, in the draft. Nothing is published until photos publish runs.`);
        // Saved choices are used up by the approval: it took them or overrode them. So a later reopen starts from the
        // working layer, and a reopen and approve keeps any hand reorder.
        let edits = event.edits;
        if (edits !== null) {
            const { placement: _placement, seriesId: _series, description: _description, title: _title, over: _over, ...rest } = edits;
            void _placement;
            void _series;
            void _description;
            void _title;
            void _over;
            edits = rest;
        }
        const next = decided(step, input, { action: 'approve', seriesId, ...(placement && !kept ? { placement } : {}), writes }, 'approved', { edits });
        return { event: next, notes };
    });
}

/**
 * Approving a new photograph whose bytes or pixels are an archived
 * photograph's (#17, A5): it writes #10's `restore` decision, which brings
 * the archived one back under its old ID with this file and merges this
 * photograph into it, and the event. It writes no photo record: the
 * archived photograph keeps its own, copy and all. Its own new item opens
 * again once the watcher applies the restore, to place it, and this item
 * closes as `restored`. A photograph a series, the active revision, or a
 * retained revision already shows can't be merged, so it is refused, as a
 * bind's merge is.
 */
async function restoreArchived(step: Step, input: ActionInput & { choices: Choices }, root: string, photoId: string, archived: string, at: string): Promise<Change> {
    const { choices } = input;
    if (choices.seriesId !== undefined || choices.placement !== undefined || choices.description !== undefined || choices.title !== undefined) {
        fail('needs-choice', `${photoId}'s bytes are the archived photograph ${archived}'s, so approving it restores ${archived} under its old ID, with its own photo record and copy. Approve it with no series, position, title, or description, then place ${archived} from its own item once the watcher restores it. Nothing was written.`);
    }
    // One restore of a photograph at a time: a second duplicate's would only be refused by the watcher.
    const waiting = await pendingRestoreOf(root, archived).catch((error: unknown) => fail('damaged', `${(error as Error).message}. Nothing was written.`));
    if (waiting) {
        fail('refused', `A restore of ${archived} already waits for the watcher's next pass: the decision ${waiting.decisionId}, with ${waiting.path}. Wait for that pass. If the watcher refuses it, its item opens again and says why. Nothing was written.`);
    }
    const found = await mergeBlockers(root, photoId);
    if ('unknown' in found) fail('damaged', `${found.unknown.message.replace(' Nothing was deleted.', '')} So nothing shows whether ${photoId} is in use. Nothing was written.`);
    const { shown, retained, record } = found as Exclude<typeof found, { unknown: unknown }>;
    if (shown.length > 0 || retained.length > 0) {
        fail('refused', `${photoId} is in use (${[...shown, ...retained.map((id) => `the retained revision ${id}`)].join(', ')}), and restoring ${archived} would retire it. Take it out first. Nothing was written.`);
    }
    // As a bind's merge refuses it (lib/curation/resolutions.ts): the merge retires the duplicate and drops its record's copy.
    if (record) {
        const authored = await readAuthored<AuthoredPhoto>(root, 'photo', photoId);
        const copy = authored ? ownerCopyOf(authored) : [];
        if (copy.length > 0) {
            fail('refused', `${photoId} has a photo record in the draft with the owner's ${copy.join(', ')}. Restoring ${archived} merges ${photoId} into it, which drops that copy. Move the copy to ${archived} once it is back, or clear it, then approve again. Nothing was written.`);
        }
    }
    const edits = step.event.edits;
    const saved = edits !== null && (edits.seriesId !== undefined || edits.placement !== undefined || edits.description !== undefined || edits.title !== undefined);
    const decision = createDecision({ type: 'restore', path: at, photoId: archived, merge: photoId, actor: input.actor, reason: `curation ${step.event.id}` }, { clock: input.clock });
    await writeDecision(root, decision);
    return {
        event: decided(step, input, { action: 'approve', restores: archived, path: at, identityDecisionId: decision.decisionId, writes: [] }, 'approved'),
        notes: [
            `Approved: the restore decision ${decision.decisionId} restores ${archived} under its old ID with ${at}, merging ${photoId} into it, on the watcher's next pass, unless the file is still changing.`,
            `${archived} keeps its photo record. Its own new item opens again then, to place it in a series. Nothing is published until photos publish runs.`,
            ...(saved ? [`The edits saved on this item are not used: ${archived} keeps its own photo record and copy.`] : []),
            `If the watcher refuses it, as when the file moves first, this item opens again and says why.`,
        ],
    };
}

/** A working-layer record, or a damaged-data failure naming it. */
export async function readAuthored<T>(root: string, kind: 'photo' | 'series', id: string): Promise<T | null> {
    try {
        return (await readAuthoredRecord(root, kind, id)) as T | null;
    } catch (error) {
        return fail('damaged', `${(error as Error).message}. Nothing was written.`);
    }
}

export function placementText(placement: Placement): string {
    if (placement === 'start') return 'the start';
    if (placement === 'end') return 'the end';
    return `the position after ${placement.after}`;
}
