import type { CatalogChange, CatalogDiff } from '../catalog/diff';
import { canPutOldBack, oldPlaceOf, oldValueOf, PLACE_FIELD, type OldPlaceRefusal, type OldValue } from '../catalog/old-value-rules';
import type { ReviewContext } from '../catalog/review';
import type { RevisionContent, WorkingLayer } from '../catalog/types';
import type { Registry } from '../identity/types';
import type { ChangedItem, ChangedView } from './publish-facts';
import { compareOf, fieldName, Names, summaryOf, type LedgerInput } from './publish-view';

/**
 * History's "What it changed", on the live entry: the differences between
 * the revision that was live before and the live one, in the ledger's words.
 * A cover, words, an order, or a photograph added to a series or taken out
 * of one also carries what puts the old one back in the draft, or why it
 * can't go. Pure: changed-load.ts reads the data root.
 */

export interface ChangedInput {
    diff: CatalogDiff;
    layer: WorkingLayer;
    review: ReviewContext;
    registry: Registry | null;
    before: { revisionId: string; content: RevisionContent };
    live: { revisionId: string; content: RevisionContent };
}

/** Changes with nothing to put back that are listed by name; the rest are counted. */
const OTHERS_MOST = 12;
const MOVES_MOST = 4;

const WHY: Record<Extract<OldValue, { ok: false }>['code'], string> = {
    back: 'The old one is back in the draft. Publish it for visitors to see it.',
    moved: "You changed it again in the draft, so the old one can't go back over it.",
    photographs: "The draft holds other photographs in this series now, so the old one can't go back.",
    'new-image': "The photograph has a new image in the draft, which the old one doesn't fit.",
    inbox: 'Its Inbox item needs a decision first.',
    'no-value': '',
};

const WHY_PLACE: Record<OldPlaceRefusal, string> = {
    back: 'The draft has it as it was before. Publish it for visitors to see the change.',
    moved: "You moved it again in the draft, so it can't go back from here.",
    inbox: 'An Inbox item needs a decision first.',
    'new-image': "The photograph has a new image in the draft, so it can't go back as it was.",
    'in-use': "It's the cover, the opening photograph or a chapter's first photograph in the draft, so choose another there first.",
    series: "The series it was in isn't published in the draft now, so it can't go back.",
    gone: "Its file isn't in the library now, so it can't go back.",
    'no-value': '',
};

export function changedView({ diff, layer, review, registry, before, live }: ChangedInput): ChangedView {
    // The ledger's own words and comparisons, with the revision before as the published side and the live one as the draft's.
    const input: LedgerInput = { diff, layer, review, registry, active: before.content, candidate: live.content, activations: [], issues: null, media: { draft: (url) => url, live: (url) => url } };
    const names = new Names(input);
    const began = new Set(diff.changes.filter((change) => change.record.kind === 'series' && change.category === 'new' && change.field === '').map((change) => change.record.id));
    const inNewSeries = (photoId: string) => live.content.series.some((series) => began.has(series.id) && series.photoIds.includes(photoId));
    const fields: ChangedItem[] = [];
    const others: ChangedItem[] = [];
    const orders = new Map<string, CatalogChange[]>();
    for (const change of diff.changes) {
        const { record, field, category } = change;
        if (!change.visible || category === 'derived' || category === 'missing') continue;
        if (record.kind === 'series' && category === 'moved' && field.startsWith('photoIds[')) {
            // One order, however many photographs moved in it.
            orders.set(record.id, [...(orders.get(record.id) ?? []), change]);
            continue;
        }
        // A new series is one change, and its photographs come with it.
        if (record.kind === 'photo' && category === 'new' && inNewSeries(record.id)) continue;
        const summary = summaryOf(change, input, names);
        const place = record.kind === 'photo' && (category === 'new' || category === 'removed' || (category === 'moved' && field === PLACE_FIELD)) ? placeOf(record.id, summary) : null;
        if (place) fields.push(place);
        else if (record.kind !== 'site' && category === 'authored' && canPutOldBack(record.kind, field)) fields.push(itemOf({ kind: record.kind, id: record.id }, field, { summary, ...compareOf(change, input, names) }));
        else others.push({ key: `other-${change.id}`, summary });
    }
    for (const [id, moves] of orders) {
        const position = (side: CatalogChange['before']) => String((side as { position?: number } | null)?.position ?? '');
        const lines = moves.map((move) => `${names.photo(move.field.slice('photoIds['.length, -1))} from ${position(move.before)} to ${position(move.after)}`);
        const more = lines.length - MOVES_MOST;
        const shown = moves.length === 1 ? compareOf(moves[0], input, names) : { detail: `${lines.slice(0, MOVES_MOST).join(', ')}${more > 0 ? `, and ${more} more` : ''}.` };
        fields.push(itemOf({ kind: 'series', id }, 'photoIds', { summary: `${names.series(id)}: the order changes`, ...shown }));
    }
    return { items: [...fields, ...others.slice(0, OTHERS_MOST)], more: Math.max(0, others.length - OTHERS_MOST) };

    /** A photograph added to a series, taken out of one, or moved. Null when it came or went with its series, which is listed itself. */
    function placeOf(photoId: string, summary: string): ChangedItem | null {
        const old = oldPlaceOf({ layer, review, registry, before: before.content, live, photoId });
        const key = `old-photo-${photoId}-${PLACE_FIELD}`;
        if (!old.ok) return WHY_PLACE[old.code] ? { key, summary, why: WHY_PLACE[old.code], ...(old.code === 'back' ? { back: true as const } : {}) } : null;
        const label = old.to ? `Put it back in ${names.series(old.to.series.id)}` : `Take it out of ${names.series(old.from!.id)}`;
        return { key, summary, old: { kind: 'photo', id: photoId, field: PLACE_FIELD, valueHash: old.liveHash, oldHash: old.oldHash, before: before.revisionId, live: live.revisionId, record: names.photo(photoId), label } };
    }

    function itemOf(ref: { kind: 'series' | 'photo'; id: string }, field: string, shown: Pick<ChangedItem, 'summary' | 'detail' | 'compare'>): ChangedItem {
        const key = `old-${ref.kind}-${ref.id}-${field}`;
        const old = oldValueOf({ layer, review, before: before.content, live, ref, field });
        if (!old.ok) return { key, ...shown, ...(WHY[old.code] ? { why: WHY[old.code], ...(old.code === 'back' ? { back: true as const } : {}) } : {}) };
        return { key, ...shown, old: { ...ref, field, valueHash: old.liveHash, oldHash: old.oldHash, before: before.revisionId, live: live.revisionId, record: `the ${fieldName({ record: ref, field })} of ${names.record(ref)}` } };
    }
}
