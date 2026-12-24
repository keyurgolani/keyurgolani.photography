import path from 'node:path';
import { isDeletedSeries } from '../catalog/deleted-series';
import type { AuthoredSeries } from '../catalog/types';
import { readAuthoredRecord } from '../catalog/working-layer';
import { readVersionedDocument, writeVersionedDocument } from '../storage/document';
import { ensureDirectory } from '../storage/fsx';
import type { LockContext } from '../storage/lock';

/**
 * Which series each New series form made, so a press repeated after its
 * answer was lost gets that series, not a second one of the same title. The
 * form sends a random key it keeps until an answer says a series was made.
 *
 * It's one version folder, `curation/series-made/` (lib/storage/document.ts),
 * written under the authored lock before the series itself, so a stop between
 * the two leaves a note of a series that isn't there, never a series without
 * its note. The note names the time of the series' own review stamps, which
 * tells it from another series that took the ID later. Losing the folder
 * costs only this: a repeated press makes a second series, as it did before.
 */

export const SERIES_KEY_RE = /^[0-9a-f]{32}$/;
/** A repeat follows its first press closely, so a few are plenty. */
const KEEP = 20;

export interface MadeSeries {
    key: string;
    /** As the form sent them, cleaned: a press with another title or address asks for another series. */
    title: string;
    typed: string;
    seriesId: string;
    reviewedAt: string;
}

export const seriesMadeDir = (root: string) => path.join(/*turbopackIgnore: true*/ root, 'curation', 'series-made');

const isMade = (value: unknown): value is MadeSeries =>
    typeof value === 'object' && value !== null && (['key', 'title', 'typed', 'seriesId', 'reviewedAt'] as const).every((name) => typeof (value as Record<string, unknown>)[name] === 'string');

async function read(root: string): Promise<{ version: number; made: MadeSeries[] }> {
    const stored = await readVersionedDocument(seriesMadeDir(root));
    const made = stored?.value.made;
    return { version: stored?.version ?? 0, made: Array.isArray(made) ? made.filter(isMade) : [] };
}

/** The series an earlier press of this form made for the same title and address, as it is now, or null. */
export async function madeBefore(root: string, press: Pick<MadeSeries, 'key' | 'title' | 'typed'>): Promise<AuthoredSeries | null> {
    try {
        const { made } = await read(root);
        const note = made.find((entry) => entry.key === press.key && entry.title === press.title && entry.typed === press.typed);
        if (!note) return null;
        const series = await readAuthoredRecord(root, 'series', note.seriesId);
        return series && !isDeletedSeries(series) && Object.values(series.review?.fields ?? {}).some((stamp) => stamp.reviewedAt === note.reviewedAt) ? series : null;
    } catch (error) {
        console.warn('[curation] What New series made before could not be read, so a repeated press makes a new one:', error);
        return null;
    }
}

/** Note the series about to be made. Never what stops one from being made. */
export async function noteMade(root: string, note: MadeSeries, hold: LockContext): Promise<void> {
    try {
        hold.signal.throwIfAborted();
        const { version, made } = await read(root);
        const dir = seriesMadeDir(root);
        await ensureDirectory(path.dirname(dir));
        await writeVersionedDocument(dir, { schemaVersion: 1, version: version + 1, made: [...made, note].slice(-KEEP) }, version);
    } catch (error) {
        console.warn('[curation] A new series could not be noted, so a repeated press would make a second one:', error);
    }
}
