import type { AuthoredRecord, AuthoredSeries, FieldReview, ReviewStamp } from './types';

/**
 * A series deleted in the curator (lib/curation/series-form.ts). Nothing is
 * taken off the disk: its record is written as a hidden one, off Work and
 * Home, whose visibility's review stamp names DELETED_BY. So the stored
 * format is the one every version reads: one without this file shows the
 * series as hidden, with no photographs. Compile leaves it out as it does any
 * hidden series, its address answers as one's does, and a restore of a
 * revision that published it brings it back (rebase.ts), which drops the
 * stamp. So does any later choice of its visibility, and a photograph put in
 * it from the command line (withoutDeletion()).
 */
export const DELETED_BY = 'curator:web:delete-series';

export const isDeletedSeries = (series: Pick<AuthoredSeries, 'visibility' | 'photoIds' | 'review'>): boolean =>
    series.visibility === 'hidden' && series.photoIds.length === 0 && series.review?.fields.visibility?.actor === DELETED_BY;

/**
 * The stamps of a series a write brought back, or one that holds a photograph, with the delete's mark off: the owner
 * hid it, and that's all that's left to say. Kept on, taking its last photograph out again would delete it with no
 * question asked. A write that leaves a deleted series deleted keeps the mark, and so does the delete itself.
 */
export function withoutDeletion(existing: AuthoredRecord | null, next: AuthoredRecord, stamps: ReviewStamp | undefined, actor: string | undefined): ReviewStamp | undefined {
    const stamp: FieldReview | undefined = stamps?.fields.visibility;
    if (next.kind !== 'series' || stamp?.actor !== DELETED_BY) return stamps;
    if (actor === DELETED_BY || (existing?.kind === 'series' && isDeletedSeries(existing) && isDeletedSeries({ ...next, review: stamps }))) return stamps;
    return { fields: { ...stamps!.fields, visibility: { ...stamp, actor: 'curator:web' } } };
}
