import type { AuthoredSeries } from './types';

/**
 * A series deleted in the curator (lib/curation/series-form.ts). Nothing is
 * taken off the disk: its record is written as a hidden one, off Work and
 * Home, whose visibility's review stamp names DELETED_BY. So the stored
 * format is the one every version reads: one without this file shows the
 * series as hidden, with no photographs. Compile leaves it out as it does any
 * hidden series, its address answers as one's does, and a restore of a
 * revision that published it brings it back (rebase.ts), which drops the
 * stamp. So does any later choice of its visibility, and a photograph put in
 * it from the command line.
 */
export const DELETED_BY = 'curator:web:delete-series';

export const isDeletedSeries = (series: Pick<AuthoredSeries, 'visibility' | 'photoIds' | 'review'>): boolean =>
    series.visibility === 'hidden' && series.photoIds.length === 0 && series.review?.fields.visibility?.actor === DELETED_BY;
