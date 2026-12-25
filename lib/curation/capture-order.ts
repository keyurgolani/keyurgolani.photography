import type { Registry } from '../identity/types';
import type { CurationEvent } from './events';

/**
 * The order photographs were taken in, then their files' names. Files the
 * watcher finds in one pass share a time, and their items' IDs are hashes, so
 * without this a folder of photographs is listed, and placed, in no order at
 * all (fc-3). It only orders: the time of day stays the registry's
 * curator-only EXIF, which no page shows.
 */

type Ordered = Pick<CurationEvent, 'id' | 'photoId' | 'assetRevision' | 'derivedFacts'>;

/** The camera's own wall clock, to the second, as every capture date here is compared; its day alone when that's all there is. */
function takenAt(event: Ordered, registry: Registry | null): string | null {
    const photo = event.photoId !== null && registry !== null && Object.hasOwn(registry.photos, event.photoId) ? registry.photos[event.photoId] : undefined;
    const revision = event.assetRevision === null ? undefined : photo?.revisions[event.assetRevision];
    return revision?.curatorOnly.dateTimeOriginal?.value.slice(0, 19) ?? event.derivedFacts.capturedDate ?? null;
}

const order = <T extends string>(a: T, b: T) => (a < b ? -1 : a > b ? 1 : 0);
/** N_2 before N_10, the same on every machine. */
const names = new Intl.Collator('en', { numeric: true });

/** Compares two items by capture time, the undated last, then by path, then by ID so it never depends on where they started. */
export function byCapture(registry: Registry | null): (a: Ordered, b: Ordered) => number {
    return (a, b) => {
        const [first, second] = [takenAt(a, registry), takenAt(b, registry)];
        if (first !== second) return first === null ? 1 : second === null ? -1 : order(first, second);
        const [here, there] = [a.derivedFacts.sourcePath, b.derivedFacts.sourcePath];
        return names.compare(here, there) || order(here, there) || order(a.id, b.id);
    };
}

/** The folder a source path is in, '' at the library's top. */
const folderOf = (event: Ordered) => event.derivedFacts.sourcePath.split('/').slice(0, -1).join('/');

/**
 * The order the Inbox lists what waits for a decision, from its own order (`events`). New files stand one folder after
 * another, by the earliest photograph in each, and by capture time in it, so a batch copied in a few passes still
 * stands together. The library's own item comes before them, and the questions about photographs already here after.
 */
export function inFolders<T extends Ordered & Pick<CurationEvent, 'type'>>(events: readonly T[], registry: Registry | null): T[] {
    const arrived = events.filter((event) => event.type === 'new' || event.type === 'processing-failure');
    const folders = new Map<string, T[]>();
    for (const event of arrived.sort(byCapture(registry))) folders.set(folderOf(event), [...(folders.get(folderOf(event)) ?? []), event]);
    const library = events.filter((event) => event.type === 'library-unavailable');
    return [...library, ...[...folders.values()].flat(), ...events.filter((event) => !library.includes(event) && event.type !== 'new' && event.type !== 'processing-failure')];
}

/** The inbox's own order: what the watcher saw first, then, of one pass, by capture time and path. */
export function inInboxOrder<T extends Ordered & Pick<CurationEvent, 'observedAt'>>(events: readonly T[], registry: Registry | null): T[] {
    const capture = byCapture(registry);
    return [...events].sort((a, b) => order(a.observedAt, b.observedAt) || capture(a, b));
}
