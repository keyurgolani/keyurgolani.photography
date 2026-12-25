import { hashValue, inboxReviewOf, publishedValue, recordOf, type ReviewContext } from './review';
import { inConflict } from './review-reasons';
import type { AuthoredKind } from './schema';
import type { AuthoredRecord, RevisionContent, WorkingLayer } from './types';
import { authoredFromPublished } from './use-published-rules';

/**
 * History's "Put the old one back", the rules: which of the values the live
 * revision changed can go back to what the revision before it published.
 * Pure, so the screen offers exactly what the writer, old-value.ts, accepts.
 * A cover, a series' or photograph's words, and an order only: each is one
 * authored field whose published value is the authored one.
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
