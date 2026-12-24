import { parseShareFile, SHARE_SIZE, shareFrameOf, shareUrl } from '../../media/shareFrame';
import type { CatalogContent } from '../reader';
import type { SeriesRecord } from '../types';
import { curly } from '../../site/curly';
import { imageOf } from './ladder';
import { focal, openableSeries, words } from './shared';

type Photo = CatalogContent['photos'][number];

/** The picture a link preview shows for a photograph, by its path. */
export interface ShareImage {
    url: string;
    width: number;
    height: number;
}

/** The photograph as a series' cover, with the cover's own focal point first, or on its own when `cover` is left out. */
const frameOf = (photo: Photo, cover?: SeriesRecord['cover']) => shareFrameOf(photo, focal(cover?.focalPoint) ?? focal(photo.focalPoint), photo.crop);

/** The share picture of a photo whose set imageOf() accepted, so its size and its URLs are already checked. */
export function shareImageOf(photo: Photo, cover?: SeriesRecord['cover']): ShareImage {
    return { url: shareUrl({ photoId: photo.id, assetRevision: photo.assetRevision, profileId: photo.profileId }, frameOf(photo, cover)), ...SHARE_SIZE };
}

/**
 * Whether `file` is a share picture some page names now: the photograph's
 * own, or one of a series it covers. Any other crop is refused, so a visitor
 * can't have the server draw all ten thousand.
 */
export function namesShareImage(source: { photo(photoId: string): Photo | null; listSeries(): readonly SeriesRecord[] }, photoId: string, file: string): boolean {
    const photo = source.photo(photoId);
    const frame = parseShareFile(file);
    if (photo === null || frame === null) return false;
    return frame === frameOf(photo) || source.listSeries().some((series) => series.cover?.photoId === photoId && frame === frameOf(photo, series.cover));
}

/**
 * What Home and Work share: the first cover in Work order that can be shown,
 * so it's the owner's order that picks it. Null when there's none.
 */
export function leadShareOf(source: { listSeries(): readonly SeriesRecord[]; photosOf(seriesId: string): readonly Photo[] }): (ShareImage & { alt: string }) | null {
    for (const series of source.listSeries()) {
        const photo = openableSeries(source, series) ? source.photosOf(series.id).find((member) => member.id === series.cover?.photoId) : undefined;
        if (!photo || imageOf(photo, false) === null) continue;
        return { ...shareImageOf(photo, series.cover), alt: (photo.alt.kind === 'described' ? words(photo.alt.text) : null) ?? `${curly(series.title)}, cover photograph` };
    }
    return null;
}
