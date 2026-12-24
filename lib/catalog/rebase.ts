import path from 'node:path';
import { canonicalJson } from '../identity/ids';
import { readRegistry } from '../identity/registry';
import type { Registry } from '../identity/types';
import { withLock, type LockContext } from '../storage/lock';
import { candidateAlt } from './compile';
import { isDeletedSeries } from './deleted-series';
import { rebaseSeriesOrder } from './order';
import { assertRevisionId, readRevisionFile } from './repository';
import type { AuthoredPhoto, AuthoredSeries, AuthoredSite, Conflict, PublicPhotoRecord, RevisionFile, SeriesRecord, WorkingLayer } from './types';
import { AUTHORED_LEASE_MS, AUTHORED_LOCK, AUTHORED_WAIT_MS, writeRebasedRecord } from './working-layer-writer';
import { readWorkingLayer } from './working-layer';

/**
 * rebaseWorkingLayer(): move every authored record onto a newly active
 * revision. For each record on another base, every field compile publishes,
 * and a series' published state, is merged three ways: the record's base,
 * the target, and the record as it is now. A field the curator left alone
 * takes the target's value, a curator change stays, and a field both sides
 * changed, differently, keeps the curator's value and gets a `conflicts`
 * entry, which blocks publish until someone settles it. A later rebase that
 * compares the field again replaces that entry, or drops it when the two
 * sides no longer disagree. #8's
 * rebaseSeriesOrder() merges the Work order.
 *
 * Fields compare as compile publishes them: blank optional text counts as
 * absent, and a photo's capture date as its authored override or else #10's
 * date. A record the base or the target doesn't publish has nothing to
 * compare there, so its fields stay as they are.
 */

export interface RebaseOptions {
    root: string;
    targetRevisionId: string;
    /**
     * The working layer the target was compiled from: publish's step 2
     * snapshot. Records in it merge against it instead of their own base
     * revision, so edits made while the publish ran stay.
     */
    snapshot?: WorkingLayer;
    /** A live authored hold to reuse. Without one, the rebase takes the lock and waits up to `waitMs`. */
    lock?: LockContext;
    waitMs?: number;
    /** #10's registry, for capture dates. Read from the data root when absent. */
    registry?: Registry | null;
    /**
     * The target was published from this working layer: publish's step 13,
     * or recover() settling a publish. #16's review stamps then move their
     * base to it. After a rollback they keep theirs, so what it changed reads
     * as stale.
     */
    published?: boolean;
}

export interface RebaseReport {
    /** Records written onto the target. */
    rebased: number;
    /** The conflicts this rebase added, by record and field. */
    conflicts: { kind: 'site' | 'series' | 'photo'; id: string; field: string }[];
}

const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

type Merge<T> = { value: T; conflict: Conflict | null; changed: boolean };

/**
 * A base revision that should exist but is missing or damaged. Nothing tells
 * an owner's edit from what the target changed, so every field whose working
 * value differs from the target's keeps the working value and conflicts, with
 * `baseUnreadable` set so the publish issue doesn't claim both sides changed it.
 */
const UNREADABLE = Symbol('unreadable base');
type Base<T> = T | typeof UNREADABLE;

/** Three-way merge of one field: the curator's value `mine`, the base's, and the target's. */
function threeWay<T>(field: string, mine: T, base: Base<T>, target: T): Merge<T> {
    if (same(mine, target)) return { value: mine, conflict: null, changed: false };
    if (base === UNREADABLE) return { value: mine, conflict: { field, base: null, active: (target ?? null) as Conflict['active'], baseUnreadable: true }, changed: false };
    if (same(mine, base)) return { value: target, conflict: null, changed: true };
    if (same(target, base)) return { value: mine, conflict: null, changed: false };
    return { value: mine, conflict: { field, base: (base ?? null) as Conflict['base'], active: (target ?? null) as Conflict['active'] }, changed: false };
}

const presentText = (value: string | undefined) => (value !== undefined && /\S/.test(value) ? value : undefined);

/** What a record's merge found: the merged record, the conflicts it raised, and every field it compared. */
type Merged<R> = { record: R; conflicts: Conflict[]; compared: string[] };

/**
 * A record's conflicts after a merge: an older entry for a field the merge
 * compared goes, since the merge either raised that field's conflict again,
 * against the new target, or found it settled. An entry for a field the merge
 * couldn't compare stays.
 */
function withConflicts(existing: readonly Conflict[] | undefined, merged: Pick<Merged<unknown>, 'conflicts' | 'compared'>): Conflict[] | undefined {
    const fields = new Set([...merged.compared, ...merged.conflicts.map((conflict) => conflict.field)]);
    const next = [...(existing ?? []).filter((conflict) => !fields.has(conflict.field)), ...merged.conflicts];
    return next.length > 0 ? next : undefined;
}

// Photos.

const PHOTO_TEXT = ['title', 'caption', 'credit', 'location'] as const;
const PHOTO_PLAIN = ['focalPoint', 'crop', 'accent'] as const;

interface PhotoView {
    assetRevision: string;
    alt: unknown;
    title?: string;
    caption?: string;
    credit?: string;
    location?: string;
    focalPoint?: unknown;
    crop?: unknown;
    accent?: string;
    capturedAt?: string;
}

function registryDate(registry: Registry | null, photoId: string, assetRevision: string): string | undefined {
    return registry?.photos[photoId]?.revisions[assetRevision]?.derived.capturedDate?.value ?? undefined;
}

/** A photo record as compile would publish its authored half. */
function authoredPhotoView(photo: AuthoredPhoto, registry: Registry | null): PhotoView {
    const view: PhotoView = { assetRevision: photo.assetRevision, alt: candidateAlt(photo.alt, photo.carryOver !== undefined) };
    for (const key of PHOTO_TEXT) view[key] = presentText(photo[key]);
    view.focalPoint = photo.focalPoint;
    view.crop = photo.crop;
    view.accent = photo.accent;
    view.capturedAt = photo.capturedAt ?? registryDate(registry, photo.id, photo.assetRevision);
    return view;
}

function publishedPhotoView(photo: PublicPhotoRecord): PhotoView {
    const view: PhotoView = { assetRevision: photo.assetRevision, alt: photo.alt };
    for (const key of PHOTO_TEXT) view[key] = photo[key];
    view.focalPoint = photo.focalPoint;
    view.crop = photo.crop;
    view.accent = photo.accent;
    view.capturedAt = photo.capturedAt;
    return view;
}

/**
 * A photo record's merge. `base` is null when the base doesn't publish the
 * photo, and UNREADABLE when the base revision can't be read.
 */
function mergePhoto(photo: AuthoredPhoto, base: PhotoView | null | typeof UNREADABLE, target: PhotoView | null, registry: Registry | null): Merged<AuthoredPhoto> {
    if (base === null || target === null) return { record: photo, conflicts: [], compared: [] };
    const mine = authoredPhotoView(photo, registry);
    const next: AuthoredPhoto = { ...photo };
    const conflicts: Conflict[] = [];
    const compared: string[] = [];
    const take = <K extends keyof PhotoView>(field: K, apply: (value: PhotoView[K]) => void) => {
        compared.push(field);
        const merged = threeWay(field, mine[field], base === UNREADABLE ? UNREADABLE : base[field], target[field]);
        if (merged.conflict) conflicts.push(merged.conflict);
        if (merged.changed) apply(merged.value);
    };
    take('assetRevision', (value) => {
        next.assetRevision = value;
    });
    take('alt', (value) => {
        const alt = value as PublicPhotoRecord['alt'];
        // `position` is a carried-over photo with no description: no alt, named by its place while its marker stays.
        next.alt = alt.kind === 'described' ? { kind: 'described', text: alt.text, reviewed: true } : alt.kind === 'decorative' ? { kind: 'decorative' } : null;
    });
    for (const key of [...PHOTO_TEXT, ...PHOTO_PLAIN]) {
        take(key, (value) => {
            if (value === undefined) delete next[key];
            else (next as Record<string, unknown>)[key] = value;
        });
    }
    take('capturedAt', (value) => {
        // A date #10 knows stays #10's: only a different one is an override.
        if (value === undefined || value === registryDate(registry, next.id, next.assetRevision)) delete next.capturedAt;
        else next.capturedAt = value;
    });
    return { record: next, conflicts, compared };
}

// Series.

const SERIES_FIELDS = ['slug', 'slugAliases', 'title', 'statement', 'shortStatement', 'photoIds', 'chapters', 'openingPhotoId', 'cover', 'accent'] as const;
type SeriesField = (typeof SERIES_FIELDS)[number];
interface SeriesView {
    published: boolean;
    /** Null when the side doesn't publish the series, so its fields are unknown. */
    values: Partial<Record<SeriesField, unknown>> | null;
}

function authoredSeriesView(series: AuthoredSeries): SeriesView {
    return { published: series.visibility === 'published', values: Object.fromEntries(SERIES_FIELDS.map((field) => [field, series[field]])) };
}

function publishedSeriesView(series: SeriesRecord | undefined): SeriesView {
    return series ? { published: true, values: Object.fromEntries(SERIES_FIELDS.map((field) => [field, series[field]])) } : { published: false, values: null };
}

/** A series record's merge. `base` is UNREADABLE when the base revision can't be read. */
function mergeSeries(series: AuthoredSeries, base: SeriesView | typeof UNREADABLE, target: SeriesView): Merged<AuthoredSeries> {
    const mine = authoredSeriesView(series);
    const next: AuthoredSeries = { ...series };
    const conflicts: Conflict[] = [];
    const compared: string[] = ['visibility'];
    const published = threeWay('visibility', mine.published, base === UNREADABLE ? UNREADABLE : base.published, target.published);
    if (published.conflict) conflicts.push({ ...published.conflict, base: base !== UNREADABLE && base.published ? 'published' : null, active: target.published ? 'published' : null });
    // Unpublished by the target, a once-public series is hidden; one the curator kept as a draft stays a draft.
    if (published.changed) next.visibility = published.value ? 'published' : series.visibility === 'published' ? 'hidden' : series.visibility;
    const baseValues = base === UNREADABLE ? UNREADABLE : base.values;
    if (baseValues !== null && target.values !== null && mine.values !== null) {
        for (const field of SERIES_FIELDS) {
            compared.push(field);
            const merged = threeWay(field, mine.values[field], baseValues === UNREADABLE ? UNREADABLE : baseValues[field], target.values[field]);
            if (merged.conflict) conflicts.push(merged.conflict);
            if (!merged.changed) continue;
            if (merged.value === undefined) delete (next as Record<string, unknown>)[field];
            else (next as Record<string, unknown>)[field] = merged.value;
        }
    }
    return { record: next, conflicts, compared };
}

/**
 * A series deleted in the curator (deleted-series.ts). It stays deleted, with nothing left to disagree about, unless the
 * target publishes it again where its base didn't, as a restore of an older revision does: then it comes back whole, as
 * that revision has it, since its own record was emptied before it was deleted.
 */
function mergeDeleted(series: AuthoredSeries, base: SeriesView | typeof UNREADABLE, target: SeriesView): Merged<AuthoredSeries> {
    const compared = ['visibility', ...SERIES_FIELDS];
    if (base === UNREADABLE || base.published || target.values === null) return { record: series, conflicts: [], compared };
    const next: Record<string, unknown> = { ...series, visibility: 'published' };
    for (const field of SERIES_FIELDS) {
        if (target.values[field] === undefined) delete next[field];
        else next[field] = target.values[field];
    }
    return { record: next as unknown as AuthoredSeries, conflicts: [], compared };
}

// The site.

/**
 * What the site record merges against. `known`: the publish's snapshot, or the
 * record's base revision. `none`: the record's base is null, so nothing was
 * published before it and there is no published order or featured list to
 * conflict with. `unreadable`: the base revision should exist but is missing
 * or damaged.
 */
type SiteBase =
    | { kind: 'known'; featuredSeriesIds: string[]; seriesIds: string[] }
    | { kind: 'none' }
    | { kind: 'unreadable' };

/**
 * The site record's merge. `snapshot` is the snapshot's site record, whose
 * `seriesOrder` the target was compiled from.
 *
 * On a null base the featured list stays as authored, as a series' or a
 * photo's fields do, and on an unreadable one it conflicts when it differs
 * from the target's, as theirs do. The Work order goes through #8's
 * rebaseSeriesOrder() either way. On a null base it compares against the
 * target itself, so the owner's order stays with no conflict. On an
 * unreadable one it compares against an empty base, so an order that differs
 * from the target's keeps the owner's and raises a conflict. Conflicts only
 * fire when a base should exist and can't be read.
 *
 * `returning`: the series a restore publishes again, which take their place
 * on Work from the target when the order lacks them.
 */
function mergeSite(site: AuthoredSite, base: SiteBase, target: RevisionFile, snapshot: AuthoredSite | null, returning: readonly string[]): Merged<AuthoredSite> {
    const next: AuthoredSite = { ...site };
    const conflicts: Conflict[] = [];
    const compared: string[] = [];
    const targetIds = target.content.series.map((series) => series.id);
    if (base.kind !== 'none') {
        compared.push('featuredSeriesIds');
        const featured = threeWay('featuredSeriesIds', site.featuredSeriesIds, base.kind === 'known' ? base.featuredSeriesIds : UNREADABLE, target.content.site.featuredSeriesIds);
        if (featured.conflict) conflicts.push(featured.conflict);
        if (featured.changed) next.featuredSeriesIds = [...featured.value];
    }
    const orderInput = {
        authored: site.seriesOrder,
        baseAuthored: snapshot ? snapshot.seriesOrder : site.baseSeriesOrder,
        base: base.kind === 'known' ? base.seriesIds : base.kind === 'none' ? targetIds : [],
        target: targetIds,
        returning,
    };
    // With a repeated entry rebaseSeriesOrder() leaves the order as it is and decides nothing, so a stored conflict
    // stays. Otherwise it compares the order, and returns no conflict once the owner's order and the target's agree.
    const repeats = (list: readonly string[]) => new Set(list).size !== list.length;
    if (!repeats(orderInput.authored) && !repeats(orderInput.base) && !repeats(orderInput.target)) compared.push('seriesOrder');
    const order = rebaseSeriesOrder(orderInput);
    next.seriesOrder = order.seriesOrder;
    // writeRebasedRecord() stores it, the one write that does.
    next.baseSeriesOrder = order.baseSeriesOrder;
    if (order.conflict) conflicts.push(base.kind === 'unreadable' ? { ...order.conflict, baseUnreadable: true } : order.conflict);
    return { record: next, conflicts, compared };
}

const EMPTY_BASE: Pick<RevisionFile, 'content'> = { content: { site: { featuredSeriesIds: [] }, series: [], photos: [] } };

/**
 * Rebase the working layer onto `targetRevisionId`, under the authored lock.
 * Throws LockTimeoutError when it can't get the lock, and
 * CatalogIntegrityError when the target revision is missing or damaged. A
 * record whose base is null keeps its fields and only moves its base. One
 * whose base revision should exist but is missing or damaged keeps its
 * fields too, and every field that differs from the target gets a conflict,
 * so the next publish can't quietly bring back what that revision published.
 */
export async function rebaseWorkingLayer(options: RebaseOptions): Promise<RebaseReport> {
    const root = path.resolve(options.root);
    assertRevisionId(options.targetRevisionId);
    const run = async (lock: LockContext): Promise<RebaseReport> => {
        const target = await readRevisionFile(root, options.targetRevisionId);
        if (target === null) throw new Error(`The revision ${options.targetRevisionId} has no revision file, so nothing can rebase onto it.`);
        const registry = options.registry !== undefined ? options.registry : await readRegistry(root).catch(() => null);
        const layer = await readWorkingLayer(root);
        const bases = new Map<string, Pick<RevisionFile, 'content'> | typeof UNREADABLE>();
        /** A record's base revision: empty for a null base, UNREADABLE for one that is missing or damaged. */
        const baseOf = async (revisionId: string | null): Promise<Pick<RevisionFile, 'content'> | typeof UNREADABLE> => {
            if (revisionId === null) return EMPTY_BASE;
            let base = bases.get(revisionId);
            if (!base) {
                base = (await readRevisionFile(root, revisionId).catch(() => null)) ?? UNREADABLE;
                bases.set(revisionId, base);
            }
            return base;
        };
        const snapshot = options.snapshot;
        const snapshotSeries = new Map((snapshot?.series ?? []).map((series) => [series.id, series]));
        const snapshotPhotos = new Map((snapshot?.photos ?? []).map((photo) => [photo.id, photo]));
        const targetSeries = new Map(target.content.series.map((series) => [series.id, series]));
        const targetPhotos = new Map(target.content.photos.map((photo) => [photo.id, photo]));
        const report: RebaseReport = { rebased: 0, conflicts: [] };
        const write = async <R extends AuthoredSite | AuthoredSeries | AuthoredPhoto>(record: R, merged: Merged<R>) => {
            const conflicts = withConflicts(record.conflicts, merged);
            const next = { ...merged.record } as R;
            if (conflicts) next.conflicts = conflicts;
            else delete next.conflicts;
            await writeRebasedRecord(next as never, { expectedVersion: record.version, lock, baseRevisionId: target.revisionId, published: options.published === true });
            report.rebased++;
            const id = record.kind === 'site' ? 'site' : (record as AuthoredSeries | AuthoredPhoto).id;
            for (const conflict of merged.conflicts) report.conflicts.push({ kind: record.kind, id, field: conflict.field });
        };

        if (layer.site && layer.site.baseRevisionId !== target.revisionId) {
            let base: SiteBase;
            if (snapshot?.site) base = { kind: 'known', featuredSeriesIds: snapshot.site.featuredSeriesIds, seriesIds: target.content.series.map((series) => series.id) };
            else if (layer.site.baseRevisionId === null) base = { kind: 'none' };
            else {
                const revision = await readRevisionFile(root, layer.site.baseRevisionId).catch(() => null);
                base = revision
                    ? { kind: 'known', featuredSeriesIds: revision.content.site.featuredSeriesIds, seriesIds: revision.content.series.map((series) => series.id) }
                    : { kind: 'unreadable' };
            }
            // A publish compiled its series from this order, so only a restore brings one back. Its record has to be on the
            // site's own base, or already published: any other keeps the visibility it has below.
            const site = layer.site;
            const seriesIds = base.kind === 'known' && options.published !== true ? base.seriesIds : null;
            const returning = seriesIds === null ? [] : layer.series.filter((series) => targetSeries.has(series.id) && !seriesIds.includes(series.id) && (series.visibility === 'published' || series.baseRevisionId === site.baseRevisionId)).map((series) => series.id);
            const merged = mergeSite(site, base, target, snapshot?.site ?? null, returning);
            // Home can't feature a series that stays deleted, which a publish would refuse with no screen to take it off.
            const gone = new Set(layer.series.filter((series) => isDeletedSeries(series) && !returning.includes(series.id)).map((series) => series.id));
            merged.record.featuredSeriesIds = merged.record.featuredSeriesIds.filter((id) => !gone.has(id));
            await write(site, merged);
        }
        for (const series of layer.series) {
            if (series.baseRevisionId === target.revisionId) continue;
            const fromSnapshot = snapshotSeries.get(series.id);
            // A null base published nothing to compare with, so the record stays as it is, a hidden series included.
            if (!fromSnapshot && series.baseRevisionId === null) {
                await write(series, { record: series, conflicts: [], compared: [] });
                continue;
            }
            let base: SeriesView | typeof UNREADABLE;
            if (fromSnapshot) base = authoredSeriesView(fromSnapshot);
            else {
                const revision = await baseOf(series.baseRevisionId);
                base = revision === UNREADABLE ? UNREADABLE : publishedSeriesView(revision.content.series.find((entry) => entry.id === series.id));
            }
            const merge = isDeletedSeries(series) ? mergeDeleted : mergeSeries;
            await write(series, merge(series, base, publishedSeriesView(targetSeries.get(series.id))));
        }
        for (const photo of layer.photos) {
            if (photo.baseRevisionId === target.revisionId) continue;
            const fromSnapshot = snapshotPhotos.get(photo.id);
            let base: PhotoView | null | typeof UNREADABLE;
            if (fromSnapshot) base = authoredPhotoView(fromSnapshot, registry);
            else {
                const revision = await baseOf(photo.baseRevisionId);
                const published = revision === UNREADABLE ? undefined : revision.content.photos.find((entry) => entry.id === photo.id);
                base = revision === UNREADABLE ? UNREADABLE : published ? publishedPhotoView(published) : null;
            }
            const published = targetPhotos.get(photo.id);
            await write(photo, mergePhoto(photo, base, published ? publishedPhotoView(published) : null, registry));
        }
        return report;
    };
    if (options.lock) {
        if (options.lock.name !== AUTHORED_LOCK || options.lock.signal.aborted) throw new Error('rebaseWorkingLayer() needs a live hold on the authored lock.');
        return run(options.lock);
    }
    return withLock(AUTHORED_LOCK, { root, leaseMs: AUTHORED_LEASE_MS, waitMs: options.waitMs ?? AUTHORED_WAIT_MS }, (lock) => run(lock));
}
