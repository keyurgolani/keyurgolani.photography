import { photoEntryName, type PhotoAlt } from '@/lib/a11y/photoName';
import type { SeriesFacts } from '@/lib/catalog/projections/series';

/** The suffix that keeps the cover's link name apart from its own sequence entry's (contract rule 2: names are unique). */
export const COVER_SUFFIX = 'series cover';

/** The cover link's name: its photograph's photoEntryName(), then COVER_SUFFIX. */
export function coverEntryName(input: Parameters<typeof photoEntryName>[0]): string {
    return `${photoEntryName(input)}, ${COVER_SUFFIX}`;
}

/** The projection's description as #1's alt union: described text, or decorative when there's none. */
export function altOf(description: string | null): PhotoAlt {
    return description === null ? { kind: 'decorative' } : { kind: 'described', text: description };
}

/** How many locations the facts show by name (#5). Any past it are counted, never listed. */
export const MAX_LOCATIONS = 3;

/** The first MAX_LOCATIONS, then how many more. Each takes a line of its own, since a place is often "Kerry Park, Seattle, Washington". */
export function locationLines(values: readonly string[]): string[] {
    const more = values.length - MAX_LOCATIONS;
    return more > 0 ? [...values.slice(0, MAX_LOCATIONS), `and ${more} more`] : [...values];
}

/** "2019 to 2023", or one year. */
export function yearsLabel(captured: NonNullable<SeriesFacts['captured']>): string {
    return captured.fromYear === captured.toYear ? String(captured.fromYear) : `${captured.fromYear} to ${captured.toYear}`;
}

/** Where the capture years came from, and how many entries carry a date when not all of them do. */
export function capturedSource(datedCount: number, total: number): string {
    return datedCount < total ? `From capture dates, ${datedCount} of ${total} dated` : 'From capture dates';
}

/** Where the places came from, and how many entries name one when not all of them do, so one place never speaks for the whole series. */
export function placesSource(placedCount: number, total: number): string {
    return placedCount < total ? `From the photograph records, ${placedCount} of ${total} with a place` : 'From the photograph records';
}
