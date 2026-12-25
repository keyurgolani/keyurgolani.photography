import type { Registry } from '../identity/types';
import { hashValue, inboxReviewOf, publishedValue, recordOf, type ReviewContext } from './review';
import { inConflict } from './review-reasons';
import type { AuthoredKind } from './schema';
import type { Placement } from './sequence';
import type { AuthoredRecord, AuthoredSeries, RevisionContent, WorkingLayer } from './types';
import { authoredFromPublished } from './use-published-rules';

/**
 * History's "Put the old one back", the rules: which of the values the live
 * revision changed can go back to what the revision before it published.
 * Pure, so the screen offers exactly what the writer, old-value.ts, accepts.
 * A cover, a series' or photograph's words, and an order only: each is one
 * authored field whose published value is the authored one. A photograph the
 * live revision added to a series, took out of one, or moved to another can
 * go back too, on its own: oldPlaceOf().
 */
export const OLD_VALUE_FIELDS: Partial<Record<AuthoredKind, readonly string[]>> = {
    series: ['cover', 'title', 'statement', 'shortStatement', 'photoIds'],
    photo: ['title', 'alt', 'caption'],
};

export const canPutOldBack = (kind: AuthoredKind, field: string): boolean => OLD_VALUE_FIELDS[kind]?.includes(field) ?? false;

/** `moved`: the draft's value isn't the live one any more. `back`: it's the old one already. */
export type OldValue =
    | { ok: true; record: AuthoredRecord; value: unknown; liveHash: string; oldHash: string }
    | { ok: false; code: 'moved' | 'back' | 'inbox' | 'new-image' | 'photographs' | 'no-value' };

export interface OldValueInput {
    layer: WorkingLayer;
    review: ReviewContext;
    /** The revision that was live before, and the live one. */
    before: RevisionContent;
    live: { revisionId: string; content: RevisionContent };
    ref: { kind: AuthoredKind; id: string };
    field: string;
}

const own = (record: AuthoredRecord, field: string) => (record as unknown as Record<string, unknown>)[field];
const bytesOf = (content: Pick<RevisionContent, 'photos'>, photoId: string) => content.photos.find((photo) => photo.id === photoId)?.assetRevision;

export function oldValueOf({ layer, review, before, live, ref, field }: OldValueInput): OldValue {
    const record = canPutOldBack(ref.kind, field) ? recordOf(layer, ref) : null;
    // A draft that hasn't caught up with the live revision yet holds nothing to compare.
    if (record === null || record.baseRevisionId !== live.revisionId) return { ok: false, code: 'no-value' };
    const published = (content: RevisionContent) => publishedValue(content, { record: ref, field });
    const [was, is] = [published(before), published(live.content)];
    // A record the revision before didn't publish has no old value.
    if (!(ref.kind === 'series' ? before.series : before.photos).some((entry) => entry.id === ref.id)) return { ok: false, code: 'no-value' };
    const now = hashValue(own(record, field));
    const liveNow = authoredFromPublished(record, field, is);
    const old = authoredFromPublished(record, field, was);
    if (old.ok && hashValue(old.value) === now) return { ok: false, code: 'back' };
    if (field === 'photoIds' && Array.isArray(is) && hashValue([...is].sort()) !== hashValue([...(own(record, field) as string[])].sort())) return { ok: false, code: 'photographs' };
    if (!liveNow.ok || hashValue(liveNow.value) !== now || inConflict(record as { conflicts?: { field: string }[] }, field)) return { ok: false, code: 'moved' };
    if (!old.ok) return { ok: false, code: field === 'cover' || field === 'photoIds' ? (was === null ? 'no-value' : 'photographs') : 'no-value' };
    // A published series always has these words, so a blank one would only block the next publish.
    if (record.kind === 'series' && typeof old.value === 'string' && !/\S/.test(old.value)) return { ok: false, code: 'no-value' };
    // Words and a cover's place describe the image as it was.
    const photoId = record.kind === 'photo' ? record.id : field === 'cover' ? (old.value as { photoId: string }).photoId : null;
    if (photoId !== null) {
        const draft = layer.photos.find((photo) => photo.id === photoId)?.assetRevision;
        if (draft === undefined || bytesOf(before, photoId) !== draft) return { ok: false, code: 'new-image' };
    }
    if (inboxReviewOf({ record: ref, field }, { layer, active: null, review }) !== null) return { ok: false, code: 'inbox' };
    return { ok: true, record, value: old.value, liveHash: now, oldHash: hashValue(old.value) };
}

/** The field a photograph's place goes by: which series shows it. */
export const PLACE_FIELD = 'series';

/** `in-use`: the series it would leave needs it. `series`: the series it would go back to isn't published in the draft. `gone`: its file or its record is. */
export type OldPlaceRefusal = 'moved' | 'back' | 'inbox' | 'new-image' | 'in-use' | 'series' | 'gone' | 'no-value';

/** `from`: the series that has it now, to take it out of. `to`: the one it goes back to, and where. One of the two is null when no series had it on that side. */
export type OldPlace =
    | { ok: true; from: AuthoredSeries | null; to: { series: AuthoredSeries; at: Placement } | null; liveHash: string; oldHash: string }
    | { ok: false; code: OldPlaceRefusal };

export interface OldPlaceInput extends Pick<OldValueInput, 'layer' | 'review' | 'before' | 'live'> {
    registry: Registry | null;
    photoId: string;
}

const holding = (series: readonly { id: string; photoIds: readonly string[] }[], photoId: string) => series.find((entry) => entry.photoIds.includes(photoId))?.id ?? null;

/**
 * Whether one photograph can go back to the series the revision before
 * showed it in, or out of the one the live revision added it to. Only its
 * own place is judged, so an order changed since, or another photograph put
 * back, doesn't stop it. It never clears a cover, an opening photograph or a
 * chapter's start on the way: the owner chooses another first.
 */
export function oldPlaceOf({ layer, review, registry, before, live, photoId }: OldPlaceInput): OldPlace {
    const no = (code: OldPlaceRefusal): OldPlace => ({ ok: false, code });
    const [was, is] = [holding(before.series, photoId), holding(live.content.series, photoId)];
    if (was === is) return no('no-value');
    // A series that began or left with this revision is a change of its own, not a photograph's.
    if (is !== null && was === null && !before.series.some((entry) => entry.id === is)) return no('no-value');
    if (was !== null && !live.content.series.some((entry) => entry.id === was)) return no('no-value');
    const draft = (id: string | null) => (id === null ? null : layer.series.find((entry) => entry.id === id) ?? null);
    const [from, to] = [draft(is), draft(was)];
    if ((is !== null && from === null) || (was !== null && to === null)) return no('no-value');
    const records = [from, to].filter((entry) => entry !== null);
    // A draft that hasn't caught up with the live revision yet holds nothing to compare.
    if (records.some((entry) => entry.baseRevisionId !== live.revisionId)) return no('no-value');
    const now = layer.series.filter((entry) => entry.visibility === 'published' && entry.photoIds.includes(photoId)).map((entry) => entry.id);
    if (was === null ? now.length === 0 && !from!.photoIds.includes(photoId) : now.length === 1 && now[0] === was) return no('back');
    // In both: a move back whose second write didn't land, which the same press finishes.
    if (!now.every((id) => id === is || id === was) || (is !== null && !now.includes(is)) || (is === null && now.length > 0)) return no('moved');
    if (records.some((entry) => inConflict(entry, 'photoIds'))) return no('moved');
    if (records.some((entry) => inboxReviewOf({ record: { kind: 'series', id: entry.id }, field: 'photoIds' }, { layer, active: null, review }) !== null)) return no('inbox');
    if (from && (from.cover?.photoId === photoId || from.openingPhotoId === photoId || from.chapters.some((chapter) => chapter.startPhotoId === photoId))) return no('in-use');
    const hashes = { liveHash: hashValue(is), oldHash: hashValue(was) };
    if (to === null) return { ok: true, from, to: null, ...hashes };
    if (to.visibility !== 'published') return no('series');
    const photo = layer.photos.find((entry) => entry.id === photoId);
    const known = registry?.photos[photoId];
    // The rule a photograph joins a series by on its own page: approved, and its file in the library.
    if (photo === undefined || known === undefined || known.sourceHealth !== 'present' || known.mergedInto !== undefined) return no('gone');
    if (bytesOf(before, photoId) !== photo.assetRevision) return no('new-image');
    if (['alt', 'title', 'caption'].some((field) => inboxReviewOf({ record: { kind: 'photo', id: photoId }, field }, { layer, active: null, review }) !== null)) return no('inbox');
    // After the nearest photograph that came before it and is still there.
    const order = before.series.find((entry) => entry.id === was)!.photoIds;
    const after = order.slice(0, order.indexOf(photoId)).findLast((id) => to.photoIds.includes(id));
    return { ok: true, from, to: { series: to, at: after === undefined ? 'start' : { after } }, ...hashes };
}
