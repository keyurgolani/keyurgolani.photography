import { PHOTO_ID_RE } from '../identity/ids';
import { readRegistry } from '../identity/registry';
import { checkText } from '../catalog/edit-fields';
import { noteHandMade, stampsOf } from '../catalog/review';
import { readReviewBackfill } from '../catalog/review-backfill';
import { parseAuthoredRecord, REVISION_ID_RE } from '../catalog/schema';
import type { AuthoredPhoto, FieldReview } from '../catalog/types';
import { authoredRecordDir, readActivePointer, readAuthoredRecord, RecordUnusableError } from '../catalog/working-layer';
import { AUTHORED_LEASE_MS, AUTHORED_LOCK, AUTHORED_WAIT_MS, AuthoredWriteError, writeAuthoredRecord } from '../catalog/working-layer-writer';
import { canonicalJson } from '../storage/canonical';
import { configuredLibraryRoot, dataRootStatus } from '../storage/config';
import { readDocumentVersion } from '../storage/document';
import { LockLostError, LockTimeoutError, withLock } from '../storage/lock';
import { printable, scrub } from './commands';
import { couldntFinish } from './failure';
import { photoName } from './inbox';
import { WEB_ACTOR } from './inbox-form';
import { plainer } from './text';
import { BUSY_ANSWER, NOTHING_PUBLIC, type PhotoWords, type WordsActionKind, type WordsActionState, type WordsField } from './series-view';

/**
 * A placed photograph's title, description, caption and location, changed from its row
 * on a series' page, where before they could only be changed by reopening
 * its Inbox item. app/curation/series/actions.ts calls runWordsAction() only
 * after requireCurator() lets the request in.
 *
 * It writes the photo record as `photos edit` does: the text cleaned by
 * checkText(), the record's version and the live revision checked under one
 * hold of the authored lock, and only the fields that changed stamped as the
 * curator's review. A suggested description that's left as it was stays a
 * suggestion. The credit isn't this form's, so nothing else the form sends
 * is read. Nothing is public until Publish.
 *
 * The location is the published place name, under the same rules, and only
 * what the owner types: nothing here reads the file or the watcher's facts.
 * Coordinates typed there are refused, which `photos edit` leaves to them.
 *
 * `back` takes back the save that made the version it names, and only while
 * that's still the newest: the version before it holds the words, their
 * review, and the carry-over marker, and each goes back as it was, in a new
 * version, so nothing counts as reviewed for having been put back.
 */

/** The words a photo record holds, for its row's form. */
export function photoWords(photo: AuthoredPhoto | undefined): PhotoWords | null {
    if (!photo) return null;
    const { alt } = photo;
    return {
        version: photo.version,
        title: photo.title ?? '',
        description: alt?.kind === 'described' ? alt.text : '',
        decorative: alt?.kind === 'decorative',
        suggested: alt?.kind === 'described' && !alt.reviewed,
        caption: photo.caption ?? '',
        location: photo.location ?? '',
    };
}

const NOTHING = 'Nothing was written.';
const STALE = 'This photograph changed since the page loaded, so nothing was written. Refresh to see what it holds now, and edit it again.';
const MOVED = 'A publish or rollback happened since the page loaded, so nothing was written. Refresh the page and try again.';
const REFUSED = "The photograph can't be saved as it stands, so nothing was written. The server log names the problem.";

/** An answer that wrote nothing, thrown from where it's found out. */
class NotWritten extends Error {
    constructor(readonly status: 'invalid' | 'unchanged' | 'stale' | 'refused', message: string, readonly field?: WordsField) {
        super(message);
    }
}

const invalid = (message: string, field?: WordsField): never => {
    throw new NotWritten('invalid', message, field);
};

function text(form: FormData, name: string): string {
    const value = form.get(name);
    return typeof value === 'string' ? value : invalid('The form is missing a field. Refresh the page.');
}

/** The record's own field names, as the form names and words them. */
const FIELDS: Record<string, { field: WordsField; label: string }> = {
    title: { field: 'title', label: 'The title' },
    'alt.text': { field: 'description', label: 'The description' },
    caption: { field: 'caption', label: 'The caption' },
    location: { field: 'location', label: 'The location' },
};

/** The form's words, cleaned as `photos edit` cleans them, and refused by the first field at fault. */
function cleaned(form: FormData): { title: string; alt: AuthoredPhoto['alt']; caption: string; location: string } {
    const decorative = text(form, 'decorative') === 'on';
    const words = { title: text(form, 'title'), alt: { kind: 'described' as const, text: decorative ? '' : text(form, 'description'), reviewed: true }, caption: text(form, 'caption'), location: text(form, 'location') };
    const found = checkText(words, 'photo').map((problem) => {
        const name = problem.split(' ', 1)[0];
        return { ...FIELDS[name], problem: plainer(problem.slice(name.length), text(form, FIELDS[name].field)) };
    });
    if (found.length > 0) invalid(`${found.map(({ label, problem }) => `${label}${problem}`).join(' ')} ${NOTHING}`, found[0].field);
    return { ...words, alt: decorative ? { kind: 'decorative' } : words.alt.text === '' ? null : words.alt };
}

/** Degrees, two decimal numbers together, or a plus code: a point on a map, not the name of a place. */
const COORDINATES = /\d\s*°|\d{1,3}\.\d{2,}\s*[NSEW]?\s*[,;\s]\s*[-+]?\d{1,3}\.\d{2,}|\b[2-9CFGHJMPQRVWX]{4,8}\+[2-9CFGHJMPQRVWX]{2,}/i;

/** The record with the form's words in. An empty title, caption or location is none. */
function withWords(current: AuthoredPhoto, { title, alt, caption, location }: ReturnType<typeof cleaned>): AuthoredPhoto {
    const next = { ...current };
    if (title === '') delete next.title;
    else next.title = title;
    if (caption === '') delete next.caption;
    else next.caption = caption;
    if (location !== (current.location ?? '') && COORDINATES.test(location)) invalid(`The location is the name of a place, so it can't hold coordinates. ${NOTHING}`, 'location');
    if (location === '') delete next.location;
    else next.location = location;
    // The same words keep the review they have, so saving a title never reviews a suggested description.
    next.alt = current.alt?.kind === 'described' && alt?.kind === 'described' && current.alt.text === alt.text ? current.alt : alt;
    if (canonicalJson(next) === canonicalJson(current)) throw new NotWritten('unchanged', 'Nothing changed, so there is nothing to save.');
    return next;
}

/** What a save changes: the words, and the carry-over marker a description takes off. */
const WORDS = ['title', 'alt', 'caption', 'location', 'carryOver'] as const;
const SAVED_WITH = new Set<string>([...WORDS, 'version', 'review']);

/** The record as it was before version `now.version`, when that version is a change of words and nothing else. */
async function before(root: string, now: AuthoredPhoto): Promise<AuthoredPhoto | null> {
    const stored = now.version > 1 ? await readDocumentVersion(authoredRecordDir(root, 'photo', now.id), now.version - 1) : null;
    const parsed = stored && parseAuthoredRecord('photo', stored.value);
    if (!stored || !parsed?.ok) return null;
    const was = parsed.value as AuthoredPhoto;
    noteHandMade(was, stored.handMade);
    const rest = (record: AuthoredPhoto) => canonicalJson(Object.fromEntries(Object.entries(record).filter(([key]) => !SAVED_WITH.has(key))));
    return rest(was) === rest(now) ? was : null;
}

let serial = 0;

export interface WordsActionOptions {
    actor?: string;
    /** How long to wait for the authored lock. Defaults to the writer's 10 s. */
    waitMs?: number;
}

/** Save a photograph's words, or put back what a save changed. Never throws for anything the form or the data holds; every answer is a state the page shows, with no ID or host path in it. */
export async function runWordsAction(form: unknown, options: WordsActionOptions = {}): Promise<WordsActionState> {
    serial += 1;
    let photoId: string | null = null;
    let action: WordsActionKind = 'save';
    const hidden = () => [dataRootStatus().root, configuredLibraryRoot()];
    const answer = (status: Exclude<WordsActionState, { status: 'idle' }>['status'], message: string, field?: WordsField): WordsActionState => ({ status, action, photoId, message: scrub(message, hidden()), ...(field ? { field } : {}), serial });
    try {
        if (!(form instanceof FormData)) return answer('invalid', 'The form was empty. Refresh the page.');
        if (form.get('op') === 'back') action = 'back';
        const id = text(form, 'photoId');
        if (!PHOTO_ID_RE.test(id)) invalid('The form names no photograph. Refresh the page.');
        photoId = id;
        const version = text(form, 'version');
        if (!/^[1-9]\d{0,9}$/.test(version)) invalid('The form carries no version of the photograph. Refresh the page.');
        const carried = text(form, 'base');
        if (carried !== 'none' && !REVISION_ID_RE.test(carried)) invalid('The form carries no live revision. Refresh the page.');
        const base = carried === 'none' ? null : carried;
        const words = action === 'save' ? cleaned(form) : null;
        const status = dataRootStatus({ versioned: true });
        if (status.state !== 'ready' || status.root === null) return answer('failed', `The data root is ${status.state}. ${NOTHING}`);
        const root = status.root;
        const saved = await withLock(AUTHORED_LOCK, { root, leaseMs: AUTHORED_LEASE_MS, waitMs: options.waitMs ?? AUTHORED_WAIT_MS }, async (lock) => {
            if (((await readActivePointer(root))?.revisionId ?? null) !== base) throw new NotWritten('stale', MOVED);
            const current = await readAuthoredRecord(root, 'photo', id);
            if (current === null || current.version !== Number(version)) throw new NotWritten('stale', STALE);
            const review = { baseRevisionId: base, origin: 'curator' as const, actor: options.actor ?? WEB_ACTOR, reviewedAt: new Date().toISOString() };
            if (words) {
                const next = withWords(current, words);
                // The words came from an inbox item, so their new stamps still name it, and reopening it makes them stale again.
                const stamps = current.review?.fields;
                const event = stamps?.alt?.event ?? stamps?.title?.event ?? stamps?.caption?.event ?? stamps?.location?.event;
                lock.signal.throwIfAborted();
                return writeAuthoredRecord(next, { expectedVersion: current.version, root, lock, review: { ...review, ...(event ? { event } : {}) } });
            }
            const was = await before(root, current);
            if (was === null) throw new NotWritten('refused', `The words from before aren’t kept any more, so they can’t be put back. ${NOTHING}`);
            const stamps = stampsOf(was, undefined, undefined, await readReviewBackfill(root));
            const next: Record<string, unknown> = { ...current };
            for (const key of WORDS) {
                if (was[key] === undefined) delete next[key];
                else next[key] = was[key];
            }
            const putBack: Record<string, FieldReview | null> = Object.fromEntries(['title', 'alt', 'caption', 'location'].map((field) => [field, stamps[field] ?? null]));
            lock.signal.throwIfAborted();
            return writeAuthoredRecord(next as unknown as AuthoredPhoto, { expectedVersion: current.version, root, lock, carryOver: was.carryOver !== undefined, review: { ...review, putBack } });
        });
        // A photograph carried over from the legacy Gallery may go without one until it's written.
        const waits = saved.alt === null && saved.carryOver === undefined ? ' Publishing waits until it has a description or is marked decorative.' : '';
        // By name, since the next photograph's words may be open by the time it's read.
        const registry = await readRegistry(root).catch(() => null);
        const name = saved.title?.trim() || registry?.photos[id] ? printable(photoName(saved, registry, id)) : 'this photograph';
        return answer('done', `${action === 'back' ? `Put the words of ${name} back as they were.` : `Saved the words of ${name} to the draft.`}${waits} ${NOTHING_PUBLIC}`);
    } catch (error) {
        if (error instanceof NotWritten) return answer(error.status, error.message, error.field);
        if (error instanceof LockTimeoutError || error instanceof LockLostError) return answer('busy', BUSY_ANSWER);
        if (error instanceof RecordUnusableError) {
            console.warn(`[curation] The words of ${photoId} found it unusable: ${scrub(error.message, hidden())}`);
            return answer('failed', `This photograph can't be read, so nothing was written. The server log names the problem.`);
        }
        if (error instanceof AuthoredWriteError) {
            if (error.code === 'VERSION_CONFLICT') return answer('stale', STALE);
            if (error.code === 'AUTHORED_LOCKED' || error.code === 'LOCK_NOT_HELD') return answer('busy', BUSY_ANSWER);
            if (error.code === 'DATA_ROOT_NOT_READY') return answer('failed', "The data root isn't ready, so nothing was written.");
            // The writer's own words name the record by ID and its issues by field key, so they stay in the server log.
            const issues = error.issues?.map((issue) => `${issue.path || '(the record)'}: ${issue.message}`).join('; ') ?? '';
            console.warn(`[curation] The words of ${photoId} were refused: ${scrub(`${error.message} ${issues}`, hidden())}`);
            return answer('refused', REFUSED);
        }
        // The server log keeps what the answer leaves out (failure.ts).
        console.error(`[curation] The words of ${photoId ?? 'a photograph'} failed:`, error);
        return answer('failed', couldntFinish('curator', 'photograph', error));
    }
}
