'use server';

import { revalidatePath } from 'next/cache';
import { publish, type PublishResult } from '@/lib/catalog/publish';
import { previewDraftId } from '@/lib/catalog/preview-reader';
import { listActivations, readRevisionFile, revisionNumberFor } from '@/lib/catalog/repository';
import { rollback, VERIFY_FAILED_ACCEPT } from '@/lib/catalog/rollback';
import { REVISION_ID_RE } from '@/lib/catalog/schema';
import { hashValue, publishedValue } from '@/lib/catalog/review';
import type { AuthoredKind } from '@/lib/catalog/schema';
import type { AuthoredRecord } from '@/lib/catalog/types';
import { checkReviewable, markFieldsReviewed, ReviewRefusedError } from '@/lib/catalog/review-write';
import { readActivePointer, readAuthoredRecord } from '@/lib/catalog/working-layer';
import { AuthoredWriteError, writeAuthoredRecord } from '@/lib/catalog/working-layer-writer';
import { canUndoPublished, undoPublishedValue, writePublishedValue } from '@/lib/catalog/use-published';
import { OldValueRefusedError, putOldValueBack, putPhotographBack } from '@/lib/catalog/old-value';
import { canPutOldBack, PLACE_FIELD } from '@/lib/catalog/old-value-rules';
import { authoredFromPublished, canUsePublished } from '@/lib/catalog/use-published-rules';
import { requireCurator } from '@/lib/curation/auth';
import { photoName } from '@/lib/curation/inbox';
import { WEB_ACTOR } from '@/lib/curation/inbox-form';
import { runSeriesAction } from '@/lib/curation/series-form';
import { countLine, rollbackStakes, VALIDATE_AGAIN, type Answer, type Intent, type Publisher, type PublishState, type WatchAnswer } from '@/lib/curation/publish-facts';
import { fieldName, revisionPhotoNames } from '@/lib/curation/publish-view';
import { seriesName } from '@/lib/curation/series-view';
import { blockingReasons, editorialWords, restoreResult, type RestoreAnswer, type RestoreState } from '@/lib/curation/publish-history';
import { readRegistry } from '@/lib/identity/registry';
import { dataRootStatus } from '@/lib/storage/config';
import { loadHistoryView, numberFrom } from './history-load';
import { ledgerOf, pointerFacts, readinessOf, readSnapshot, revisionFacts, type Snapshot } from './load';

/**
 * The Publish screen's one server action (16-3). Every intent calls
 * requireCurator() first, before it reads its arguments, as the Inbox's
 * actions do, so a request the boundary refuses gets its answer and writes
 * nothing. Validate and Publish run the same publish() the CLI runs, with the
 * candidate the page previewed as `expectedRevisionId`, so publish() stops
 * with CANDIDATE_CHANGED if anything moved after the page loaded (Keep 9).
 * The two review fixes write stamps only, through #13's one authored write
 * path, and refuse when the value or the record's version moved.
 */

const REASON = 'Publish screen';
const INTENTS: readonly Intent[] = ['validate', 'publish', 'mark-description', 'mark-reviewed', 'use-published', 'undo-published', 'put-back-series', 'put-old-back', 'finish'];
const AUTHORED_KINDS: readonly AuthoredKind[] = ['site', 'series', 'photo'];

const text = (form: FormData, name: string): string | null => {
    const value = form.get(name);
    return typeof value === 'string' ? value : null;
};

const integer = (form: FormData, name: string): number | null => {
    const value = text(form, name);
    return value !== null && /^\d{1,9}$/.test(value) ? Number(value) : null;
};

function next(previous: PublishState, intent: Intent | null, answer: Answer): PublishState {
    const result = answer.kind === 'fixed' || answer.kind === 'reverted' || answer.kind === 'finished' ? null : answer.kind === 'fix-refused' || answer.kind === 'finish-refused' ? previous.result : answer;
    return { serial: previous.serial + 1, intent, answer, result };
}

/** Who made the active revision live, from its activation. The screen words it, in the browser's time zone. */
function publisherOf(activation: { actor: string; kind: 'publish' | 'rollback'; committedAt?: string; startedAt: string } | null): Publisher | null {
    return activation ? { actor: activation.actor, kind: activation.kind, at: activation.committedAt ?? activation.startedAt } : null;
}

/** The working catalog read again for an answer's ledger: null when it can't be read, or now compiles to another candidate than publish() checked. */
async function snapshotFor(result: PublishResult): Promise<Snapshot | 'moved' | null> {
    try {
        const snapshot = await readSnapshot();
        if (snapshot === null) return null;
        return result.candidateId !== null && snapshot.compiled.candidateId !== result.candidateId ? 'moved' : snapshot;
    } catch (error) {
        console.error('[curation] The Publish screen could not read the working catalog again for an answer:', error);
        return null;
    }
}

const changedBody = (live: number | undefined) => `It changed after this page loaded, so nothing was published.${live ? ` Revision ${live} stays live.` : ''}`;

/** An answer for what publish() returned, for Validate (`dryRun`) or Publish. */
async function answerFor(result: PublishResult, intent: 'validate' | 'publish', draftId: string, pageActive: string | null): Promise<Answer> {
    const root = dataRootStatus().root;
    const pointer = root ? await pointerFacts(root).catch(() => null) : null;
    switch (result.outcome) {
        case 'DRY_RUN_OK': {
            const snapshot = await snapshotFor(result);
            if (snapshot === 'moved') return { kind: 'changed', body: changedBody(pointer?.live.number) };
            // This check's issues, so the answer lists what it found that never blocks; its count is the ledger's, as ever.
            const joined = snapshot ? ledgerOf(snapshot, result.issues) : null;
            const counted = joined ? countLine(joined.ledger, 0) : '';
            const n = Number(/^(\d+)/.exec(counted)?.[1] ?? 0);
            // #117: the clause follows the rollback-ready line's gate, and names the fix in its place on evidence of a problem.
            const ready = root && pointer ? await readinessOf(root, pointer.live.revisionId, snapshot?.registry) : null;
            const stakes = pointer && ready ? rollbackStakes(pointer.live.number, ready) : '';
            return { kind: 'valid', stakes: `Publishing makes ${n === 1 ? 'this change' : `these ${n} changes`} live on every page.${stakes}`, warnings: joined?.warnings ?? [] };
        }
        case 'VALIDATION_FAILED': {
            // The diagnostics join onto a ledger of the candidate publish() checked, never a newer one.
            const snapshot = await snapshotFor(result);
            if (snapshot === 'moved') return { kind: 'changed', body: changedBody(pointer?.live.number) };
            if (snapshot === null) break;
            const { ledger, blockers, warnings } = ledgerOf(snapshot, result.issues);
            const k = blockers.length;
            const live = pointer?.live.number;
            const stays = live ? ` Revision ${live} stays live.` : '';
            if (intent === 'validate') {
                const number = await draftNumberOf(root, draftId);
                return { kind: 'blocked', lead: `${k} ${k === 1 ? 'change needs' : 'changes need'} you before revision ${number} can publish.${stays}`, blockers, ledger, warnings };
            }
            return { kind: 'blocked-at-publish', lead: `${k} ${k === 1 ? 'change' : 'changes'} went stale since you checked it.${stays}`, blockers, ledger, warnings };
        }
        case 'CANDIDATE_CHANGED':
            if (pointer && pointer.live.revisionId !== pageActive) {
                return { kind: 'someone-published', live: pointer.live, previous: pointer.previous, by: publisherOf(pointer.activation) };
            }
            return { kind: 'changed', body: changedBody(pointer?.live.number) };
        case 'NO_CHANGES':
            if (pointer) return { kind: 'already-live', live: pointer.live, previous: pointer.previous, by: publisherOf(pointer.activation) };
            break;
        case 'PUBLISHED':
            if (pointer) return { kind: 'published', live: pointer.live, previous: pointer.previous };
            break;
        case 'CATALOG_LOCKED':
        case 'AUTHORED_LOCKED':
            return { kind: 'busy', lock: result.outcome === 'CATALOG_LOCKED' ? 'catalog' : 'authored', since: result.holder?.acquiredAt ?? null, retry: intent };
        default:
            break;
    }
    // Every other stop: the screen read the pointer again, so the facts say whether the new revision went live.
    const number = await draftNumberOf(root, draftId);
    if (intent === 'publish' && pointer && pointer.live.revisionId === draftId) {
        return { kind: 'failed', heading: `Revision ${pointer.live.number} is live, but the publish didn't finish`, body: 'The server log names what failed. Publish again to finish it.', live: pointer.live, previous: pointer.previous, retry: 'publish' };
    }
    const live = pointer ? `Revision ${pointer.live.number} is still live, and visitors see no change. ` : '';
    if (intent === 'validate') {
        const still = pointer ? `Revision ${pointer.live.number} is still live. ` : '';
        return { kind: 'failed', heading: `Checking revision ${number} stopped`, body: `${still}The server log names what failed. Check it again to retry.`, live: null, previous: null, retry: 'validate' };
    }
    return { kind: 'failed', heading: `The publish stopped before revision ${number} went live`, body: `${live}The server log names what failed. Publish again to retry.`, live: null, previous: null, retry: 'publish' };
}

/** The number the page's candidate would get, read again for an answer's sentence. */
async function draftNumberOf(root: string | null, draftId: string): Promise<number> {
    if (root === null) return 0;
    return revisionNumberFor(await listActivations(root).catch(() => []), draftId);
}

async function validateOrPublish(previous: PublishState, form: FormData, intent: 'validate' | 'publish'): Promise<PublishState> {
    const draftId = previewDraftId(text(form, 'draftId'));
    const pageActive = previewDraftId(text(form, 'active'));
    if (draftId === null) return next(previous, intent, { kind: 'changed', body: 'The page sent no draft it previewed, so nothing was published. Load the latest changes.' });
    // Publish waits for a validation of this exact candidate on this page. publish() runs every rule again anyway.
    if (intent === 'publish' && text(form, 'validated') !== draftId) return next(previous, intent, { kind: 'not-validated' });
    const status = dataRootStatus({ write: true });
    if (status.state !== 'ready' || status.root === null) {
        return next(previous, intent, { kind: 'failed', heading: "The data root isn't ready", body: 'Nothing was published. The server log names what failed.', live: null, previous: null, retry: intent });
    }
    const result = await publish({ dataRoot: status.root, actor: WEB_ACTOR, reason: REASON, dryRun: intent === 'validate', expectedRevisionId: draftId });
    // No revalidatePath here: the site reads the active pointer per request, as after a CLI publish, and revalidating
    // would render this page again from the new pointer, as Nothing to publish, in place of the answer.
    try {
        return next(previous, intent, await withHistory(await answerFor(result, intent, draftId, pageActive), status.root, form));
    } catch (error) {
        // An answer's own read failed. The pointer is read again in the answer, so this says nothing about it either way.
        console.error('[curation] The Publish screen could not word an answer:', error);
        const live = result.outcome === 'PUBLISHED' || result.outcome === 'NO_CHANGES' ? 'It may have gone live. ' : '';
        return next(previous, intent, { kind: 'failed', heading: "The screen couldn't read the result", body: `${live}The server log names what failed. Load the page again to see what is live.`, live: null, previous: null, retry: intent });
    }
}

/**
 * 15-4: an answer that moved the pointer, or found it moved, carries History
 * read again, so the section below marks the new live revision and drops
 * Restore from it (spec, History by 16-3 state). Changed meanwhile moved only
 * the candidate, so its History still holds.
 */
async function withHistory(answer: Answer, root: string, form: FormData): Promise<Answer> {
    const moved = answer.kind === 'published' || answer.kind === 'already-live' || answer.kind === 'someone-published' || (answer.kind === 'failed' && answer.live !== null);
    if (!moved) return answer;
    try {
        // Someone else's publish leaves this page's draft pending; this page's own leaves nothing. The bar's form
        // posts how many entries the page shows and the revision it checked, so the answer keeps History as it was.
        const history = await loadHistoryView(root, { draftPending: answer.kind === 'someone-published', shown: numberFrom(text(form, 'historyShown')), check: numberFrom(text(form, 'historyCheck')) });
        return { ...answer, history };
    } catch (error) {
        // The answer stands without it, and History stays as loaded; Restore's precondition still refuses a stale one.
        console.error('[curation] History could not be read again for the answer:', error);
        return answer;
    }
}

const refused = (previous: PublishState, intent: Intent, rowId: string, what: string) =>
    next(previous, intent, { kind: 'fix-refused', rowId, text: `${what} changed since the page loaded, so nothing was written.`, moved: true });

/** A review fix the screen's own rules refuse: the text says why. */
class FixRefused extends Error {}

/**
 * Write `record` as it is, stamping what the curator reviewed, or say why
 * nothing was written. The stamp's base is the live revision the page
 * compared against, so a fix refuses once the pointer has moved since.
 */
async function stamp<T>(
    previous: PublishState,
    form: FormData,
    intent: Intent,
    rowId: string,
    what: string,
    write: (root: string, base: string | null) => Promise<T>,
    done: (written: T, root: string, base: string) => Answer | Promise<Answer> = () => ({ kind: 'fixed', rowId }),
): Promise<PublishState> {
    const status = dataRootStatus({ write: true });
    if (status.state !== 'ready' || status.root === null) return next(previous, intent, { kind: 'fix-refused', rowId, text: "The data root isn't ready, so nothing was written.", retry: true });
    const pageActive = previewDraftId(text(form, 'active'));
    let written: T;
    try {
        const pointer = await readActivePointer(status.root);
        if (pageActive === null || pointer?.revisionId !== pageActive) throw new FixRefused('The live revision changed since the page loaded, so nothing was written.');
        written = await write(status.root, pageActive);
    } catch (error) {
        if (error instanceof FixRefused) return next(previous, intent, { kind: 'fix-refused', rowId, text: error.message });
        if (error instanceof OldValueRefusedError) return next(previous, intent, { kind: 'fix-refused', rowId, text: OLD_REFUSED[error.code], ...(error.code === 'half' ? { retry: true } : {}) });
        if (error instanceof ReviewRefusedError) return reviewRefused(previous, intent, rowId, what, error);
        if (error instanceof AuthoredWriteError && error.code === 'VERSION_CONFLICT') return refused(previous, intent, rowId, what);
        if (error instanceof AuthoredWriteError && error.code === 'AUTHORED_LOCKED') return next(previous, intent, { kind: 'fix-refused', rowId, text: 'Another write holds the working catalog, so nothing was written. Try again in a moment.', retry: true });
        console.error('[curation] A Publish screen review could not be written:', error);
        // The failure names the action that failed (A9 review).
        const failed = intent === 'use-published' ? "The published value couldn't be written" : intent === 'undo-published' ? "Your value couldn't be put back" : intent === 'put-old-back' ? "The old one couldn't be put back" : "The review couldn't be written";
        return next(previous, intent, { kind: 'fix-refused', rowId, text: `${failed}, so nothing changed. The server log names what failed.`, retry: true });
    }
    // A fix changes the review context, so the page reads the ledger again and the curator validates again.
    revalidatePath('/curation/publish');
    return next(previous, intent, await done(written, status.root, pageActive));
}

/**
 * `reviewedAt` is taken before the fresh read that checks the fields, so an
 * inbox replacement observed after that read is newer than the stamp and
 * still reads as `newer-item` (high review N2).
 */
const reviewInputs = (base: string | null, reviewedAt: string, extra: { reviewedValues?: Record<string, string> } = {}) => ({ baseRevisionId: base, origin: 'curator' as const, actor: WEB_ACTOR, reviewedAt, ...extra });

const INBOX_FIRST = 'An Inbox item it rests on needs a decision again, so nothing was written. Decide it in the Inbox first.';

/**
 * The fixes table, enforced in lib/catalog/review-write.ts as well as on the
 * screen (spec decision 3), in the screen's words: no inbox item a stamp
 * names may need a decision, and each field must wait for a reason the fix
 * may clear.
 */
function reviewRefused(previous: PublishState, intent: Intent, rowId: string, what: string, error: ReviewRefusedError): PublishState {
    if (error.code === 'inbox') return next(previous, intent, { kind: 'fix-refused', rowId, text: INBOX_FIRST });
    if (error.code === 'active-moved') return next(previous, intent, { kind: 'fix-refused', rowId, text: 'The live revision changed since the page loaded, so nothing was written.' });
    if (error.code === 'not-clearable' && intent === 'use-published') return next(previous, intent, { kind: 'fix-refused', rowId, text: "This change can't take the published value now, so nothing was written. Load the latest changes." });
    if (error.code === 'conflict') return next(previous, intent, { kind: 'fix-refused', rowId, text: 'This field changed both here and in the live revision, so nothing was written. Keep one value with photos edit, which clears the conflict.' });
    return refused(previous, intent, rowId, what);
}

/** Review and mark description ready: the same photo record with `alt.reviewed: true`, refused when the alt isn't the one shown. */
async function markDescriptionReady(previous: PublishState, form: FormData): Promise<PublishState> {
    const rowId = text(form, 'rowId') ?? '';
    const photoId = text(form, 'photoId') ?? '';
    const version = integer(form, 'version');
    const valueHash = text(form, 'valueHash');
    if (version === null || valueHash === null) return refused(previous, 'mark-description', rowId, 'The description');
    return stamp(previous, form, 'mark-description', rowId, 'The description', async (root, base) => {
        const record = await readAuthoredRecord(root, 'photo', photoId);
        if (record === null || record.version !== version || record.alt?.kind !== 'described' || hashValue(record.alt) !== valueHash) {
            throw new AuthoredWriteError('VERSION_CONFLICT', { kind: 'photo', id: photoId }, 'The description moved.');
        }
        const reviewedAt = new Date().toISOString();
        await checkReviewable(root, { kind: 'photo', id: photoId }, ['alt'], (state) => state.reason === 'generated');
        // The description came from an inbox item, so its new stamp still names that item, and reopening it makes the description stale again.
        const event = record.review?.fields.alt?.event;
        await writeAuthoredRecord({ ...record, alt: { ...record.alt, reviewed: true } }, { expectedVersion: version, root, review: { ...reviewInputs(base, reviewedAt), ...(event ? { event } : {}) } });
    });
}

/** Still right, mark reviewed: the same record, its listed fields stamped against the active revision, refused when a value or the version moved. */
async function markReviewed(previous: PublishState, form: FormData): Promise<PublishState> {
    const rowId = text(form, 'rowId') ?? '';
    const what = `The ${text(form, 'field') ?? 'change'}`;
    const kind = text(form, 'kind') as AuthoredKind | null;
    const id = text(form, 'id') ?? '';
    const version = integer(form, 'version');
    let hashes: Record<string, string> | null = null;
    try {
        const parsed: unknown = JSON.parse(text(form, 'hashes') ?? 'null');
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Object.values(parsed).every((value) => typeof value === 'string')) hashes = parsed as Record<string, string>;
    } catch {
        hashes = null;
    }
    if (kind === null || !AUTHORED_KINDS.includes(kind) || version === null || hashes === null || Object.keys(hashes).length === 0) return refused(previous, 'mark-reviewed', rowId, what);
    const shown = hashes;
    // The fields are the client's to name, so markFieldsReviewed() checks each waits for a reason a review may clear, as photos review's do.
    return stamp(previous, form, 'mark-reviewed', rowId, what, (root, base) => markFieldsReviewed({ root, record: { kind, id }, version, hashes: shown, baseRevisionId: base, actor: WEB_ACTOR }));
}

const ROW_ID_RE = /^chg-[0-9a-f]{16}$/;
const RECORD_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const HASH_RE = /^[0-9a-f]{64}$/;
const NOT_SHOWN = "The page sent a change it didn't show, so nothing was written. Load the latest changes.";

/**
 * A9's Use the published value: the live revision's value of one field back
 * into the draft, through the writer `photos review --use-published` calls.
 * Every field is checked for its shape and capped before the writer sees
 * it, as restoreAction's are, and the writer is the gate: it refuses a field
 * that isn't stale against the live revision nor in conflict, whatever the
 * page offered. The row leaves the ledger, so the answer says what happened.
 */
async function putBackPublished(previous: PublishState, form: FormData): Promise<PublishState> {
    const raw = text(form, 'rowId') ?? '';
    const rowId = ROW_ID_RE.test(raw) ? raw : '';
    const shown = rowId !== '' ? publishedField(form) : null;
    if (!shown) return next(previous, 'use-published', { kind: 'fix-refused', rowId, text: NOT_SHOWN });
    const { kind, id, field } = shown;
    const label = fieldName({ record: { kind, id }, field });
    return stamp(
        previous,
        form,
        'use-published',
        rowId,
        `The ${label}`,
        (root, base) => writePublishedValue({ root, ...writerInput(shown), baseRevisionId: base, actor: WEB_ACTOR }),
        async (record, root, active) => {
            const title = await titleOf(root, record, id);
            const text = `The published ${label} of ${title} is back in the draft.${VALIDATE_AGAIN}`;
            if (!(await canUndoPublished(root, record, field))) return { kind: 'reverted', text };
            const valueHash = hashValue((record as unknown as Record<string, unknown>)[field]);
            return { kind: 'reverted', text, undo: { kind, id, field, version: record.version, valueHash, active, record: `${label} of ${title}`, text: `The published ${label} of ${title} took the place of yours.` } };
        },
    );
}

/** What Use the published value and its undo post about one field, each checked for its shape, or null. */
function publishedField(form: FormData): { kind: AuthoredKind; id: string; field: string; version: number; valueHash: string } | null {
    const kind = text(form, 'kind') as AuthoredKind | null;
    const id = text(form, 'id') ?? '';
    const field = text(form, 'field') ?? '';
    const version = integer(form, 'version');
    const valueHash = text(form, 'valueHash') ?? '';
    const ok = kind !== null && AUTHORED_KINDS.includes(kind) && RECORD_ID_RE.test(id) && (kind !== 'site' || id === 'site') && canUsePublished(kind, field) && version !== null && HASH_RE.test(valueHash);
    return ok ? { kind, id, field, version, valueHash } : null;
}

const writerInput = ({ kind, id, ...rest }: NonNullable<ReturnType<typeof publishedField>>) => ({ record: { kind, id }, ...rest });

/** What an answer calls the record: a photograph with no title goes by its file's name, as its row does. Never its ID. */
async function titleOf(root: string, record: AuthoredRecord, id: string): Promise<string> {
    if (record.kind === 'site') return 'Home';
    return record.kind === 'photo' ? photoName(record, await readRegistry(root).catch(() => null), id) : seriesName(record.title);
}

/** Put it back, after Use the published value: the draft's own value again, waiting for the decision it waited for before (use-published.ts). No row goes with it, so its refusal names none. */
async function undoPublished(previous: PublishState, form: FormData): Promise<PublishState> {
    const shown = publishedField(form);
    if (!shown) return next(previous, 'undo-published', { kind: 'fix-refused', rowId: '', text: NOT_SHOWN });
    const label = fieldName({ record: shown, field: shown.field });
    return stamp(
        previous,
        form,
        'undo-published',
        '',
        `The ${label}`,
        (root, base) => undoPublishedValue({ root, ...writerInput(shown), baseRevisionId: base, actor: WEB_ACTOR }),
        async (record, root, active) => {
            const title = await titleOf(root, record, shown.id);
            return {
                kind: 'reverted',
                ...(text(form, 'photographs') === 'yes' ? { text: `The photographs of ${title} are in the draft again as you had them.` } : {
                // After Put the old one back it's the live value again, which waits for nothing.
                text: (await isLive(root, active, record, shown)) ? `Your ${label} of ${title} is back in the draft, as visitors see it now.` : `Your ${label} of ${title} is back in the draft, and needs your decision again before you publish.` }),
            };
        },
    );
}

/** Whether the draft's value is the one visitors see. False when that can't be read, which promises less. */
async function isLive(root: string, active: string, record: AuthoredRecord, { kind, id, field }: { kind: AuthoredKind; id: string; field: string }): Promise<boolean> {
    const live = await readRevisionFile(root, active).catch(() => null);
    const value = live && authoredFromPublished(record, field, publishedValue(live.content, { record: { kind, id }, field }));
    return value !== null && value.ok && hashValue(value.value) === hashValue((record as unknown as Record<string, unknown>)[field]);
}

const OLD_REFUSED: Record<OldValueRefusedError['code'], string> = {
    'active-moved': 'The live revision changed since the page loaded, so nothing was written.',
    moved: 'It changed again since the page loaded, so nothing was written.',
    back: 'The old one is in the draft already.',
    photographs: 'The draft holds other photographs in this series now, so nothing was written.',
    'new-image': "The photograph has a new image in the draft, which the old one doesn't fit, so nothing was written.",
    inbox: INBOX_FIRST,
    'no-value': "There's no old one to put back, so nothing was written.",
    'in-use': "It's the cover, the opening photograph or a chapter's first photograph in the draft, so nothing was written. Choose another there first.",
    series: "The series it was in isn't published in the draft now, so nothing was written.",
    gone: "Its file isn't in the library now, so nothing was written.",
    half: "It's back in the series it was in, but it couldn't leave the other one, so the draft has it in both. Press again to finish.",
};

/**
 * History's Put the old one back: one cover, one text or one order as the
 * revision before the live one had it, into the draft (old-value.ts). The
 * page names the two revisions and what it showed of the value; the writer
 * reads them itself and refuses when either isn't so any more.
 */
async function putOldBack(previous: PublishState, form: FormData): Promise<PublishState> {
    const kind = text(form, 'kind');
    const id = text(form, 'id') ?? '';
    const field = text(form, 'field') ?? '';
    const before = previewDraftId(text(form, 'before'));
    const [valueHash, oldHash] = [text(form, 'valueHash') ?? '', text(form, 'oldHash') ?? ''];
    if ((kind !== 'series' && kind !== 'photo') || !RECORD_ID_RE.test(id) || !(canPutOldBack(kind, field) || (kind === 'photo' && field === PLACE_FIELD)) || before === null || !HASH_RE.test(valueHash) || !HASH_RE.test(oldHash)) {
        return next(previous, 'put-old-back', { kind: 'fix-refused', rowId: '', text: NOT_SHOWN });
    }
    if (kind === 'photo' && field === PLACE_FIELD) return putPlaceBack(previous, form, { photoId: id, before, valueHash, oldHash });
    const label = fieldName({ record: { kind, id }, field });
    return stamp(
        previous,
        form,
        'put-old-back',
        `old-${kind}-${id}-${field}`,
        `The ${label}`,
        (root, base) => putOldValueBack({ root, record: { kind, id }, field, beforeRevisionId: before, liveRevisionId: base ?? '', valueHash, oldHash, actor: WEB_ACTOR }),
        async ({ record, wrote }, root, active) => {
            const title = await titleOf(root, record, id);
            const text = `The old ${label} of ${title} is back in the draft. Check it, then publish it for visitors to see it.`;
            if (!wrote || !(await canUndoPublished(root, record, field))) return { kind: 'reverted', text };
            return { kind: 'reverted', text, undo: { kind, id, field, version: record.version, valueHash: oldHash, active, record: `${label} of ${title}`, text: `The draft has the old ${label} of ${title} in place of the live one.` } };
        },
    );
}

/**
 * The same button for one photograph: out of the series the live revision
 * added it to, or back in the one it left. A move changes two series, and
 * its answer offers no undo: the newest version of one can't take both back.
 */
async function putPlaceBack(previous: PublishState, form: FormData, { photoId, before, valueHash, oldHash }: { photoId: string; before: string; valueHash: string; oldHash: string }): Promise<PublishState> {
    return stamp(
        previous,
        form,
        'put-old-back',
        `old-photo-${photoId}-${PLACE_FIELD}`,
        'The photograph',
        (root, base) => putPhotographBack({ root, photoId, beforeRevisionId: before, liveRevisionId: base ?? '', valueHash, oldHash, actor: WEB_ACTOR }),
        async ({ from, to, wrote }, root, active) => {
            const [photo, registry] = await Promise.all([readAuthoredRecord(root, 'photo', photoId).catch(() => null), readRegistry(root).catch(() => null)]);
            const name = photoName(photo, registry, photoId);
            const place = to ? `back in ${seriesName(to.title)}, at position ${to.photoIds.indexOf(photoId) + 1} of ${to.photoIds.length}${from ? `, and out of ${seriesName(from.title)}` : ''}` : `out of ${seriesName(from!.title)}`;
            const said = `${name} is ${place}, in the draft. Check it, then publish it for visitors to see it.`;
            const written = from && to ? null : to ?? from;
            if (!wrote || written === null || !(await canUndoPublished(root, written, 'photoIds'))) return { kind: 'reverted', text: said };
            const title = seriesName(written.title);
            return { kind: 'reverted', text: said, undo: { kind: 'series', id: written.id, field: 'photoIds', version: written.version, valueHash: hashValue(written.photoIds), active, record: `photographs of ${title}`, text: `The draft has ${title} ${to ? 'with' : 'without'} ${name}.`, photographs: true } };
        },
    );
}

/** Put it back, on a deleted series' row: what the button on the deleted series' own page does (series-form.ts), against the live revision this page shows. */
async function putBackSeries(previous: PublishState, form: FormData): Promise<PublishState> {
    const raw = text(form, 'rowId') ?? '';
    const rowId = ROW_ID_RE.test(raw) ? raw : '';
    const series = new FormData();
    for (const [name, from] of [['seriesId', 'seriesId'], ['version', 'version'], ['base', 'active']]) series.set(name, text(form, from) ?? '');
    const answer = await runSeriesAction('undelete', series);
    if (answer.status === 'idle') return previous;
    if (answer.status !== 'done') return next(previous, 'put-back-series', { kind: 'fix-refused', rowId, text: answer.message, ...(answer.status === 'busy' ? { retry: true } : {}), ...(answer.status === 'stale' ? { moved: true } : {}) });
    revalidatePath('/curation/publish');
    revalidatePath('/curation/series', 'layout');
    return next(previous, 'put-back-series', { kind: 'reverted', text: `${answer.message}${VALIDATE_AGAIN}` });
}

/**
 * A9's watch: the open page asks every 60 s, and when its tab comes back,
 * which rows are stale now and whether the live revision moved
 * (lib/curation/publish-watch.ts bounds it). requireCurator() first, as
 * every action here, and its refusal is thrown as theirs is (the route
 * inventory's rail): nothing after it runs. The page never sees that
 * notFound(): proxy.ts answers a refused action with a plain 401 or 404
 * before it runs, so the call rejects, Next's client leaves the page as it
 * is for a response that isn't RSC, and the watch counts an error and says
 * nothing (A9 review). It reads the data root as the page does and writes
 * nothing. Input the page didn't send, or a catalog that can't be read,
 * answers `unavailable`, which the watch backs off from.
 */
export async function watchPublish(input: { draftId: unknown; active: unknown } | null): Promise<WatchAnswer> {
    await requireCurator();
    const draftId = previewDraftId(typeof input === 'object' && input !== null && typeof input.draftId === 'string' ? input.draftId : null);
    const active = previewDraftId(typeof input === 'object' && input !== null && typeof input.active === 'string' ? input.active : null);
    if (draftId === null || active === null) return { kind: 'unavailable' };
    try {
        const snapshot = await readSnapshot();
        if (snapshot === null) return { kind: 'unavailable' };
        if (snapshot.pointer.revisionId !== active) return { kind: 'base-moved', live: revisionFacts(snapshot.activations, snapshot.pointer.revisionId) };
        const { ledger } = ledgerOf(snapshot, null);
        const stale = [...ledger.authored, ...ledger.derived].filter((row) => row.review === 'stale').map((row) => ({ rowId: row.id, summary: row.summary }));
        return { kind: 'ok', stale, draftChanged: snapshot.compiled.candidateId !== draftId };
    } catch (error) {
        console.error('[curation] The Publish screen could not check the catalog again:', error);
        return { kind: 'unavailable' };
    }
}

/**
 * Finish what a publish or restore left after visitors got its revision: a
 * rollback to the revision that's already live, which only settles it, as
 * `photos rollback` run again does. It makes no revision and no new entry,
 * and refuses once another revision is live. Publish can't stand in: after a
 * half-done restore the draft compiles to another revision.
 */
async function finish(previous: PublishState, form: FormData): Promise<PublishState> {
    const refuse = (body: string) => next(previous, 'finish', { kind: 'finish-refused', text: body });
    const active = previewDraftId(text(form, 'active'));
    const status = dataRootStatus({ write: true });
    if (status.state !== 'ready' || status.root === null) return refuse("The data root isn't ready, so nothing was written.");
    if (active === null) return refuse('The page sent no live revision, so nothing was written. Load the page again.');
    const result = await rollback({ dataRoot: status.root, revisionId: active, expectedActiveRevisionId: active, actor: WEB_ACTOR, reason: REASON, waitMs: 0 });
    if (result.outcome === 'ACTIVE_CHANGED') return refuse('Another revision went live since the page loaded, so nothing was written. Load the page again.');
    if (result.outcome === 'CATALOG_LOCKED') return refuse('Another publish or restore is running, so nothing was written. Try again once it finishes.');
    if (result.outcome === 'NO_CHANGES' && result.rebased === false) return refuse("Another write holds the working catalog, so your draft hasn't caught up yet. Try again in a moment.");
    if (result.outcome !== 'NO_CHANGES') {
        console.error(`[curation] The Publish screen could not finish the live revision: ${result.outcome}: ${result.message}`);
        return refuse("It couldn't be finished. The server log names what failed.");
    }
    revalidatePath('/curation/publish');
    const live = await pointerFacts(status.root).catch(() => null);
    return next(previous, 'finish', { kind: 'finished', text: live ? `Revision ${live.live.number} is finished. Your draft and History have caught up with it.` : 'It is finished.' });
}

/** The screen's one action: the form's `intent` picks Validate, Publish, or a review fix. */
export async function publishAction(previous: PublishState, form: FormData): Promise<PublishState> {
    await requireCurator();
    const raw = text(form, 'intent');
    const intent = INTENTS.find((entry) => entry === raw) ?? null;
    if (intent === 'validate' || intent === 'publish') return validateOrPublish(previous, form, intent);
    if (intent === 'mark-description') return markDescriptionReady(previous, form);
    if (intent === 'mark-reviewed') return markReviewed(previous, form);
    if (intent === 'finish') return finish(previous, form);
    if (intent === 'use-published') return putBackPublished(previous, form);
    if (intent === 'undo-published') return undoPublished(previous, form);
    if (intent === 'put-back-series') return putBackSeries(previous, form);
    if (intent === 'put-old-back') return putOldBack(previous, form);
    return previous;
}

// 15-4's restore.

const RESTORE_REASON_MAX = 500;
/** A rule ID's shape, `accent.contrast`; the dialog posts one `accept` per box it showed checked. */
const RULE_ID_RE = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)*$/;
const ACCEPT_LENGTH_MAX = 64;
const ACCEPTS_MAX = 16;

/**
 * The `accept` fields as rollback()'s acceptedRules: strings shaped like a
 * rule ID, at most 64 characters and at most 16 of them, deduplicated. The
 * rest are dropped, never echoed. rollback() then accepts only the flagged
 * editorial rules among them, so this shapes the input and isn't the gate.
 * #181's A7: `verify.failed` is dropped too. Its override is the command
 * line's alone, so a post can't carry it.
 */
function acceptedFrom(form: FormData): string[] {
    const ids = form.getAll('accept').filter((value): value is string => typeof value === 'string' && value.length <= ACCEPT_LENGTH_MAX && RULE_ID_RE.test(value) && value !== VERIFY_FAILED_ACCEPT);
    return [...new Set(ids)].slice(0, ACCEPTS_MAX);
}

const restoreState = (previous: RestoreState, answer: RestoreAnswer): RestoreState => ({ serial: previous.serial + 1, answer });

/**
 * History's restore: 15-2's rollback(), as `photos rollback --to <id>
 * --expect-active <id> --yes` runs it, with the actor `curator:web` and the
 * owner's reason. requireCurator() first, before any field is read: a server
 * action is always a mutation, so the boundary checks the session and the
 * Origin. The active revision the dialog showed is the compare-and-swap
 * precondition, and the catalog lock isn't waited for (`waitMs: 0`, as
 * publish() takes it), so a held lock answers at once. A done restore
 * returns the new activation's sequence, and the screen loads
 * `?restored=<sequence>`; every other outcome is an answer in the dialog.
 * #117: the dialog's checked boxes post as `accept`, and rollback() is the
 * gate: a post missing an accept for any flagged editorial rule answers
 * ACCEPTANCE_REQUIRED and writes nothing, whatever the dialog did.
 */
export async function restoreAction(previous: RestoreState, form: FormData): Promise<RestoreState> {
    await requireCurator();
    const revisionId = text(form, 'revisionId') ?? '';
    const expected = text(form, 'expectedActive') ?? '';
    const reason = (text(form, 'reason') ?? '').trim();
    const acceptedRules = acceptedFrom(form);
    const status = dataRootStatus({ write: true });
    const root = status.root;
    const activations = root ? await listActivations(root).catch(() => []) : [];
    const numberOf = (id: string) => (REVISION_ID_RE.test(id) ? revisionNumberFor(activations, id) : 0);
    const facts = { target: numberOf(revisionId), active: numberOf(expected), activeRevisionId: expected, targetRevisionId: revisionId, pointer: null, liveBy: null, holderSince: null, reasons: [], settled: false };
    if (!REVISION_ID_RE.test(revisionId) || !REVISION_ID_RE.test(expected)) return restoreState(previous, { kind: 'result', result: restoreResult('NOT_ELIGIBLE', facts) });
    if (!/\S/.test(reason) || reason.length > RESTORE_REASON_MAX) return restoreState(previous, { kind: 'reason-missing' });
    if (status.state !== 'ready' || root === null) return restoreState(previous, { kind: 'result', result: restoreResult('DATA_ROOT_NOT_READY', facts) });

    const result = await rollback({ dataRoot: root, revisionId, expectedActiveRevisionId: expected, actor: WEB_ACTOR, reason, acceptedRules, waitMs: 0 });
    if (result.outcome === 'ROLLED_BACK' && result.activation) return restoreState(previous, { kind: 'restored', sequence: result.activation.sequence, rebased: result.rebased !== false });

    // Every other answer reads the pointer again, as Publish's do, so the dialog says what's live now.
    const pointer = await pointerFacts(root).catch(() => null);
    const live = pointer?.activation ?? null;
    let reasons: string[] = [];
    if (result.outcome === 'VALIDATION_FAILED') {
        const [target, registry] = await Promise.all([readRevisionFile(root, revisionId).catch(() => null), readRegistry(root).catch(() => null)]);
        const blocking = result.plan?.blocking ?? result.issues.filter((issue) => issue.severity === 'error');
        reasons = blockingReasons(blocking, revisionPhotoNames([target?.content ?? null], registry));
    }
    if (result.outcome === 'ACCEPTANCE_REQUIRED') {
        const titles = result.plan?.seriesTitles ?? {};
        // Both revisions' addresses, so #5's address changes say from where to where.
        const content = (id: string | undefined) => (id ? readRevisionFile(root, id).then((file) => file?.content.series ?? [], () => []) : Promise.resolve([]));
        const [live, target] = await Promise.all([content(result.plan?.active?.revisionId), content(result.plan?.target?.revisionId)]);
        reasons = editorialWords(result.plan?.issues ?? [], result.unaccepted ?? [], (seriesId) => titles[seriesId] || `Series ${seriesId.slice(4, 12)}`, { live, target });
    }
    // The expected stops, which the dialog explains, aren't logged.
    // A record that can't be read is an expected stop too, but only the log can say why, since History offers no override.
    const expectedStops = ['NO_CHANGES', 'ACTIVE_CHANGED', 'CATALOG_LOCKED', 'VALIDATION_FAILED', 'ACCEPTANCE_REQUIRED', 'VERIFY_FAILED'];
    if (!expectedStops.includes(result.outcome) || result.plan?.verify?.reason === 'record-damaged') {
        console.error(`[curation] A restore from the Publish screen stopped: ${result.outcome}: ${result.message}`);
    }
    return restoreState(previous, {
        kind: 'result',
        result: restoreResult(result.outcome, {
            ...facts,
            pointer: pointer ? { revisionId: pointer.live.revisionId, number: pointer.live.number || null } : null,
            liveBy: live ? { actor: live.actor, kind: live.kind, at: live.committedAt ?? live.startedAt } : null,
            holderSince: result.holder?.acquiredAt ?? null,
            reasons,
            settled: Boolean(result.recovery?.committed),
            // A press whose answer was lost, or one that stopped halfway, made the entry with this reason.
            reasonSaved: live?.kind === 'rollback' && live.actor === WEB_ACTOR && live.revisionId === revisionId && live.reason === reason,
            ...(result.plan?.verify ? { verify: result.plan.verify.reason } : {}),
        }),
    });
}
