import { DELETED_BY, isDeletedSeries } from '../catalog/deleted-series';
import { checkText, editable, newSeries } from '../catalog/edit-fields';
import { listActivations, readRevisionFile } from '../catalog/repository';
import { withReturning } from '../catalog/order';
import { hashValue, noteHandMade, stampsOf } from '../catalog/review';
import { readReviewBackfill } from '../catalog/review-backfill';
import { titleKey } from '../catalog/rules';
import { CARRY_OVER_SERIES_ID, MAX_SLUG_LENGTH, parseAuthoredRecord, RESERVED_SLUGS, REVISION_ID_RE, SERIES_ID_RE, SLUG_RE } from '../catalog/schema';
import type { AuthoredKind } from '../catalog/schema';
import type { AuthoredRecord, AuthoredSeries, AuthoredSeriesInput, AuthoredSite, AuthoredSiteInput, FieldReview, RevisionContent } from '../catalog/types';
import { authoredRecordDir, readActivePointer, readAuthoredRecord, readAuthoredSeries, RecordUnusableError } from '../catalog/working-layer';
import { AUTHORED_LEASE_MS, AUTHORED_LOCK, AUTHORED_WAIT_MS, AuthoredWriteError, writeAuthoredRecord } from '../catalog/working-layer-writer';
import { readRegistry } from '../identity/registry';
import { canonicalJson } from '../storage/canonical';
import { configuredLibraryRoot, dataRootStatus } from '../storage/config';
import { readDocumentVersion } from '../storage/document';
import { LockLostError, LockTimeoutError, withLock, type LockContext } from '../storage/lock';
import { scrub } from './commands';
import { couldntFinish } from './failure';
import { photoThumbnail } from './inbox';
import { WEB_ACTOR } from './inbox-form';
import { madeBefore, noteMade, SERIES_KEY_RE } from './series-made';
import { seriesOrderView, workOrderView } from './series-order';
import { plainer } from './text';
import {
    backAnswer,
    BUSY_ANSWER,
    DONE_ANSWER,
    FIELD_LABEL,
    MADE_BY_DELETE_RE,
    photoCountLabel, seriesName,
    STALE_ANSWER,
    VISIBILITIES,
    type SeriesActionKind,
    type SeriesActionState,
    type SeriesDetail,
    type SeriesField,
    type SeriesOrderView,
    type SeriesRow,
    type SeriesVisibility,
    type WorkOrderView,
} from './series-view';

/**
 * #150's 2a: the curator's Series screen, read from the working layer, and
 * its two forms, written through `photos edit`'s own path.
 * app/curation/series/actions.ts calls runSeriesAction() only after
 * requireCurator() lets the request in.
 *
 * New series opens from edit-fields.ts's newSeries(), as `photos edit
 * <seriesId>` does for a series with no record, with the title the curator
 * typed. Its ID and slug come from the web address typed, or from the
 * title, made unique among every series' slugs and old slugs, and its ID
 * matches SERIES_ID_RE.
 *
 * A series' page edits what `photos edit` shows of it (editable()), and only
 * its title, statements and visibility: the order, the cover, the opening
 * photograph and the chapters are 2b's, through `photos sequence`' path in
 * series-order.ts, and the photographs and the carry-over marker are never
 * this form's, so whatever else a form sends is not read. Both forms clean those three texts, and only those, with
 * edit-fields.ts's checkText(), so the curator and the CLI store the same
 * text and the chapters stay as `photos sequence` stored them. Both save
 * with writeAuthoredRecord() under the version the page showed, so a series
 * that moved since is `stale` and nothing is written.
 *
 * Each form also carries the live revision the page showed, which the
 * write's review stamps name. Under one hold of the authored lock, a save
 * checks that revision is still live, New series reads every series' slug
 * and picks its own, and the writer commits, so a publish, a rollback or a
 * series made in between answers `stale` or takes the next free slug.
 * Nothing is public until Publish.
 *
 * Delete, on a series' page, takes a series with no photographs out of the
 * draft (deletedSeries()): off Work and Home, then hidden, stamped as deleted
 * (lib/catalog/deleted-series.ts), so no screen shows it, while its record,
 * and every revision that published it, stays. Until that's published, Put it
 * back undoes it (undeleted()).
 *
 * New series also carries a random key the form keeps until it hears that a
 * series was made (series-made.ts), so pressing again after a lost answer
 * gets the series the first press made.
 */

class SeriesFormError extends Error {
    /** The field the refusal is about, so the page shows it beside that field. */
    readonly field: SeriesField | undefined;

    constructor(message: string, field?: SeriesField) {
        super(message);
        this.field = field;
    }
}

const NOTHING = 'Nothing was written.';

const invalid = (message: string, field?: SeriesField): never => {
    throw new SeriesFormError(message, field);
};

function field(form: FormData, name: string): string | null {
    const value = form.get(name);
    if (value === null) return null;
    // Not by its name: a form key is no word of the page's.
    if (typeof value !== 'string') return invalid("The form sent something that isn't text. Refresh the page.");
    return value;
}

/** The series a page's form names, and the version the page showed. */
function seriesFields(form: FormData): { seriesId: string; expectedVersion: number } {
    const seriesId = field(form, 'seriesId') ?? '';
    if (!SERIES_ID_RE.test(seriesId)) invalid('The form names no series. Refresh the page.');
    const version = field(form, 'version') ?? '';
    if (!/^[1-9]\d{0,9}$/.test(version)) invalid('The form carries no series version. Refresh the page.');
    return { seriesId, expectedVersion: Number(version) };
}

/** The live revision the page showed: `none` before the first publish, or a revision ID. */
function baseFrom(form: FormData): string | null {
    const base = field(form, 'base') ?? '';
    if (base !== 'none' && !REVISION_ID_RE.test(base)) invalid('The form carries no live revision. Refresh the page.');
    return base === 'none' ? null : base;
}

const TEXT_FIELDS = ['title', 'statement', 'shortStatement'] as const;
type TextField = (typeof TEXT_FIELDS)[number];

/** Thrown for a refusal the page words itself, with nothing more specific to say. */
class RefusedSeries extends Error {}

/** What a refusal says when its own words would name an ID, a field key, or a file. */
const REFUSED = "The series can't be saved as it stands, so nothing was written. The server log names the problem.";

/**
 * The form's text, cleaned by checkText() as `photos edit` cleans it: only these fields, so nothing else of the
 * record, such as a chapter title `photos sequence` stored, is cleaned or judged here. A problem is worded by the
 * field's label and shown by the first field named. One about anything else, which checkText() has no rule for
 * here today, gets the plain refusal, so its key stays in the server log.
 */
function cleaned<V extends Partial<Record<TextField, string>>>(values: V): V {
    const text: Record<string, unknown> = { ...values };
    const problems = checkText(text, 'series');
    if (problems.length === 0) return text as V;
    let first: SeriesField | undefined;
    const worded: string[] = [];
    for (const problem of problems) {
        const name = TEXT_FIELDS.find((key) => problem.startsWith(`${key} `));
        if (name === undefined) {
            console.warn(`[curation] A series form's text was refused: ${problem}`);
            throw new RefusedSeries(REFUSED);
        }
        first ??= name;
        worded.push(`${FIELD_LABEL[name]}${plainer(problem.slice(name.length), values[name] ?? '')}`);
    }
    return invalid(`${worded.join(' ')} ${NOTHING}`, first);
}

/**
 * Every slug and old slug the working layer's series answer to, and their IDs. A series that can't be read could
 * answer to any slug, so New series is refused until it's fixed, rather than risk a slug a publish would refuse.
 */
async function taken(root: string): Promise<{ series: AuthoredSeries[]; slugs: Set<string>; ids: Set<string> }> {
    const { series, problems } = await readAuthoredSeries(root);
    const unreadable = problems.filter((problem) => problem.kind === 'series');
    if (unreadable.length > 0) {
        console.warn(`[curation] New series was refused while ${unreadable.map((problem) => `${problem.id} (${problem.reason})`).join(', ')} can't be read.`);
        throw new RefusedSeries(`A series can't be read, so a new one's web address can't be checked against it. ${NOTHING} The server log names it.`);
    }
    return { series, slugs: new Set(series.flatMap((entry) => [entry.slug, ...entry.slugAliases])), ids: new Set(series.map((entry) => entry.id)) };
}

const reserved = (slug: string) => (RESERVED_SLUGS as readonly string[]).includes(slug);

/** Latin letters NFKD leaves whole, as a web address spells them. Uppercase ones are lowercased first. */
const SPELLED: Record<string, string> = { ł: 'l', ø: 'o', æ: 'ae', ß: 'ss', đ: 'd', ð: 'd', þ: 'th', œ: 'oe', ı: 'i' };

/**
 * A title's words as a slug: lowercase, accents dropped, the letters in SPELLED spelled out, then letters and digits
 * joined by single hyphens, short enough for a suffix. A title with a letter or digit that still isn't a-z or 0-9,
 * such as one in another script, asks for a web address instead, so none is made from what's left.
 */
function slugFromTitle(title: string): string {
    const latin = title.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[łøæßđðþœı]/g, (letter) => SPELLED[letter]);
    if (/[\p{L}\p{N}]/u.test(latin.replace(/[a-z0-9]/g, ''))) invalid(`Some of the title's letters can't go in a web address. Type one. ${NOTHING}`, 'slug');
    const words = latin.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return words.slice(0, MAX_SLUG_LENGTH - 4).replace(/-+$/, '');
}

/** The first of `base`, `base-2`, `base-3` … that `free` takes. */
function firstFree(base: string, free: (candidate: string) => boolean): string {
    if (free(base)) return base;
    for (let n = 2; ; n++) if (free(`${base}-${n}`)) return `${base}-${n}`;
}

/** New series' slug: the one typed, which must be free, or one made from the title, made free. */
function slugFrom(typed: string, title: string, used: Set<string>, deleted: Set<string>): string {
    if (typed !== '') {
        if (!SLUG_RE.test(typed) || typed.length > MAX_SLUG_LENGTH) invalid(`A web address is lowercase letters and digits in words joined by single hyphens, at most ${MAX_SLUG_LENGTH} characters. ${NOTHING}`, 'slug');
        if (reserved(typed)) invalid(`The site keeps /${typed} for its own pages. Choose another web address. ${NOTHING}`, 'slug');
        // One the delete made up was never public, so no revision can bring a series back there.
        if (deleted.has(typed) && MADE_BY_DELETE_RE.test(typed)) invalid(`That web address is taken. Choose another. ${NOTHING}`, 'slug');
        if (deleted.has(typed)) invalid(`A series you deleted had that web address, and restoring an old revision can bring it back, so it's kept. Choose another. ${NOTHING}`, 'slug');
        if (used.has(typed)) invalid(`Another series has that web address already. Choose another. ${NOTHING}`, 'slug');
        return typed;
    }
    const base = slugFromTitle(title);
    if (base === '') invalid(`The title has no letters or digits to make a web address from. Type one. ${NOTHING}`, 'slug');
    return firstFree(base, (candidate) => !reserved(candidate) && !used.has(candidate));
}

/** New series' ID: `ser_` and its slug, cut to fit SERIES_ID_RE, and made free among the IDs the working layer holds. */
function idFor(slug: string, ids: Set<string>): string {
    const stem = slug.length >= 2 ? slug.slice(0, 56).replace(/-+$/, '') : `${slug}-series`;
    return `ser_${firstFree(stem, (candidate) => !ids.has(`ser_${candidate}`))}`;
}

/** New series' fields, read and cleaned before the lock: the title, the web address typed, if any, and the form's key, which one without it, as a script's, does without. */
function createFields(form: FormData): { title: string; typed: string; key: string | null } {
    const { title } = cleaned({ title: field(form, 'title') ?? '' });
    if (title === '') invalid(`A new series needs a title. ${NOTHING}`, 'title');
    const key = field(form, 'key');
    if (key !== null && !SERIES_KEY_RE.test(key)) invalid(`The form carries no key of its own. Refresh the page.`);
    return { title, typed: (field(form, 'slug') ?? '').trim(), key };
}

/**
 * New series: newSeries()'s draft, with the cleaned title, under a slug and ID free among every series, and any series
 * with that title already, and a deleted one that keeps the address the title makes, for the answer to name. Run under the authored lock.
 */
async function created(root: string, { title, typed }: { title: string; typed: string }): Promise<{ record: AuthoredSeriesInput; twin: AuthoredSeries | null; keeps: AuthoredSeries | null }> {
    const used = await taken(root);
    const slug = slugFrom(typed, title, used.slugs, new Set(used.series.filter(isDeletedSeries).flatMap((entry) => [entry.slug, ...entry.slugAliases])));
    const record = { ...newSeries(idFor(slug, used.ids)), title, slug };
    // Said only where the address wasn't the curator's own words: the title's would have been the deleted one's.
    const wanted = typed === '' ? slugFromTitle(title) : slug;
    const keeps = wanted === slug ? null : used.series.find((entry) => isDeletedSeries(entry) && [entry.slug, ...entry.slugAliases].includes(wanted)) ?? null;
    return { record: record as unknown as AuthoredSeriesInput, keeps, twin: used.series.find((entry) => !isDeletedSeries(entry) && titleKey(entry.title) === titleKey(title)) ?? null };
}

/** Thrown for a save of what's stored already. No one's mistake, so it isn't a refusal. */
class UnchangedSeries extends Error {}

/** Thrown for a series that moved or went since the page loaded. */
class StaleSeries extends Error {}

/** A series' page: the record as `photos edit` opens it, with the four fields the form edits. */
async function edited(form: FormData, root: string, seriesId: string, expectedVersion: number): Promise<{ record: AuthoredSeriesInput; current: AuthoredSeries }> {
    const values = Object.fromEntries(TEXT_FIELDS.map((name) => [name, field(form, name)])) as Record<TextField, string | null>;
    const visibility = field(form, 'visibility');
    if (Object.values(values).some((value) => value === null) || visibility === null) invalid('The form is missing a field. Refresh the page.');
    if (!(VISIBILITIES as readonly string[]).includes(visibility as string)) invalid(`Choose Published, Draft or Hidden. ${NOTHING}`, 'visibility');
    const current = await readAuthoredRecord(root, 'series', seriesId);
    if (current === null || isDeletedSeries(current)) throw new StaleSeries(GONE);
    if (current.version !== expectedVersion) throw new StaleSeries(STALE_ANSWER);
    const opened = editable(current);
    const record: Record<string, unknown> = { ...opened, ...cleaned(values as Record<TextField, string>), visibility: visibility as SeriesVisibility };
    // Compared as values, as `photos edit` does, so text the cleaning stores as it is already is no change.
    if (canonicalJson(record) === canonicalJson(opened)) throw new UnchangedSeries('Nothing changed, so there is nothing to save.');
    return { record: record as unknown as AuthoredSeriesInput, current };
}

const GONE = 'This series was deleted, so nothing was written. Refresh to see it, with any words you typed here.';

const NOT_THERE = 'The draft holds no such series, so nothing was written. Refresh the page.';

const NOT_KEPT = "The delete was published, or a revision was restored since, so it can't be put back here. Nothing was written. Refresh to see it as it is now.";

const MOVED = 'A publish or rollback happened since the page loaded, so nothing was written. Refresh the page and try again.';

/** Whether any revision ever published the series. One that can't be read may have. */
async function everPublished(root: string, seriesId: string): Promise<boolean> {
    try {
        const revisions = new Set((await listActivations(root)).map((activation) => activation.revisionId));
        for (const revisionId of revisions) {
            const revision = await readRevisionFile(root, revisionId);
            if (revision === null || revision.content.series.some((entry) => entry.id === seriesId)) return true;
        }
        return false;
    } catch (error) {
        console.warn(`[curation] A revision can't be read, so a deleted series keeps its web address: ${scrub((error as Error).message, [root])}`);
        return true;
    }
}

/** What went with the series, as the page asked it: each `yes` or `no`, so the question is still true when it's answered. */
function asked(form: FormData): { onWork: boolean; onHome: boolean } {
    const [work, home] = [field(form, 'onWork'), field(form, 'onHome')];
    if (![work, home].every((value) => value === 'yes' || value === 'no')) invalid('The form is missing a field. Refresh the page.');
    return { onWork: work === 'yes', onHome: home === 'yes' };
}

/**
 * Delete a series, under the authored lock, from the records as they are there. The site record goes first, so a stop
 * between the two leaves a series that's off Work and Home, never a list that names a deleted one. A series no revision
 * ever published gives its web address up too, for another to use; one that was public keeps it, since a restore can
 * bring it back there.
 */
async function deletedSeries(form: FormData, root: string, { seriesId, expectedVersion }: { seriesId: string; expectedVersion: number }, wasPublic: boolean, lock: LockContext, review: { baseRevisionId: string | null; origin: 'curator'; actor: string; reviewedAt: string }): Promise<AuthoredSeries> {
    const current = await readAuthoredRecord(root, 'series', seriesId);
    if (current === null) throw new StaleSeries(GONE);
    // The press before this one did it, and its answer was lost, or another tab did.
    if (isDeletedSeries(current)) return current;
    if (current.photoIds.length > 0) throw new StaleSeries(`This series holds ${photoCountLabel(current.photoIds.length).toLowerCase()} now, so it wasn't deleted. ${NOTHING} Refresh to see ${current.photoIds.length === 1 ? 'it' : 'them'}.`);
    if (current.version !== expectedVersion) throw new StaleSeries(STALE_ANSWER);
    const site = await readAuthoredRecord(root, 'site', 'site');
    const shown = asked(form);
    const [onWork, onHome] = [site?.seriesOrder.includes(seriesId) ?? false, site?.featuredSeriesIds.includes(seriesId) ?? false];
    if (onWork !== shown.onWork || onHome !== shown.onHome) throw new StaleSeries(`This series' place on Work or Home changed since the page loaded, so it wasn't deleted. ${NOTHING} Refresh to see what goes with it now.`);
    let slug = current.slug;
    if (!wasPublic) {
        const { series, problems } = await readAuthoredSeries(root);
        const slugs = new Set(series.flatMap((entry) => [entry.slug, ...entry.slugAliases]));
        // One that can't be read could have the new address already, so this one keeps its own.
        if (!problems.some((problem) => problem.kind === 'series')) slug = firstFree(`${current.slug.slice(0, MAX_SLUG_LENGTH - 12).replace(/-+$/, '')}-deleted`, (candidate) => !slugs.has(candidate));
    }
    if (site && (onWork || onHome)) {
        const others = (ids: readonly string[]) => ids.filter((id) => id !== seriesId);
        await writeAuthoredRecord({ ...site, seriesOrder: others(site.seriesOrder), featuredSeriesIds: others(site.featuredSeriesIds) } as AuthoredSiteInput, { expectedVersion: site.version, root, lock, review });
    }
    // Nothing is left to settle in a series that's gone, so what a restore left in conflict goes too.
    const record = { ...editable(current), slug, ...(wasPublic ? {} : { slugAliases: [] }), visibility: 'hidden' } as Record<string, unknown>;
    delete record.conflicts;
    try {
        // Stamped even where it was hidden already: the stamp is what says it's deleted.
        return await writeAuthoredRecord(record as unknown as AuthoredSeriesInput, { expectedVersion, root, lock, review: { ...review, actor: DELETED_BY, reviewedValues: { visibility: hashValue('hidden') } } });
    } catch (error) {
        if (!onWork && !onHome) throw error;
        console.error(`[curation] ${seriesId} came off Work and Home, but deleting it failed:`, error);
        const from = [onWork ? 'Work' : '', onHome ? 'Home' : ''].filter(Boolean).join(' and ');
        throw new StaleSeries(`The series came off ${from}, but deleting it stopped there, so it's still in the draft. Refresh, then delete it again. The server log names what failed.`);
    }
}

/** The version before the one stored, while the store keeps it and it can be read, or null. */
async function versionBefore<R extends AuthoredRecord>(root: string, kind: AuthoredKind, id: string, now: R): Promise<R | null> {
    if (now.version <= 1) return null;
    const stored = await readDocumentVersion(authoredRecordDir(root, kind, id), now.version - 1).catch(() => null);
    const parsed = stored && parseAuthoredRecord(kind, stored.value);
    if (!stored || !parsed?.ok) return null;
    noteHandMade(parsed.value, stored.handMade);
    return parsed.value as R;
}

/**
 * What Put it back has to go by, for a deleted series: its record as it was, which the store keeps until the next write
 * to it, and the live revision where that has the series. Every publish and restore writes the record again, so once
 * the delete is published neither is there, and it's History that brings one back.
 */
async function deletedFrom(root: string, gone: AuthoredSeries): Promise<{ was: AuthoredSeries | null; live: RevisionContent | null } | null> {
    const earlier = await versionBefore(root, 'series', gone.id, gone);
    const was = earlier && !isDeletedSeries(earlier) ? earlier : null;
    const pointer = await readActivePointer(root);
    const revision = pointer ? await readRevisionFile(root, pointer.revisionId).catch(() => null) : null;
    const live = revision?.content.series.some((entry) => entry.id === gone.id) ? revision.content : null;
    return was || live ? { was, live } : null;
}

/**
 * Work order and Home's featured with a deleted series in its place again. The delete's own write of a list is told by
 * its stamp, which has the delete's time: what it took off goes back where it was. A list that write left alone never
 * had the series, unless it was written since, and then the live revision says.
 */
async function placesBack(root: string, site: AuthoredSite, seriesId: string, at: string | undefined, live: RevisionContent | null): Promise<Pick<AuthoredSite, 'seriesOrder' | 'featuredSeriesIds'>> {
    const was = await versionBefore(root, 'site', 'site', site);
    const back = (field: 'seriesOrder' | 'featuredSeriesIds', shown: readonly string[]): string[] => {
        const stamp = site.review?.fields[field];
        const list = site[field];
        if (list.includes(seriesId)) return list;
        // One from the upgrade is dated by the write that first kept it, so its time says nothing (review.ts's stampsOf()).
        if (stamp?.origin === 'migration') return list;
        if (stamp && at !== undefined && stamp.reviewedAt === at) {
            const from = [was?.[field] ?? [], shown, field === 'seriesOrder' ? site.baseSeriesOrder ?? [] : []].find((ids) => ids.includes(seriesId));
            return from ? withReturning(list, [seriesId], from) : [...list, seriesId];
        }
        // Taken off before the delete, or never on.
        if (stamp && at !== undefined && stamp.reviewedAt < at) return list;
        return withReturning(list, [seriesId], shown);
    };
    return { seriesOrder: back('seriesOrder', live?.series.map((entry) => entry.id) ?? []), featuredSeriesIds: back('featuredSeriesIds', live?.site.featuredSeriesIds ?? []) };
}

/**
 * Put a deleted series back in the draft as it was before its delete, under the authored lock: its visibility, its web
 * address where it's still free, its place on Work and Home, and what a restore had left to settle. The series goes
 * first, so no list ever names a deleted one.
 */
async function undeleted(root: string, { seriesId, expectedVersion }: { seriesId: string; expectedVersion: number }, lock: LockContext, review: { baseRevisionId: string | null; origin: 'curator'; actor: string; reviewedAt: string }): Promise<{ record: AuthoredSeries; message: string }> {
    const current = await readAuthoredRecord(root, 'series', seriesId);
    if (current === null) throw new StaleSeries(NOT_THERE);
    const answered = async (record: AuthoredSeries) => {
        const site = await readAuthoredRecord(root, 'site', 'site');
        return { record, message: backAnswer({ ...record, onWork: site?.seriesOrder.includes(seriesId) ?? false, onHome: site?.featuredSeriesIds.includes(seriesId) ?? false, newAddress: MADE_BY_DELETE_RE.test(record.slug) }) };
    };
    // The press before this one did it, and its answer was lost, or another tab did.
    if (!isDeletedSeries(current)) return answered(current);
    if (current.version !== expectedVersion) throw new StaleSeries(STALE_ANSWER);
    const from = await deletedFrom(root, current);
    if (from === null) throw new StaleSeries(NOT_KEPT);
    const { was, live } = from;
    const at = current.review?.fields.visibility?.reviewedAt;
    const record: Record<string, unknown> = { ...editable(current), visibility: was?.visibility ?? 'published' };
    let putBack: Record<string, FieldReview | null> | undefined;
    if (was) {
        const { series, problems } = await readAuthoredSeries(root);
        const others = new Set(series.filter((entry) => entry.id !== seriesId).flatMap((entry) => [entry.slug, ...entry.slugAliases]));
        // One that can't be read could have the address, so then it keeps the one the delete gave it.
        const free = (slug: string) => slug === current.slug || (!others.has(slug) && !problems.some((problem) => problem.kind === 'series'));
        if (free(was.slug)) record.slug = was.slug;
        record.slugAliases = was.slugAliases.filter(free);
        if (was.conflicts) record.conflicts = was.conflicts;
        // Its reviews too: nothing here is a new decision.
        const stamps = stampsOf(was, undefined, undefined, await readReviewBackfill(root));
        const same = (name: string) => hashValue(record[name]) === hashValue((was as unknown as Record<string, unknown>)[name]);
        putBack = Object.fromEntries([...new Set([...Object.keys(stamps), 'visibility', 'slug', 'slugAliases'])].filter(same).map((name) => [name, stamps[name] ?? null]));
    }
    const back = await writeAuthoredRecord(record as unknown as AuthoredSeriesInput, { expectedVersion, root, lock, review: { ...review, ...(putBack ? { putBack } : {}) } });
    try {
        const site = await readAuthoredRecord(root, 'site', 'site');
        const places = site && (await placesBack(root, site, seriesId, at, live));
        if (site && places && canonicalJson(places) !== canonicalJson({ seriesOrder: site.seriesOrder, featuredSeriesIds: site.featuredSeriesIds })) {
            await writeAuthoredRecord({ ...site, ...places } as AuthoredSiteInput, { expectedVersion: site.version, root, lock, review });
        }
    } catch (error) {
        // The series is back, which is what was asked, and the answer says where it isn't.
        console.error(`[curation] ${seriesId} was put back, but not on Work and Home:`, error);
    }
    return answered(back);
}

let serial = 0;

export interface SeriesActionOptions {
    actor?: string;
    /** How long to wait for the authored lock. Defaults to the writer's 10 s. */
    waitMs?: number;
    /** Test hook: a save's, after its early version check and before it takes the lock. */
    afterCheck?(): void | Promise<void>;
}

/** Run New series or a series' Save from its form. Never throws for anything the form or the data holds; every answer is a state the page shows, with no host path in it. */
export async function runSeriesAction(kind: SeriesActionKind, form: unknown, options: SeriesActionOptions = {}): Promise<SeriesActionState> {
    serial += 1;
    const answer = (status: Exclude<SeriesActionState, { status: 'idle' }>['status'], seriesId: string | null, message: string, extra: { field?: SeriesField; href?: string; title?: string } = {}): SeriesActionState => {
        return { status, action: kind, seriesId, message: scrub(message, [dataRootStatus().root, configuredLibraryRoot()]), ...extra, serial };
    };
    if (!(form instanceof FormData)) return answer('invalid', null, 'The form was empty. Refresh the page.');
    let seriesId: string | null = null;
    try {
        const target = kind === 'create' ? null : seriesFields(form);
        seriesId = target?.seriesId ?? null;
        const base = baseFrom(form);
        const fresh = target ? null : createFields(form);
        const status = dataRootStatus({ versioned: true });
        if (status.state !== 'ready' || status.root === null) return answer('failed', seriesId, `The data root is ${status.state}. ${NOTHING}`);
        const root = status.root;
        // A save's early check, so a form that's plainly behind answers refresh without waiting for the lock. The writer checks the version again under it.
        const edit = kind === 'edit' && target ? await edited(form, root, target.seriesId, target.expectedVersion) : null;
        await options.afterCheck?.();
        // Stamped as the Publish screen's fixes are: the web curator, against the live revision the page showed.
        const review = { baseRevisionId: base, origin: 'curator' as const, actor: options.actor ?? WEB_ACTOR, reviewedAt: new Date().toISOString() };
        if (kind === 'delete' && target) {
            // Every revision is read before the lock, which a publish can't have moved while the live one is still `base`.
            const wasPublic = await everPublished(root, target.seriesId);
            const gone = await withLock(AUTHORED_LOCK, { root, leaseMs: AUTHORED_LEASE_MS, waitMs: options.waitMs ?? AUTHORED_WAIT_MS }, async (lock) => {
                lock.signal.throwIfAborted();
                if ((await liveRevision(root)) !== base) throw new StaleSeries(MOVED);
                return deletedSeries(form, root, target, wasPublic, lock, review);
            });
            return answer('done', gone.id, DONE_ANSWER.delete(gone.title));
        }
        if (kind === 'undelete' && target) {
            const { record, message } = await withLock(AUTHORED_LOCK, { root, leaseMs: AUTHORED_LEASE_MS, waitMs: options.waitMs ?? AUTHORED_WAIT_MS }, async (lock) => {
                lock.signal.throwIfAborted();
                if ((await liveRevision(root)) !== base) throw new StaleSeries(MOVED);
                return undeleted(root, target, lock, review);
            });
            return answer('done', record.id, message);
        }
        const { made, twin, keeps, record: saved } = await withLock(AUTHORED_LOCK, { root, leaseMs: AUTHORED_LEASE_MS, waitMs: options.waitMs ?? AUTHORED_WAIT_MS }, async (lock) => {
            lock.signal.throwIfAborted();
            // Before anything else a repeat would be refused for: its web address is taken, by the series it made.
            const key = fresh?.key ?? null;
            const before = fresh && key !== null ? await madeBefore(root, { ...fresh, key }) : null;
            if (before) return { made: false, twin: null, keeps: null, record: before };
            if ((await liveRevision(root)) !== base) throw new StaleSeries(MOVED);
            const { record, twin, keeps } = edit ? { record: edit.record, twin: null, keeps: null } : await created(root, fresh!);
            seriesId = record.id;
            if (fresh && key !== null) await noteMade(root, { key, title: fresh.title, typed: fresh.typed, seriesId: record.id, reviewedAt: review.reviewedAt }, lock);
            return { made: true, twin, keeps, record: await writeAuthoredRecord(record, { expectedVersion: edit?.current.version ?? 0, root, lock, review }) };
        });
        if (kind === 'edit') return answer('done', saved.id, DONE_ANSWER.edit);
        return answer('done', saved.id, made ? DONE_ANSWER.create(saved, twin, keeps) : DONE_ANSWER.repeat(saved.title), { href: `/curation/series/${saved.id}`, title: seriesName(saved.title) });
    } catch (error) {
        if (error instanceof SeriesFormError) return answer('invalid', seriesId, error.message, error.field ? { field: error.field } : {});
        if (error instanceof UnchangedSeries) return answer('unchanged', seriesId, error.message);
        if (error instanceof StaleSeries) return answer('stale', seriesId, error.message);
        if (error instanceof RefusedSeries) return answer('refused', seriesId, error.message);
        if (error instanceof RecordUnusableError) {
            console.warn(`[curation] The series ${kind} on ${seriesId} found it unusable: ${scrub(error.message, [dataRootStatus().root, configuredLibraryRoot()])}`);
            return answer('failed', seriesId, `This series can't be read, so nothing was written. The server log names the problem.`);
        }
        if (error instanceof AuthoredWriteError) {
            // A new series' ID that another write took between the read and the write, or a series saved since.
            if (error.code === 'VERSION_CONFLICT') return answer('stale', seriesId, kind === 'create' ? `Another series took that web address just now, so ${NOTHING.toLowerCase()} Refresh the list and make it again.` : STALE_ANSWER);
            if (error.code === 'AUTHORED_LOCKED' || error.code === 'LOCK_NOT_HELD') return answer('busy', seriesId, BUSY_ANSWER);
            if (error.code === 'DATA_ROOT_NOT_READY') return answer('failed', seriesId, `The data root isn't ready, so ${NOTHING.toLowerCase()}`);
            // The writer's own words name the record by ID and its issues by field key, so they stay in the server log.
            const issues = error.issues?.map((issue) => `${issue.path || '(the record)'}: ${issue.message}`).join('; ') ?? '';
            console.warn(`[curation] The series ${kind} on ${seriesId} was refused: ${scrub(`${error.message} ${issues}`, [dataRootStatus().root, configuredLibraryRoot()])}`);
            return answer('refused', seriesId, REFUSED);
        }
        if (error instanceof LockTimeoutError || error instanceof LockLostError) return answer('busy', seriesId, BUSY_ANSWER);
        // The server log keeps what the answer leaves out (failure.ts).
        console.error(`[curation] The series ${kind} on ${seriesId ?? 'a new series'} failed:`, error);
        return answer('failed', seriesId, couldntFinish('curator', 'series', error));
    }
}

/** The live revision now, for a form to carry: the one its save's review stamps name, and checks is still live. */
const liveRevision = async (root: string) => (await readActivePointer(root))?.revisionId ?? null;

/** The Series screen, or why it can't be shown. Throws when the working layer can't be read, as loadInbox() does. */
export async function loadSeriesScreen(): Promise<{ state: 'ready'; rows: SeriesRow[]; unreadable: number; activeRevisionId: string | null; work: WorkOrderView | null } | { state: 'not-ready'; message: string }> {
    const status = dataRootStatus();
    if (status.state !== 'ready' || status.root === null) return { state: 'not-ready', message: `The data root is ${status.state}, so the series can't be shown. Nothing was written.` };
    const root = status.root;
    // Read before the series, so a publish in between makes New series stale rather than stamped against a revision the page never showed.
    const activeRevisionId = await liveRevision(root);
    const { series: all, problems } = await readAuthoredSeries(root);
    const series = all.filter((entry) => !isDeletedSeries(entry));
    const order = await workOrder(root);
    const covers = await coverUrls(root, series);
    const rows = series.map((entry): SeriesRow => ({
        id: entry.id,
        title: entry.title,
        slug: entry.slug,
        visibility: entry.visibility,
        photoCount: entry.photoIds.length,
        carriedOver: entry.carryOver !== undefined,
        inWorkOrder: order.has(entry.id),
        coverUrl: covers.get(entry.id) ?? null,
        href: `/curation/series/${entry.id}`,
    }));
    // Work order first, as visitors see it, then the rest by title.
    const place = (row: SeriesRow) => order.get(row.id) ?? Number.POSITIVE_INFINITY;
    rows.sort((a, b) => place(a) - place(b) || seriesName(a.title).localeCompare(seriesName(b.title)) || a.id.localeCompare(b.id));
    // 2b: Work order and the featured series, which the screen changes through series-order.ts.
    const work = await workOrderView(root, series);
    return { state: 'ready', rows, unreadable: problems.filter((problem) => problem.kind === 'series').length, activeRevisionId, work };
}

/** Each series' cover, as its page's rows show a photograph. A cover that can't be read leaves its row without a picture, never the screen without its list. */
async function coverUrls(root: string, series: readonly AuthoredSeries[]): Promise<Map<string, string | null>> {
    try {
        const registry = await readRegistry(root);
        const urls = series.map(async ({ id, cover }): Promise<[string, string | null]> => {
            if (!cover) return [id, null];
            const photo = await readAuthoredRecord(root, 'photo', cover.photoId).catch(() => null);
            return [id, photoThumbnail(registry, cover.photoId, photo?.assetRevision)];
        });
        return new Map(await Promise.all(urls));
    } catch (error) {
        console.warn(`[curation] The registry can't be read for the Series screen, so its series show no covers: ${scrub((error as Error).message, [root, configuredLibraryRoot()])}`);
        return new Map();
    }
}

/** The site record's Work order, by place. Empty when there's no site record, or it can't be read: the list then shows every series by title. */
async function workOrder(root: string): Promise<Map<string, number>> {
    try {
        const site = await readAuthoredRecord(root, 'site', 'site');
        return new Map((site?.seriesOrder ?? []).map((id, index) => [id, index]));
    } catch (error) {
        console.warn(`[curation] The site record can't be read for the Series screen's Work order: ${scrub((error as Error).message, [root, configuredLibraryRoot()])}`);
        return new Map();
    }
}

/**
 * The series' photographs with no description, as compileCandidate() finds them: one carried over at the launch is
 * named by its place instead, in Gallery alone. A suggested one isn't counted, since the Publish screen reviews it.
 */
async function undescribedIn(root: string, seriesId: string, { photos: shown }: SeriesOrderView): Promise<Pick<SeriesDetail, 'undescribed'>> {
    const without: string[] = [];
    for (const { id, words } of shown) {
        if (!words || words.decorative || words.description !== '') continue;
        const placed = seriesId === CARRY_OVER_SERIES_ID && (await readAuthoredRecord(root, 'photo', id))?.carryOver !== undefined;
        if (!placed) without.push(id);
    }
    return without.length > 0 ? { undescribed: { count: without.length, first: without[0] } } : {};
}

/** Whether visitors see the series now. True when that can't be read, since then it may be. */
async function publishedIn(root: string, revisionId: string | null, seriesId: string): Promise<boolean> {
    if (revisionId === null) return false;
    const revision = await readRevisionFile(root, revisionId).catch(() => null);
    return revision === null || revision.content.series.some((entry) => entry.id === seriesId);
}

/** Whether Home features the series in the draft, and whether it's the only one. */
async function homeOf(root: string, seriesId: string): Promise<{ onHome: boolean; onlyOnHome: boolean }> {
    const featured = (await readAuthoredRecord(root, 'site', 'site').catch(() => null))?.featuredSeriesIds ?? [];
    const onHome = featured.includes(seriesId);
    return { onHome, onlyOnHome: onHome && featured.every((id) => id === seriesId) };
}

/** One series for its page. Not found for an ID that can't name a series or one with no record. Throws when the record can't be read. */
export async function loadSeriesDetail(seriesId: string): Promise<{ state: 'ready'; detail: SeriesDetail; order: SeriesOrderView; activeRevisionId: string | null } | { state: 'not-found' } | { state: 'deleted'; title: string; live: boolean; wasPublic: boolean; version: number; activeRevisionId: string | null; canPutBack: boolean } | { state: 'not-ready'; message: string }> {
    if (!SERIES_ID_RE.test(seriesId)) return { state: 'not-found' };
    const status = dataRootStatus();
    if (status.state !== 'ready' || status.root === null) return { state: 'not-ready', message: `The data root is ${status.state}, so the series can't be shown. Nothing was written.` };
    const activeRevisionId = await liveRevision(status.root);
    const record = await readAuthoredRecord(status.root, 'series', seriesId);
    if (record === null) return { state: 'not-found' };
    if (isDeletedSeries(record)) return { state: 'deleted', title: seriesName(record.title), live: await publishedIn(status.root, activeRevisionId, seriesId), wasPublic: await everPublished(status.root, seriesId), version: record.version, activeRevisionId, canPutBack: (await deletedFrom(status.root, record)) !== null };
    const order = await workOrder(status.root);
    const { shared, ...shown } = await seriesOrderView(status.root, record);
    return {
        state: 'ready',
        activeRevisionId,
        // 2b: its order, from the same read, so the ordering forms carry the version the text form does.
        order: shown,
        detail: {
            id: record.id,
            version: record.version,
            title: record.title,
            slug: record.slug,
            statement: record.statement,
            shortStatement: record.shortStatement,
            visibility: record.visibility,
            photoCount: record.photoIds.length,
            carriedOver: record.carryOver !== undefined,
            inWorkOrder: order.has(record.id),
            hasCover: record.cover !== null && record.photoIds.includes(record.cover.photoId),
            ...(await undescribedIn(status.root, record.id, shown)),
            ...(record.photoIds.length === 0 ? { goes: { live: await publishedIn(status.root, activeRevisionId, record.id), wasPublic: await everPublished(status.root, record.id), ...(await homeOf(status.root, record.id)) } } : {}),
            ...(shared ? { shared } : {}),
        },
    };
}
