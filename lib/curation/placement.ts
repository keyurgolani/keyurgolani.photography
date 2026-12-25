import { references, ReferenceScanError, type AssetReference } from '../catalog/references';
import type { AuthoredSeries } from '../catalog/types';
import { readAuthoredSeries } from '../catalog/working-layer';
import type { Registry } from '../identity/types';
import { readRegistry } from '../identity/registry';
import { approvalReopened, approvedInNoSeries, settledByPlacement, settlesByPlacement, unplacedApproval, type CurationEvent } from './events';
import { isLeftOut, readLeftOut } from './left-out';
import { listEvents } from './repository';

/**
 * Where each photograph is placed, for the inbox's judgment count: the
 * active revision, and every working-layer series whose sequence holds it.
 * The CLI's `curation list` and `show` use placedItems(), and so must any
 * other view of the inbox, so the counts never drift apart. It takes no lock
 * and writes nothing.
 */

/** One photograph's placement. */
export interface Placement {
    /** `the active revision <revisionId>`, then `the series <seriesId>` for each series holding it, by ID. */
    holders: string[];
    /** The asset revisions those holders pin: the active revision's, and the photo record's when a series holds it. */
    assetRevisions: Set<string>;
    /** The working-layer series whose sequence holds it, by ID. */
    seriesIds: string[];
}

/** Placements by photo ID. A photo with no entry has no holder. */
export type PlacementIndex = Map<string, Placement>;

/**
 * Every placement, in one pass over references() and one over the series
 * records. Only a series' sequence (`photoIds`) places a photo: a cover,
 * opening, or chapter start outside it doesn't, since validate refuses that
 * series. Pure, so a test can feed it.
 */
export function buildPlacementIndex(list: readonly AssetReference[], series: readonly Pick<AuthoredSeries, 'id' | 'photoIds'>[]): PlacementIndex {
    const index: PlacementIndex = new Map();
    const placement = (photoId: string): Placement => {
        let found = index.get(photoId);
        if (!found) index.set(photoId, (found = { holders: [], assetRevisions: new Set(), seriesIds: [] }));
        return found;
    };
    const pinned = new Map<string, string>();
    for (const entry of list) {
        if (entry.source === 'working-layer-photo' && entry.assetRevision !== null) pinned.set(entry.photoId, entry.assetRevision);
        if (entry.source !== 'active-revision') continue;
        const found = placement(entry.photoId);
        const holder = `the active revision ${entry.holder}`;
        if (!found.holders.includes(holder)) found.holders.push(holder);
        if (entry.assetRevision !== null) found.assetRevisions.add(entry.assetRevision);
    }
    for (const record of [...series].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
        for (const photoId of new Set(record.photoIds)) {
            const found = placement(photoId);
            found.holders.push(`the series ${record.id}`);
            found.seriesIds.push(record.id);
            const pin = pinned.get(photoId);
            if (pin !== undefined) found.assetRevisions.add(pin);
        }
    }
    return index;
}

/**
 * Every placement in the data root, or `unknown` when references() can't
 * tell, as when any revision, candidate, or working-layer file can't be
 * read. Callers treat unknown as placed nowhere. Any other error is thrown.
 */
export async function placementIndex(root: string): Promise<PlacementIndex | { unknown: ReferenceScanError }> {
    try {
        const list = await references(root);
        const { series, problems } = await readAuthoredSeries(root);
        // references() read the same records a moment ago, so only a write in between gets here.
        const [problem] = problems;
        if (problem) return { unknown: new ReferenceScanError(`authored/series/${problem.id}`, problem.reason, problem.issues[0]?.message ?? 'it changed while it was read') };
        return buildPlacementIndex(list, series);
    } catch (error) {
        if (error instanceof ReferenceScanError) return { unknown: error };
        throw error;
    }
}

export interface ItemPlacements {
    /** Items settled by placement (settledByPlacement()), each with what holds its photo. */
    placed: Map<string, string>;
    /** Items placement would settle, but whose approval was reopened (approvalReopened()), so they need a decision, each with what holds its photo. */
    reopened: Map<string, string>;
    /** Approved items whose photo nothing holds now (unplacedApproval()), each with the series their last approval named, but for those in `leftOut`. */
    unplaced: Map<string, string>;
    /** Approved items whose photo nothing holds (approvedInNoSeries()), those in `unplaced` too, but for those in `leftOut`. */
    noSeries: Set<string>;
    /** Approved items whose photo nothing holds, and which the owner left out on purpose (left-out.ts). */
    leftOut: Set<string>;
    /** Why no map could be filled, or null. */
    unknown: ReferenceScanError | null;
}

const approvedNew = (event: CurationEvent) => event.type === 'new' && event.status === 'approved' && event.photoId !== null;

/**
 * The items among `events` settled by placement, and the approvals whose
 * photo nothing holds now, from one placementIndex(), read only when an item
 * could be either. When it can't tell, the maps stay empty, so each item
 * counts as stored.
 */
export async function placedItems(root: string, events: readonly CurationEvent[], registry: Registry | null = null): Promise<ItemPlacements> {
    const placed = new Map<string, string>();
    const reopened = new Map<string, string>();
    const unplaced = new Map<string, string>();
    const noSeries = new Set<string>();
    const leftOut = new Set<string>();
    if (!events.some((event) => settlesByPlacement(event) || approvedNew(event))) return { placed, reopened, unplaced, noSeries, leftOut, unknown: null };
    const index = await placementIndex(root);
    if ('unknown' in index) return { placed, reopened, unplaced, noSeries, leftOut, unknown: index.unknown };
    const marks = await readLeftOut(root);
    for (const event of events) {
        const found = event.photoId === null ? undefined : index.get(event.photoId);
        if (found && settledByPlacement(event, found)) (approvalReopened(event) ? reopened : placed).set(event.id, `its photo is in ${found.holders.join(' and ')}`);
        // One left out on purpose is where the owner wants it, so it isn't also one that lost its place.
        const apart = event.photoId !== null && approvedInNoSeries(event, found?.holders ?? [], registry?.photos[event.photoId]);
        const chosen = apart && isLeftOut(event, marks);
        if (apart) (chosen ? leftOut : noSeries).add(event.id);
        const series = chosen ? null : unplacedApproval(event, found?.holders ?? []);
        if (series !== null) unplaced.set(event.id, series);
    }
    return { placed, reopened, unplaced, noSeries, leftOut, unknown: null };
}

/** How many approved photographs are in no series and not left out on purpose, for Publish: as many as the Inbox lists under its In no series filter. */
export async function countInNoSeries(root: string): Promise<number> {
    const { events } = await listEvents(root);
    const registry = await readRegistry(root);
    return (await placedItems(root, events, registry)).noSeries.size;
}
