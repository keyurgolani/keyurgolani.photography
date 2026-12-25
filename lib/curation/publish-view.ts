import { positionsPhrase, type CatalogChange, type CatalogDiff } from '../catalog/diff';
import { DELETED_BY, isDeletedSeries } from '../catalog/deleted-series';
import { hashValue, inboxReviewOf, publishedIndexes, type FieldReviewState, type InboxItem, type PublishedIndex, type ReviewContext } from '../catalog/review';
import { SERIES_ID_RE } from '../catalog/schema';
import { USE_PUBLISHED_REASONS, publishedValueOffer } from '../catalog/use-published-rules';
import { INBOX_REASONS, isGeneratedAlt, restampReason, type RestampReason } from '../catalog/review-reasons';
import type { Activation, AuthoredRecord, CandidateContent, CandidatePhotoRecord, Issue, IssueRecord, PublicPhotoRecord, RevisionContent, WorkingLayer } from '../catalog/types';
import type { Registry } from '../identity/types';
import { type Blocker, type BlockerLink, type Compare, type Fix, type KindLabel, type Ledger, type LedgerRow, type Picture, type PublishWarning, type ReviewLabel, type ReviewTarget, type SeriesSet, type StripEntry, type UsePublishedFix, type Way } from './publish-facts';
import { textDiff } from './text-diff';
import { fileParts, shortIdOf } from './inbox-view';
import { describeHref, rowId as photoRowId, seriesName } from './series-view';
import { dayToken } from './publish-history';

/**
 * #16's Publish screen (16-3): the ledger rows and the blocker list, from one
 * function (the join, spec "Server side"). It takes the diff, the review
 * context and, after Validate or Publish, the answer's diagnostics, and
 * returns both, so every blocker in the result has exactly one row that says
 * so, with its fix. Summaries are in visitor terms, by title or file name,
 * never 16-1's CLI summary. Pure: the page's loader reads the data root.
 */

export interface LedgerInput {
    diff: CatalogDiff;
    layer: WorkingLayer;
    active: RevisionContent;
    candidate: CandidateContent;
    registry: Registry | null;
    review: ReviewContext;
    activations: readonly Activation[];
    /** The answer's errors, or null on a page load, where the review state predicts them. */
    issues: readonly Issue[] | null;
    /**
     * On a page load, the issues the load's own check of the draft found, or null when it ran none. The reviews and
     * conflicts it stops on are read from the draft itself, so they show without it.
     */
    diagnostics?: readonly Issue[] | null;
    /** A `/media` URL for an image of the candidate (the preview's mirror) and of the active revision. */
    media: { draft: (url: string) => string; live: (url: string) => string };
}

type Json = CatalogChange['before'];
type PhotoLike = CandidatePhotoRecord | PublicPhotoRecord;

const SERIES_FIELD: Record<string, string> = {
    title: 'title',
    statement: 'statement',
    shortStatement: 'short statement',
    cover: 'cover',
    chapters: 'chapters',
    openingPhotoId: 'opening photograph',
    accent: 'accent colour',
    slug: 'address',
    slugAliases: 'former addresses',
    photoIds: 'order',
    visibility: 'visibility',
};

const PHOTO_FIELD: Record<string, string> = {
    alt: 'description',
    title: 'title',
    caption: 'caption',
    credit: 'credit',
    location: 'location',
    capturedAt: 'capture date',
    focalPoint: 'focal point',
    crop: 'crop',
    accent: 'accent colour',
    assetRevision: 'image revision',
};

const DERIVED_FIELD: Record<string, string> = {
    width: 'size',
    height: 'size',
    aspectRatio: 'size',
    variants: 'image set',
    profileId: 'image set',
    lqip: 'colour summary',
    technical: 'camera details',
    capturedAt: 'capture date',
};

const TEXT_FIELDS = new Set(['title', 'statement', 'shortStatement', 'caption', 'credit', 'location']);

/** The action's label for each reason a stamp-only review may clear (decision 2, review-reasons.ts's RESTAMP_REASONS). */
const RESTAMP: Record<RestampReason, string> = {
    'active-moved': 'Still right, mark reviewed',
    'base-unreadable': 'Still right, mark reviewed',
    'asset-replaced': 'Still right, mark reviewed',
    'cover-replaced': 'Still right, mark reviewed',
    edited: 'Mark reviewed',
    'no-stamp': 'Mark reviewed',
    generated: 'Mark reviewed',
};

/** What the CLI or a restore has to do, for a reason the screen can't clear. */
const HINT_ONLY: Partial<Record<NonNullable<FieldReviewState['reason']>, string>> = {
    'no-record': 'Its record is gone from the working layer. Restore it from a backup, or publish without the change.',
    'backfill-unreadable': "authored/review-backfill.json can't be read. Restore it from the data-root backup; never edit or delete it.",
    'inbox-unread': "The inbox couldn't be read. Load the page again.",
};

const valueOf = (record: AuthoredRecord, field: string): unknown => (record as unknown as Record<string, unknown>)[field];
const pad = (n: number) => String(n).padStart(2, '0');
const keyOf = (record: IssueRecord, field: string) => `${record.kind}:${record.id}:${field}`;

/** The page's names for records, read from the candidate, then the active revision, then the working layer and the registry. */
export class Names {
    constructor(private readonly input: Pick<LedgerInput, 'active' | 'candidate' | 'layer' | 'registry'>) {}

    series(id: string): string {
        const { candidate, active, layer } = this.input;
        const held = [candidate, active, layer].flatMap(({ series }) => series.find((entry) => entry.id === id) ?? []);
        // Its ID only when nothing holds it, so there's no title to know it by.
        return held.length > 0 ? seriesName(held.find((entry) => entry.title.trim())?.title ?? '') : id;
    }

    /** Whether the curator deleted this series, so no page of its own is left to link to. */
    deleted(id: string): boolean {
        const series = this.input.layer.series.find((entry) => entry.id === id);
        return series !== undefined && isDeletedSeries(series);
    }

    /** A photograph by its title, or its file's name, with its folders when another file is named the same. */
    photo(id: string): string {
        const { candidate, active, layer, registry } = this.input;
        const title = candidate.photos.find((entry) => entry.id === id)?.title ?? active.photos.find((entry) => entry.id === id)?.title ?? layer.photos.find((entry) => entry.id === id)?.title;
        if (title) return title;
        const source = registry?.photos[id]?.source?.path;
        if (!source) return shortIdOf(id);
        const { name } = fileParts(source);
        const shared = Object.entries(registry?.photos ?? {}).some(([other, photo]) => other !== id && photo.source?.path && fileParts(photo.source.path).name === name);
        return shared ? source : name;
    }

    record(record: IssueRecord): string {
        if (record.kind === 'site') return 'Home';
        return record.kind === 'series' ? this.series(record.id) : this.photo(record.id);
    }
}

/**
 * A photograph's name where a revision is all there is to read it from, as in History: its title, else its file's name,
 * as the ledger falls back to, else how its description starts. Its ID's start only when nothing else is known.
 */
export function revisionPhotoNames(contents: readonly (Pick<RevisionContent, 'photos'> | null)[], registry: Registry | null): (id: string) => string {
    const photos = contents.flatMap((content) => content?.photos ?? []);
    return (id) => {
        const versions = photos.filter((photo) => photo.id === id);
        const title = versions.find((photo) => photo.title)?.title;
        if (title) return title;
        const source = registry?.photos[id]?.source?.path;
        if (source) return fileParts(source).name;
        const alt = versions.flatMap(({ alt }) => (alt.kind === 'described' ? [alt.text.trim()] : [])).find(Boolean);
        if (alt) return alt.length > 40 ? `${alt.slice(0, 40).replace(/\s+\S*$/, '')}…` : alt;
        return `Photograph ${id.replace(/^ph_/, '').slice(0, 8)}`;
    };
}

/** A revision's number, for an owner's sentence about what a review was made against. */
function revisionNumberOf(activations: readonly Activation[], revisionId: string | null): number | null {
    if (revisionId === null) return null;
    return activations.find((activation) => activation.status === 'committed' && activation.revisionId === revisionId)?.revisionNumber ?? null;
}

/** The smallest WebP (else any) derivative of a photograph, as a picture the screen can show. */
function pictureOf(photo: PhotoLike | undefined, url: (path: string) => string, alt: string): Picture | null {
    if (!photo) return null;
    const widths = Object.keys(photo.variants).sort((a, b) => Number(a) - Number(b));
    for (const width of widths) {
        const formats = photo.variants[width as keyof typeof photo.variants];
        const file = formats?.webp ?? Object.values(formats ?? {})[0];
        if (file) return { src: url(file.url), alt };
    }
    return null;
}

function altText(photo: PhotoLike | undefined): string {
    const alt = photo?.alt;
    return alt?.kind === 'described' && alt.text.trim() !== '' ? alt.text : 'Image, no description yet';
}

function altValue(value: Json): string | null {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
    const kind = (value as { kind?: unknown }).kind;
    if (kind === 'described') return String((value as { text?: unknown }).text ?? '');
    if (kind === 'decorative') return 'Decorative, no description';
    // Carried over at the launch: no description yet, and named by its place until there is one.
    if (kind === 'position') return 'No description yet, named by its place';
    return null;
}

const asText = (value: Json): string | null => (value === null ? null : typeof value === 'string' ? value : JSON.stringify(value));

/** A text compare with its word diff (A9). */
const textCompare = (before: string | null, after: string | null): Compare => ({ type: 'text', before, after, diff: textDiff(before, after) });

/** The chapter a `chapters[<id>]` row is about, by its ID. */
const chapterIdOf = (field: string): string | null => (field.startsWith('chapters[') ? field.slice('chapters['.length, -1) : null);

/** The candidate's placement of a photograph, by series. */
function placementOf(content: CandidateContent | RevisionContent, photoId: string): { seriesId: string; position: number } | null {
    for (const series of content.series) {
        const index = series.photoIds.indexOf(photoId);
        if (index >= 0) return { seriesId: series.id, position: index + 1 };
    }
    return null;
}

interface Built {
    rows: Map<string, LedgerRow>;
    group: Map<string, 'authored' | 'derived' | 'health'>;
    /** Each row's change, for the blockers. */
    change: Map<string, CatalogChange>;
}

/**
 * The diff's changes, with a series' photographs in the order it shows them, where the diff goes by their IDs, which
 * no page shows (gc-8). One that leaves comes last, by the place it had. Everything else keeps the diff's order.
 */
function inSeriesOrder({ diff, candidate, active }: LedgerInput): CatalogChange[] {
    const places = new Map<string, number>();
    for (const content of [candidate, active]) for (const series of content.series) for (const id of series.photoIds) if (!places.has(id)) places.set(id, places.size);
    const placeOf = ({ record, field }: CatalogChange) => places.get(record.kind === 'photo' ? record.id : field.slice('photoIds['.length, -1)) ?? places.size;
    // The rows that are about one photograph's place, which only change places with each other.
    const listOf = ({ record, field }: CatalogChange) => (record.kind === 'photo' ? 'photographs' : record.kind === 'series' && field.startsWith('photoIds[') ? record.id : null);
    const lists = new Map<string, CatalogChange[]>();
    for (const change of diff.changes) {
        const list = listOf(change);
        if (list === null) continue;
        if (lists.has(list)) lists.get(list)!.push(change);
        else lists.set(list, [change]);
    }
    for (const list of lists.values()) list.sort((a, b) => placeOf(a) - placeOf(b));
    return diff.changes.map((change) => {
        const list = listOf(change);
        return list === null ? change : lists.get(list)!.shift()!;
    });
}

/** The rows of one diff, the join's first half. */
function rowsOf(input: LedgerInput, names: Names): Built {
    const built: Built = { rows: new Map(), group: new Map(), change: new Map() };
    const published = publishedIndexes();
    for (const change of inSeriesOrder(input)) {
        if (!change.visible && change.category !== 'missing') continue;
        const id = `chg-${change.id}`;
        const usePublished = publishedFixFor(change, input, names, published);
        const deleted = change.category === 'visibility' ? input.layer.series.find((series) => series.id === change.record.id && isDeletedSeries(series)) : undefined;
        const group = change.category === 'missing' ? 'health' : change.category === 'derived' || change.category === 'asset' ? 'derived' : 'authored';
        built.rows.set(id, {
            id,
            kind: deleted ? 'Removed' : kindOf(change),
            review: reviewOf(change, input),
            summary: summaryOf(change, input, names),
            blocks: false,
            ...detailOf(change, input, names),
            ...compareOf(change, input, names),
            ...(usePublished ? { usePublished } : {}),
            ...(deleted ? { putBack: { seriesId: deleted.id, version: deleted.version, name: names.series(deleted.id) } } : {}),
        });
        dismissedStill(built.rows.get(id)!, change, input, names);
        built.group.set(id, group);
        built.change.set(id, change);
    }
    return built;
}

/**
 * A photograph whose Inbox item was dismissed after an approval placed it: its series still holds it, so this publish
 * shows it. Its reviews stand, and the row says so rather than reading as any other addition (gc-1).
 */
function dismissedStill(row: LedgerRow, change: CatalogChange, input: LedgerInput, names: Names): void {
    if (change.record.kind !== 'photo' || change.category !== 'new' || describeItem(change.record.id, input.review)?.status !== 'dismissed') return;
    const at = placementOf(input.candidate, change.record.id);
    if (!at) return;
    const series = names.series(at.seriesId);
    row.detail = [row.detail, `You dismissed its Inbox item, but ${series} still holds it, so this publishes it.`].filter(Boolean).join(' ');
    if (SERIES_ID_RE.test(at.seriesId)) row.ways = [{ label: `Open it in ${series}`, name: names.photo(change.record.id), href: `${SERIES_SCREEN}/${encodeURIComponent(at.seriesId)}#${photoRowId(change.record.id)}` }];
}

/**
 * A9's "Use the published value" for a row, from the rule the writer and
 * `photos review --use-published` share: only a row whose own field went
 * stale because the live revision moved, or is in conflict, and with no
 * Inbox item to decide first. Rows that can't qualify are skipped before
 * the rule reads anything.
 */
function publishedFixFor(change: CatalogChange, input: LedgerInput, names: Names, published: (content: LedgerInput['active']) => PublishedIndex): UsePublishedFix | null {
    const candidate = change.review.fields.some((entry) => entry.state === 'stale' && entry.reason !== undefined && USE_PUBLISHED_REASONS.has(entry.reason)) || recordIn(input.layer, change.record)?.conflicts?.length;
    if (!candidate) return null;
    const offer = publishedValueOffer(change, { layer: input.layer, active: input.active, review: input.review, published: published(input.active) });
    if (!offer.ok) return null;
    const { target } = offer;
    const name = names.record(change.record);
    const part = rowPart(change, input, names);
    const label = `the ${fieldName({ record: change.record, field: target.field })} of ${name}${part ? `, from ${part}` : ''}`;
    const note = target.field === 'photoIds' ? `This puts back the whole published order of ${name}.` : target.field === 'chapters' ? `This puts back every published chapter of ${name}.` : undefined;
    return { kind: target.record.kind, id: target.record.id, field: target.field, version: target.version, valueHash: target.valueHash, record: label, ...(note ? { note } : {}) };
}

function kindOf(change: CatalogChange): KindLabel {
    switch (change.category) {
        case 'new':
            return 'New';
        case 'removed':
            return 'Removed';
        case 'moved':
            return 'Moved';
        case 'visibility':
            return 'Hidden';
        case 'route':
            return 'Route';
        case 'asset':
            return 'New image';
        case 'derived':
            return 'Recalculated';
        case 'missing':
            return 'Source health';
        default:
            return 'Changed';
    }
}

function reviewOf(change: CatalogChange, input: LedgerInput): ReviewLabel {
    if (change.category === 'derived' || change.category === 'missing' || change.review.state === 'not-required') return 'automatic';
    // A description that isn't there waits on being written, not on a review.
    const entries = change.review.fields.filter((entry) => !(isAlt(entry) && undescribed(change, input)));
    if (entries.some((entry) => entry.state === 'stale')) return 'stale';
    if (entries.some((entry) => entry.state === 'unreviewed' && entry.reason === 'generated')) return 'generated';
    if (entries.some((entry) => entry.state === 'unreviewed')) return 'not-reviewed';
    return change.category === 'asset' ? 'confirmed' : 'reviewed';
}

/** The ledger's one line for a change, in visitor terms. */
export function summaryOf(change: CatalogChange, input: Pick<LedgerInput, 'active' | 'candidate'>, names: Names): string {
    const { record, field, category } = change;
    const before = change.before as Record<string, Json> | Json[] | null;
    const after = change.after as Record<string, Json> | Json[] | null;
    if (record.kind === 'site') {
        if (field === 'featuredSeriesIds') {
            // Every one, since Home starts on any of them.
            const now = Array.isArray(after) ? after : [];
            return now.length > 0 ? `Home features ${list(now.map((id) => names.series(String(id))))}` : 'Home features no series';
        }
        return 'The Work order changes';
    }
    if (record.kind === 'series') {
        const name = names.series(record.id);
        const chapterId = chapterIdOf(field);
        if (chapterId !== null) return chapterSummary(change, chapterId, name, input, names);
        if (category === 'new') {
            const held = Number((after as Record<string, Json>)?.photoCount ?? 0);
            return `${name} is published, with ${held} ${held === 1 ? 'photograph' : 'photographs'}`;
        }
        if (category === 'removed') return `${name} leaves the site`;
        if (category === 'visibility') return names.deleted(record.id) ? `You deleted ${name}, so it leaves the site` : `${name} is ${String(after)}, so it leaves the site`;
        if (category === 'route') return `${name}: its address changes`;
        if (category === 'derived') {
            const was = (before as Record<string, Json> | null)?.photoCount;
            const now = (after as Record<string, Json> | null)?.photoCount;
            const counted = typeof was === 'number' && typeof now === 'number' && was !== now ? `${name}: ${now} photographs, was ${was}` : null;
            const dated = (change.fields ?? []).some((entry) => entry === 'capturedFrom' || entry === 'capturedTo') ? `${name}: its dates are recalculated` : null;
            const head = counted ?? dated;
            // A9: the photographs a move shifts, which the derived row's positions carry.
            const shifted = change.positions ? positionsPhrase(change.positions) : null;
            if (head && shifted) return `${head}. ${shifted.charAt(0).toUpperCase()}${shifted.slice(1)}`;
            if (shifted) return `${name}: ${shifted}`;
            return head ?? `${name}: its dates are recalculated`;
        }
        if (category === 'moved' && field.startsWith('photoIds[')) {
            const photoId = field.slice('photoIds['.length, -1);
            const from = (before as Record<string, Json> | null)?.position;
            const to = (after as Record<string, Json> | null)?.position;
            return `${names.photo(photoId)} moves from position ${String(from)} to ${String(to)} in ${name}`;
        }
        return `${name}: the ${SERIES_FIELD[field] ?? field} changes`;
    }
    const photo = names.photo(record.id);
    if (category === 'new') {
        const at = placementOf(input.candidate, record.id);
        if (!at) return `Add ${photo}`;
        return at.position === 1 ? `Add ${photo} to ${names.series(at.seriesId)} at the start` : `Add ${photo} to ${names.series(at.seriesId)} after photograph ${pad(at.position - 1)}`;
    }
    if (category === 'removed') {
        const seriesId = (before as Record<string, Json> | null)?.seriesId;
        return typeof seriesId === 'string' ? `${photo} leaves the site, from ${names.series(seriesId)}` : `${photo} leaves the site`;
    }
    if (category === 'moved') {
        const from = (before as Record<string, Json> | null)?.seriesId;
        const to = (after as Record<string, Json> | null)?.seriesId;
        return `${photo} moves from ${names.series(String(from))} to ${names.series(String(to))}`;
    }
    if (category === 'asset') return `${photo} gets a new image`;
    if (category === 'missing') return `${photo}: source missing; last published image kept`;
    if (category === 'derived') {
        if (change.causedBy) return `${photo}: its image set and facts come from the new file`;
        const labels = [...new Set((change.fields ?? []).map((name) => DERIVED_FIELD[name] ?? name))];
        return `${photo}: ${labels.join(', ')} recalculated`;
    }
    if (field === 'alt') {
        const was = altValue(change.before);
        const now = altValue(change.after);
        if (was === null && now !== null && now !== 'Decorative, no description') return `Publish descriptive alternative text for ${photo}`;
        if (now === 'Decorative, no description') return `${photo} becomes decorative`;
        return `${photo}: the description changes`;
    }
    return `${photo}: the ${PHOTO_FIELD[field] ?? field} changes`;
}

/** A chapter row's line (A9): a new chapter, one that goes, a new title, or a new start photograph. */
function chapterSummary(change: CatalogChange, chapterId: string, name: string, input: Pick<LedgerInput, 'active' | 'candidate'>, names: Names): string {
    const value = (side: Json) => (side && typeof side === 'object' && !Array.isArray(side) ? (side as Record<string, Json>) : null);
    const chapterIn = (content: Pick<LedgerInput, 'candidate'>['candidate'] | LedgerInput['active']) => content.series.find((series) => series.id === change.record.id)?.chapters.find((chapter) => chapter.id === chapterId);
    const title = chapterIn(input.candidate)?.title ?? chapterIn(input.active)?.title ?? chapterId;
    switch (change.category) {
        case 'new':
            return `${name}: a new chapter, ${title}, starts at ${names.photo(String(value(change.after)?.startPhotoId ?? ''))}`;
        case 'removed':
            return `${name}: the chapter ${String(value(change.before)?.title ?? title)} is removed`;
        case 'moved':
            return `${name}: the chapter ${title} starts at ${names.photo(String(value(change.after)?.startPhotoId ?? ''))} now`;
        default:
            return `${name}: the chapter ${String(change.before ?? title)} is renamed ${String(change.after ?? title)}`;
    }
}

/** Before and after, only where they help judgment (scope, Visual). */
export function compareOf(change: CatalogChange, input: LedgerInput, names: Names): { compare?: Compare } {
    const { record, field, category } = change;
    if (category === 'derived' || category === 'missing' || category === 'removed' || category === 'route' || category === 'visibility') return {};
    if (record.kind === 'photo') {
        const was = input.active.photos.find((photo) => photo.id === record.id);
        const now = input.candidate.photos.find((photo) => photo.id === record.id);
        if (category === 'asset') {
            return { compare: { type: 'images', before: pictureOf(was, input.media.live, altText(was)), after: pictureOf(now, input.media.draft, altText(now)) } };
        }
        if (category === 'new') {
            // Its description, labelled, while the description is what the row waits on or was just reviewed; under an Inbox
            // reason it has nothing to do with what the row says.
            const text = altValue((now?.alt ?? null) as Json);
            const open = change.review.fields.filter((entry) => entry.state !== 'reviewed');
            if (text === null || inboxWaiting(change, input) || (open.length > 0 && !isGeneratedAlt(open[0]))) return {};
            const authored = recordIn(input.layer, record);
            const generated = authored?.kind === 'photo' && authored.alt?.kind === 'described' && authored.alt.reviewed === false;
            return { compare: { type: 'description', label: generated ? 'Generated description' : 'Description', text } };
        }
        if (field === 'alt') return { compare: textCompare(altValue(change.before), altValue(change.after)) };
        if (TEXT_FIELDS.has(field)) return { compare: textCompare(asText(change.before), asText(change.after)) };
        return {};
    }
    if (record.kind === 'series') {
        if (category === 'moved' && field.startsWith('photoIds[')) {
            const photoId = field.slice('photoIds['.length, -1);
            const was = input.active.series.find((series) => series.id === record.id)?.photoIds ?? [];
            const now = input.candidate.series.find((series) => series.id === record.id)?.photoIds ?? [];
            return { compare: { type: 'list', before: was.map((id) => names.photo(id)), after: now.map((id) => names.photo(id)), moved: names.photo(photoId), from: was.indexOf(photoId) + 1, to: now.indexOf(photoId) + 1 } };
        }
        if (field === 'cover') {
            const coverOf = (value: Json) => (value && typeof value === 'object' && !Array.isArray(value) ? String((value as Record<string, Json>).photoId ?? '') : '');
            const was = input.active.photos.find((photo) => photo.id === coverOf(change.before));
            const now = input.candidate.photos.find((photo) => photo.id === coverOf(change.after));
            return { compare: { type: 'images', before: pictureOf(was, input.media.live, altText(was)), after: pictureOf(now, input.media.draft, altText(now)) } };
        }
        if (TEXT_FIELDS.has(field)) return { compare: textCompare(asText(change.before), asText(change.after)) };
        // A chapter's new title.
        if (chapterIdOf(field) !== null && category === 'authored') return { compare: textCompare(asText(change.before), asText(change.after)) };
        return {};
    }
    // The site: Home's featured series, or the Work order.
    const was = Array.isArray(change.before) ? change.before.map(String) : [];
    const now = Array.isArray(change.after) ? change.after.map(String) : [];
    // An entry the draft adds is the change, not the ones it pushes down.
    const added = now.find((id) => !was.includes(id));
    if (added !== undefined) {
        return { compare: { type: 'list', before: was.map((id) => names.series(id)), after: now.map((id) => names.series(id)), moved: names.series(added), from: 0, to: now.indexOf(added) + 1 } };
    }
    const moved = now.find((id, index) => was.indexOf(id) !== index && was.includes(id)) ?? now[0];
    if (moved === undefined) return {};
    return { compare: { type: 'list', before: was.map((id) => names.series(id)), after: now.map((id) => names.series(id)), moved: names.series(moved), from: was.indexOf(moved) + 1, to: now.indexOf(moved) + 1 } };
}

/** What a review reason means, in the owner's words. */
function reasonDetail(entry: FieldReviewState, activations: readonly Activation[], active: number | null, baseOf: (entry: FieldReviewState) => string | null, waitsFor: string | null): string {
    switch (entry.reason) {
        case 'generated':
            return isGeneratedAlt(entry) ? 'Required description is still a generated draft.' : 'Suggested by the Inbox, not reviewed.';
        case 'active-moved': {
            const base = revisionNumberOf(activations, baseOf(entry));
            return base === null ? `Reviewed against an earlier revision. Revision ${active ?? ''} published it differently.` : `Reviewed against revision ${base}. Revision ${active ?? ''} published it differently.`;
        }
        case 'base-unreadable':
            return "Reviewed against a revision that can't be read now, so check it against what is live.";
        case 'asset-replaced':
            return 'Reviewed with the earlier image. The photograph has new bytes.';
        case 'cover-replaced':
            return 'The cover photograph has new bytes.';
        case 'edited':
            return 'Changed outside the tools, so nothing reviewed it.';
        // A hand edit, or a value a restore put back, on this screen included.
        case 'no-stamp':
            return 'Nothing on record says it was reviewed.';
        case 'item-reopened':
        case 'newer-item':
        case 'item-unreadable':
            return waitsFor === null ? 'Its Inbox item needs a decision again.' : `Waits for ${waitsFor}, whose Inbox item needs a decision again.`;
        default:
            return HINT_ONLY[entry.reason ?? 'no-record'] ?? 'Review the change, then check it again.';
    }
}

/**
 * The open review entry whose inbox item needs a decision, even where a
 * stale base or a suggestion reads first, so the row offers Decide it in the
 * Inbox from the start, not a fix the action would refuse (high review N1).
 */
function inboxWaiting(change: CatalogChange, input: LedgerInput): FieldReviewState | null {
    const env = { layer: input.layer, active: null, review: input.review };
    for (const entry of change.review.fields) {
        if (entry.state === 'reviewed') continue;
        if (entry.reason && INBOX_REASONS.has(entry.reason) && entry.eventId) return entry;
        const hidden = inboxReviewOf(entry, env);
        if (hidden?.eventId) return hidden;
    }
    return null;
}

/**
 * The photograph an Inbox item is about, where the row is about something
 * else. Every photograph added to a series rests on that series' order, whose
 * review names only the last item that changed it, so one reopened item
 * holds the others' rows too, though their own items are settled.
 */
function waitsFor(change: CatalogChange, entry: FieldReviewState, input: LedgerInput, names: Names): string | null {
    const photoId = entry.eventId === undefined ? null : input.review.inbox.get(entry.eventId)?.photoId ?? null;
    const own = photoId === null || (change.record.kind === 'photo' ? change.record.id === photoId : change.field === `photoIds[${photoId}]`);
    return own ? null : names.photo(photoId);
}

const isAlt = (entry: Pick<FieldReviewState, 'record' | 'field'>) => entry.record.kind === 'photo' && entry.field === 'alt';

/** Whether the row adds a photograph, or clears its description, and the draft would publish it with none: what the description.required rule stops on. */
function undescribed(change: CatalogChange, input: Pick<LedgerInput, 'candidate'>): boolean {
    if (change.record.kind !== 'photo' || (change.category !== 'new' && change.field !== 'alt')) return false;
    return input.candidate.photos.some((photo) => photo.id === change.record.id && photo.alt.kind === 'pending');
}

const NO_DESCRIPTION = 'It has no description yet.';

const itemHref = (eventId: string) => `/curation/inbox?item=${eventId}#item`;

/** Where a description is written: the photograph's `new` item, the one kind that holds one. A settled item has to be reopened first, and the detail says so. */
function describeItem(photoId: string, review: ReviewContext): InboxItem | null {
    const id = inboxItemFor(review, photoId);
    const item = id === null ? undefined : review.inbox.get(id);
    return item?.type === 'new' ? item : null;
}

/** Where a series that holds the photograph describes it, a published one first, or null when none does. */
function describePage(photoId: string, { layer }: Pick<LedgerInput, 'layer'>): string | null {
    const holders = layer.series.filter((series) => series.photoIds.includes(photoId) && SERIES_ID_RE.test(series.id));
    const holder = holders.find((series) => series.visibility === 'published') ?? holders[0];
    return holder ? describeHref(holder.id, photoId) : null;
}

function undescribedDetail(change: CatalogChange, input: LedgerInput): string {
    if (describePage(change.record.id, input)) return `${NO_DESCRIPTION} Write one, or mark it decorative.`;
    const item = describeItem(change.record.id, input.review);
    if (!item) return NO_DESCRIPTION;
    return `${NO_DESCRIPTION} ${item.status === 'open' || item.status === 'deferred' ? 'Write one in its Inbox item, or mark it decorative.' : 'Reopen its Inbox item to write one, or to mark it decorative.'}`;
}

function detailOf(change: CatalogChange, input: LedgerInput, names: Names): { detail?: string } {
    if (change.category === 'missing') return { detail: 'Not a change. Visitors keep the published image. Its Inbox item says what to do.' };
    if (change.category === 'derived') return {};
    const waiting = inboxWaiting(change, input);
    if (!waiting && undescribed(change, input)) return { detail: undescribedDetail(change, input) };
    const open = waiting ?? change.review.fields.find((entry) => entry.state !== 'reviewed');
    if (open) return { detail: reasonDetail(open, input.activations, activeNumber(input), (entry) => stampBase(input.layer, entry), waitsFor(change, open, input, names)) };
    const latest = [...change.review.fields].filter((entry) => entry.at !== undefined && entry.at !== '1970-01-01T00:00:00.000Z').sort((a, b) => ((a.at ?? '') < (b.at ?? '') ? 1 : -1))[0];
    if (!latest?.at) return {};
    // No page is named: a review writes the same stamp from the Inbox, a series' page and here, and keeps the Inbox item
    // an earlier one settled. Only the photos command signs itself, and an Inbox item may have been settled with another.
    const by = latest.by === 'curator:web' || latest.by === DELETED_BY || recordStamp(input.layer, latest)?.event ? '' : latest.by === undefined || latest.by === 'cli' ? ' with the photos command' : ` by ${latest.by}`;
    return { detail: `${change.category === 'asset' ? 'Confirmed' : 'Reviewed'}${by} on ${dayToken(latest.at)}.` };
}

function activeNumber(input: Pick<LedgerInput, 'diff' | 'activations'>): number | null {
    return revisionNumberOf(input.activations, input.diff.activeRevisionId);
}

function recordIn(layer: WorkingLayer, record: IssueRecord): AuthoredRecord | null {
    if (record.kind === 'site') return layer.site;
    return (record.kind === 'series' ? layer.series : layer.photos).find((entry) => entry.id === record.id) ?? null;
}

function recordStamp(layer: WorkingLayer, entry: FieldReviewState) {
    return recordIn(layer, entry.record)?.review?.fields[entry.field];
}

function stampBase(layer: WorkingLayer, entry: FieldReviewState): string | null {
    return recordStamp(layer, entry)?.baseRevisionId ?? null;
}

/** The Inbox item a photograph's description fix points at: its newest `new` item, else any item for it. */
function inboxItemFor(review: ReviewContext, photoId: string): string | null {
    const items: InboxItem[] = [...review.inbox.values()].filter((item) => item.photoId === photoId);
    if (items.length === 0) return null;
    const newest = (list: InboxItem[]) => list.sort((a, b) => (a.lastObservedAt < b.lastObservedAt ? 1 : a.lastObservedAt > b.lastObservedAt ? -1 : a.id < b.id ? 1 : -1))[0];
    return newest(items.filter((item) => item.type === 'new'))?.id ?? newest(items).id;
}

/** A blocking row's fix, by the first field it waits on (spec, Fixes on a row). */
function fixOf(change: CatalogChange, input: LedgerInput, names: Names): Fix | undefined {
    const waiting = inboxWaiting(change, input);
    // The link is named for the photograph whose item it opens.
    if (waiting?.eventId) return { type: 'inbox', record: waitsFor(change, waiting, input, names) ?? names.record(change.record), eventId: waiting.eventId };
    if (undescribed(change, input)) {
        const item = describeItem(change.record.id, input.review);
        const href = describePage(change.record.id, input) ?? (item && itemHref(item.id));
        if (href) return { type: 'describe', record: names.record(change.record), href, eventId: item?.id ?? null };
        return { type: 'hint', text: 'Describe it, or mark it decorative, with photos edit.', command: `photos edit ${change.record.id}` };
    }
    const open = change.review.fields.filter((entry) => entry.state !== 'reviewed');
    const first = open[0];
    if (!first) return undefined;
    if (isGeneratedAlt(first)) {
        const record = recordIn(input.layer, first.record);
        const alt = record?.kind === 'photo' ? record.alt : null;
        if (record?.kind !== 'photo' || alt?.kind !== 'described') return { type: 'hint', text: 'Describe it, or mark it decorative, with photos edit.' };
        const now = input.candidate.photos.find((photo) => photo.id === record.id);
        return {
            type: 'description',
            record: names.photo(record.id),
            photoId: record.id,
            inboxItem: inboxItemFor(input.review, record.id),
            picture: pictureOf(now, input.media.draft, 'Image, no description yet'),
            text: alt.text,
            suggested: first.at && first.at !== '1970-01-01T00:00:00.000Z' ? `Suggested by the Inbox on ${dayToken(first.at)}. Nobody has reviewed it.` : 'Suggested by the Inbox. Nobody has reviewed it.',
            version: record.version,
            valueHash: hashValue(alt),
        };
    }
    if (first.reason && INBOX_REASONS.has(first.reason) && first.eventId) return { type: 'inbox', record: names.record(change.record), eventId: first.eventId };
    const label = restampReason(first) ? RESTAMP[first.reason as RestampReason] : undefined;
    if (label) {
        const record = recordIn(input.layer, first.record);
        if (!record) return { type: 'hint', text: HINT_ONLY['no-record'] as string };
        // Every field this row waits on in the same record, that a review here may clear.
        const fields = open.filter((entry) => keyOf(entry.record, '') === keyOf(first.record, '') && restampReason(entry)).map((entry) => entry.field);
        const target: ReviewTarget = {
            kind: first.record.kind,
            id: first.record.id,
            version: record.version,
            hashes: Object.fromEntries(fields.map((field) => [field, hashValue(valueOf(record, field))])),
        };
        return { type: 'restamp', record: actionName(change, first, names, input), label, target, field: fieldName(first) };
    }
    return { type: 'hint', text: HINT_ONLY[first.reason ?? 'no-record'] ?? 'Review the change with the photos command, then check it again.' };
}

/** The fields #13's rebase left in conflict, by record (the `working.conflicts` rule's input). */
function conflictFields(layer: WorkingLayer): { kind: IssueRecord['kind']; id: string; field: string }[] {
    const of = (kind: IssueRecord['kind'], id: string, conflicts: { field: string }[] | undefined) => (conflicts ?? []).map((conflict) => ({ kind, id, field: conflict.field }));
    return [
        ...(layer.site ? of('site', 'site', layer.site.conflicts) : []),
        ...layer.series.flatMap((series) => of('series', series.id, series.conflicts)),
        ...layer.photos.flatMap((photo) => of('photo', photo.id, photo.conflicts)),
    ];
}

/** A conflict's fix: the edit that settles the field, with the record's full ID. Marking it reviewed would leave the conflicts entry. */
function conflictFix(change: CatalogChange): Fix {
    return { type: 'hint', text: 'Keep one value with photos edit, which clears the conflict, then check it again.', command: `photos edit ${change.record.kind === 'site' ? 'site' : change.record.id}` };
}

/** The owner's name for a field: "order" for a series' photoIds, "description" for a photo's alt. */
export function fieldName(entry: Pick<FieldReviewState, 'record' | 'field'>): string {
    const map = entry.record.kind === 'photo' ? PHOTO_FIELD : entry.record.kind === 'series' ? SERIES_FIELD : { featuredSeriesIds: 'featured series', seriesOrder: 'Work order' } as Record<string, string>;
    return map[entry.field] ?? (entry.field || 'record');
}

/** What a stamp action's accessible name adds: "Pier lamps position in Salt Roads", or "the short statement of Low Tide Hours". */
function actionName(change: CatalogChange, entry: FieldReviewState, names: Names, input: Pick<LedgerInput, 'active' | 'candidate'>): string {
    if (change.record.kind === 'series' && change.field.startsWith('photoIds[')) return `${names.photo(change.field.slice('photoIds['.length, -1))} position in ${names.series(change.record.id)}`;
    // A9 review: rows that rest on one field, as a series' chapter rows do, each name their own part, so no two controls share a name.
    const part = rowPart(change, input, names);
    return `the ${fieldName(entry)} of ${names.record(entry.record)}${part ? `, ${part}` : ''}`;
}

/** "Pier lamps'", "chapter Dawn's". */
const possessive = (name: string) => (name.endsWith('s') ? `${name}'` : `${name}'s`);

/** What one row of a field with several says on its own: "Pier lamps' move", "chapter Dawn's new title". Null for a row about the whole field. */
function rowPart(change: CatalogChange, input: Pick<LedgerInput, 'active' | 'candidate'>, names: Names): string | null {
    if (change.record.kind !== 'series') return null;
    if (change.field.startsWith('photoIds[')) return `${possessive(names.photo(change.field.slice('photoIds['.length, -1)))} move`;
    const chapterId = chapterIdOf(change.field);
    if (chapterId === null) return null;
    const chapterIn = (content: LedgerInput['active'] | LedgerInput['candidate']) => content.series.find((series) => series.id === change.record.id)?.chapters.find((chapter) => chapter.id === chapterId);
    const title = chapterIn(input.candidate)?.title ?? chapterIn(input.active)?.title ?? chapterId;
    switch (change.category) {
        case 'new':
            return `new chapter ${title}`;
        case 'removed':
            return `removed chapter ${title}`;
        case 'moved':
            return `${possessive(`chapter ${title}`)} new start`;
        default:
            return `${possessive(`chapter ${title}`)} new title`;
    }
}

/** The blocker list's link for a row's fix. */
function linkOf(fix: Fix | undefined, record: string): BlockerLink {
    if (!fix || fix.type === 'hint') return { type: 'row', record };
    if (fix.type === 'description') return { type: 'description', name: fix.record };
    if (fix.type === 'inbox') return { type: fix.type, record: fix.record, eventId: fix.eventId };
    if (fix.type === 'describe') return { type: fix.type, record: fix.record, href: fix.href };
    return { type: 'restamp', name: fix.record };
}

/** The field a blocker names after its row's record: "Salt Roads · order (Pier lamps)", "Breakwater, first light · place in Low Tide Hours". */
function blockerField(change: CatalogChange, entry: Pick<FieldReviewState, 'record' | 'field'>, names: Names): string {
    if (change.record.kind === 'series' && change.field.startsWith('photoIds[')) return `order (${names.photo(change.field.slice('photoIds['.length, -1))})`;
    // A field of another record the change relies on: a new photograph's place in its series, say.
    if (entry.record.kind !== change.record.kind || entry.record.id !== change.record.id) {
        return entry.record.kind === 'series' && entry.field === 'photoIds' ? `place in ${names.series(entry.record.id)}` : `${fieldName(entry)} of ${names.record(entry.record)}`;
    }
    return fieldName(entry);
}

/** Why a row waits on a review, in the owner's words where the reason is known. */
function reviewMessage(change: CatalogChange, entry: FieldReviewState, input: LedgerInput, names: Names): string {
    const detail = reasonDetail(entry, input.activations, activeNumber(input), (e) => stampBase(input.layer, e), waitsFor(change, entry, input, names));
    const lead = entry.state === 'stale' ? 'Stale review' : isGeneratedAlt(entry) ? null : 'Not reviewed';
    return lead ? `${lead}: ${detail.charAt(0).toLowerCase()}${detail.slice(1)}` : detail;
}

/** The errors a row's own review entries or conflict already word. */
const REVIEW_CODES: ReadonlySet<string> = new Set(['review.authored-change', 'working.conflicts']);

const list = (parts: readonly string[]) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);

const NEEDS_RE = /^A published series needs (a .+)\.$/;

/** A rule's words with each record's own name in place of its ID. */
const named = (text: string, names: Names) => text.replace(/\b(ser|ph)_[A-Za-z0-9][A-Za-z0-9_-]*/g, (id, kind) => (kind === 'ser' ? names.series(id) : names.photo(id)));

/** The photograph a rule says a file in doubt could be, or null for any other error. */
const inDoubt = (issue: Issue) => (issue.code === 'order.unpublishable-member' ? /^(ph_\S+) is ambiguous/.exec(issue.message)?.[1] ?? null : null);

/** The Inbox item asking which photograph a file is, for one it could be: one that still asks first, then the newest. */
function doubtItem(photoId: string, review: ReviewContext) {
    const asks = (item: { status: string }) => Number(item.status === 'open' || item.status === 'deferred' || item.status === 'failed');
    return [...review.inbox.values()].filter((item) => item.type === 'ambiguous' && item.candidates?.includes(photoId)).sort((a, b) => asks(b) - asks(a) || (a.lastObservedAt < b.lastObservedAt ? 1 : -1))[0];
}

/** Files in doubt, each once, with the photographs it could be: only its Inbox item settles it, and the rule names neither (gc-4). */
function doubtTexts(issues: readonly Issue[], input: LedgerInput, names: Names): string[] {
    const files = new Map<string | null, string[]>();
    for (const issue of issues) {
        const photoId = inDoubt(issue);
        if (photoId === null) continue;
        const key = doubtItem(photoId, input.review)?.id ?? null;
        files.set(key, [...new Set([...(files.get(key) ?? []), names.photo(photoId)])]);
    }
    return [...files].flatMap(([id, photos]) => {
        if (id === null) return photos.map((name) => `The library holds a file that may or may not be ${name}, and the Inbox has no item for it yet.`);
        const could = photos.length === 1 ? `may or may not be ${photos[0]}` : `could be ${photos.slice(0, -1).join(', ')} or ${photos[photos.length - 1]}`;
        return [`The Inbox holds a file that ${could}. Say which photograph it is there.`];
    });
}

/** Several errors in one message: each in its rule's words, with what a series still needs in one sentence. */
function issueText(issues: readonly Issue[], input: LedgerInput, names: Names): string {
    const needs = issues.flatMap((issue) => NEEDS_RE.exec(issue.message)?.[1] ?? []);
    const texts = issues.map((issue) => {
        const need = NEEDS_RE.exec(issue.message)?.[1];
        if (inDoubt(issue) !== null) return '';
        if (need) return need === needs[0] ? `A published series needs ${list(needs)}.` : '';
        // The rule's own words are for whoever edits the file: "Add it to seriesOrder."
        const offWork = orderedSeries(issue);
        if (offWork) return `${names.series(offWork)} is set to Published but isn't on Work. Put it on Work, or make it a draft.`;
        return named(`${issue.message}${issue.hint ? ` ${issue.hint}` : ''}`, names);
    });
    return [...new Set([...texts, ...doubtTexts(issues, input, names)])].filter(Boolean).join(' ');
}

/** "alt.text" is the description and "photoIds[3]" the order, as the ledger names them. */
const baseField = (field: string) => field.split(/[.[]/)[0];

/** The series a Work order error is about. The rule's record is the site for them all, so only its message names it. */
function orderedSeries(issue: Issue): string | null {
    return issue.code === 'refs.series-order' ? /^The published series (\S+) has no place/.exec(issue.message)?.[1] ?? null : null;
}

const SERIES_SCREEN = '/curation/series';
/** Where on a series' own page each field a rule stops on is set. */
const SERIES_PLACE: Record<string, [label: string, hash: string]> = {
    title: ['Write it', ''],
    statement: ['Write it', '#series-statement'],
    shortStatement: ['Write it', '#series-short-statement'],
    cover: ['Choose its cover', '#cover-heading'],
    openingPhotoId: ['Choose its opening photograph', '#cover-heading'],
    chapters: ['Set its chapters', '#chapters-heading'],
    photoIds: ['Choose its photographs', '#sequence-heading'],
};

/**
 * Where to fix what these errors stop on: one link for each thing to do, to the control that does it. Nothing for a rule
 * no screen can settle, such as an address, which `photos edit` changes; nor for a series with no record to open.
 */
function waysOf(errors: readonly Issue[], input: LedgerInput, names: Names): Way[] {
    const ways: Way[] = [];
    const add = (way: Way) => {
        if (!ways.some((entry) => entry.label === way.label && entry.name === way.name)) ways.push(way);
    };
    const toSeries = (id: string, label: string, hash = '') => {
        if (SERIES_ID_RE.test(id) && input.layer.series.some((series) => series.id === id) && !names.deleted(id)) add({ label, name: names.series(id), href: `${SERIES_SCREEN}/${encodeURIComponent(id)}${hash}` });
    };
    for (const issue of errors) {
        const { code, record } = issue;
        const field = baseField(issue.field);
        const offWork = orderedSeries(issue);
        const doubt = inDoubt(issue);
        const item = doubt === null ? undefined : doubtItem(doubt, input.review);
        if (item) add({ label: 'Say which photograph it is', name: item.sourcePath?.split('/').pop() ?? names.photo(doubt!), href: `/curation/inbox?item=${item.id}#item` });
        else if (offWork) add({ label: 'Put it on Work', name: names.series(offWork), href: `${SERIES_SCREEN}#put-on-work-heading` });
        else if (record.kind === 'site' && field === 'seriesOrder') add({ label: 'Open the Work order', href: `${SERIES_SCREEN}#work-order-heading` });
        else if (record.kind === 'site' && field === 'featuredSeriesIds') add({ label: 'Choose what Home features', href: `${SERIES_SCREEN}#featured-heading` });
        else if (code === 'refs.membership') for (const [id] of issue.message.matchAll(/\bser_[a-z0-9_-]+/g)) toSeries(id, 'Open the series');
        else if (record.kind === 'series' && /^(?:order|description)\./.test(code)) toSeries(record.id, ...(SERIES_PLACE[field] ?? ['Open the series', '']));
        else if (record.kind === 'photo' && code.startsWith('description.')) {
            const item = describeItem(record.id, input.review);
            const href = describePage(record.id, input) ?? (item && itemHref(item.id));
            if (href) add({ label: 'Describe it', name: names.photo(record.id), href });
        }
    }
    return ways;
}

/**
 * The row an error marks: the first that rests on its field, else the one that
 * adds or takes away its whole record, as a new series without a statement
 * has. A Work order error marks its own series' row, never another's.
 */
function rowOf(issue: Issue, built: Built): string | null {
    const changes = [...built.change];
    const seriesId = orderedSeries(issue);
    if (seriesId !== null) return changes.find(([, change]) => change.record.kind === 'series' && change.record.id === seriesId && change.review.fields.some((entry) => entry.record.kind === 'site' && entry.field === 'seriesOrder'))?.[0] ?? null;
    const on = (field: string) => {
        const key = keyOf(issue.record, field);
        return changes.find(([, change]) => keyOf(change.record, change.field) === key || change.review.fields.some((entry) => keyOf(entry.record, entry.field) === key));
    };
    return (on(issue.field) ?? on(baseField(issue.field)) ?? on(''))?.[0] ?? null;
}

/**
 * What a warning names and where it takes the curator. A series by its title and slug, so two of one title read
 * apart, linked to its page only from an ID a series could have. A photograph by its title: its description review
 * only from a row that shows one, marked with that fix, since the review panel renders for nothing else; else its
 * Inbox item, which opens from anywhere; else nothing.
 */
function warningTarget(record: IssueRecord, input: LedgerInput, names: Names, built: Built): Pick<PublishWarning, 'record' | 'link'> {
    if (record.kind === 'series') {
        const slug = [...input.candidate.series, ...input.active.series].find((series) => series.id === record.id)?.slug ?? (input.layer.series.find((series) => series.id === record.id) as { slug?: string } | undefined)?.slug;
        const name = slug ? `${names.series(record.id)} (${slug})` : names.series(record.id);
        return { record: name, link: SERIES_ID_RE.test(record.id) ? { type: 'series', href: `/curation/series/${encodeURIComponent(record.id)}`, name } : null };
    }
    const name = names.record(record);
    if (record.kind !== 'photo') return { record: name, link: null };
    let inbox: PublishWarning['link'] = null;
    for (const [rowId, change] of built.change) {
        if (change.record.kind !== 'photo' || change.record.id !== record.id) continue;
        const shown = built.rows.get(rowId)?.fix;
        if (shown?.type === 'description') return { record: name, link: { type: 'description', rowId, name: shown.record } };
        const fix = shown ?? fixOf(change, input, names);
        if ((fix?.type === 'inbox' || fix?.type === 'describe') && fix.eventId) inbox ??= { type: 'inbox', eventId: fix.eventId, name: fix.record };
        else if (fix?.type === 'description' && fix.inboxItem) inbox ??= { type: 'inbox', eventId: fix.inboxItem, name: fix.record };
    }
    return { record: name, link: inbox };
}

/**
 * A missing file's warning, about its photograph. The rule reads the series'
 * order, so its record is the series, whose page can't settle it: the
 * photograph's Inbox item does, once the watcher has opened one.
 */
function missingFile(issue: Issue, input: LedgerInput, names: Names): PublishWarning | null {
    const photoId = issue.code === 'order.source-missing' ? /\bph_[0-9a-f-]{36}\b/.exec(issue.message)?.[0] : undefined;
    if (photoId === undefined) return null;
    const name = names.photo(photoId);
    const item = [...input.review.inbox.values()].filter((entry) => entry.photoId === photoId && entry.type === 'missing').sort((a, b) => (a.lastObservedAt < b.lastObservedAt ? 1 : -1))[0];
    return {
        key: `${issue.code} ${photoId}`,
        record: name,
        field: 'source file',
        message: "The source file is missing from the library. Its web copies still show on the site, but they can't be made again without it.",
        hint: null,
        link: item ? { type: 'inbox', eventId: item.id, name } : null,
    };
}

/** The most pictures a set shows of its series. */
const STRIP_MOST = 24;

/**
 * The series as it will be, in small pictures. A long one shows the places around what changes, so a move near its
 * end is seen; a new one starts at the start.
 */
function stripOf(photoIds: readonly string[], changed: ReadonlyMap<string, { was?: number }> | null, input: LedgerInput): Pick<SeriesSet, 'strip' | 'after'> {
    const whole = changed === null || photoIds.length <= STRIP_MOST;
    const near = (index: number) => whole || photoIds.slice(Math.max(0, index - 1), index + 2).some((id) => changed.has(id));
    const strip = photoIds.flatMap((id, index): StripEntry[] => {
        if (!near(index)) return [];
        const change = changed?.get(id);
        return [{ at: index + 1, src: pictureOf(input.candidate.photos.find((photo) => photo.id === id), input.media.draft, '')?.src ?? null, ...(change ? { changed: true as const, ...change } : {}) }];
    }).slice(0, STRIP_MOST);
    return { strip, after: photoIds.length - (strip.at(-1)?.at ?? 0) };
}

/**
 * What each series' photographs do, told once per series: a new series and all it brings, or two or more photographs
 * that join or move in one. A single one keeps its own row and says it better.
 */
function setsOf(authored: readonly LedgerRow[], built: Built, input: LedgerInput, names: Names): SeriesSet[] {
    type Found = { kind: SeriesSet['kind']; seriesId: string; rows: string[]; described: string[]; changed: Map<string, { was?: number }> };
    const found = new Map<string, Found>();
    const heads = new Map<string, string>();
    const add = (kind: SeriesSet['kind'], seriesId: string, rowId: string, photoId: string, change: { was?: number }) => {
        const key = `${kind} ${seriesId}`;
        const set: Found = found.get(key) ?? { kind, seriesId, rows: [], described: [], changed: new Map() };
        set.rows.push(rowId);
        if (kind !== 'moved' && input.candidate.photos.find((photo) => photo.id === photoId)?.alt?.kind === 'described') set.described.push(rowId);
        set.changed.set(photoId, change);
        found.set(key, set);
    };
    for (const { id } of authored) {
        const { record, field, category } = built.change.get(id)!;
        if (record.kind === 'series' && category === 'new' && field === '') heads.set(record.id, id);
    }
    for (const { id } of authored) {
        const { record, field, category, before } = built.change.get(id)!;
        if (record.kind === 'series' && category === 'moved' && field.startsWith('photoIds[')) {
            const was = (before as Record<string, Json> | null)?.position;
            add('moved', record.id, id, field.slice('photoIds['.length, -1), typeof was === 'number' ? { was } : {});
        }
        if (record.kind === 'photo' && category === 'new') {
            const at = placementOf(input.candidate, record.id);
            if (at) add(heads.has(at.seriesId) ? 'new' : 'added', at.seriesId, id, record.id, {});
        }
    }
    return [...found.values()].filter(({ rows }) => rows.length > 1).map(({ kind, seriesId, rows, described, changed }): SeriesSet => {
        const series = names.series(seriesId);
        const photoIds = input.candidate.series.find((entry) => entry.id === seriesId)?.photoIds ?? [];
        return {
            id: `set-${rows[0]}`,
            kind,
            series,
            head: heads.get(seriesId) ?? null,
            summary: kind === 'moved' ? `${series}: ${rows.length} photographs move` : `Add ${rows.length} photographs to ${series}`,
            rows,
            ...(described.length > 0 ? { described } : {}),
            // In a new series everything is new, so nothing is marked.
            ...stripOf(photoIds, kind === 'new' ? null : changed, input),
        };
    });
}

/** The rows with each set's together, where its first one is. */
function inSets(rows: readonly LedgerRow[], sets: readonly SeriesSet[]): LedgerRow[] {
    const byId = new Map(rows.map((row) => [row.id, row]));
    const setOf = new Map(sets.flatMap((set) => [...(set.head ? [set.head] : []), ...set.rows].map((id) => [id, set] as const)));
    const placed = new Set<string>();
    return rows.flatMap((row) => {
        const set = setOf.get(row.id);
        const ids = (set ? [...(set.head ? [set.head] : []), ...set.rows] : [row.id]).filter((id) => !placed.has(id));
        for (const id of ids) placed.add(id);
        return ids.map((id) => byId.get(id)!);
    });
}

/**
 * The join: the ledger's rows and the blocker list, from the diff, the review
 * context and the answer's diagnostics (or, on a page load, what the review
 * state predicts the gate refuses and the load's own check finds). Every blocker that names a changed
 * record and field marks exactly that row, with its label, the badge and its
 * fix; a diagnostic with no row is listed on its own. Each error links to the
 * control that settles it, where a screen has one. A warning never blocks: it is listed apart, in its rule's own words.
 */
export function buildLedger(input: LedgerInput): { ledger: Ledger; blockers: Blocker[]; warnings: PublishWarning[] } {
    const names = new Names(input);
    const built = rowsOf(input, names);
    // The warnings, named and linked once every row is marked, since a link to a row's review needs its mark.
    const warned: Issue[] = [];
    const warn = (issue: Issue) => warned.push(issue);
    const blockers: Blocker[] = [];
    // One blocker per row, however many errors it has, so the count is of changes.
    const marked = new Map<string, { detail: string | undefined; errors: Issue[]; blocker: Blocker }>();
    const rowless = new Map<string, { errors: Issue[]; blocker: Blocker }>();
    const conflicts = conflictFields(input.layer);
    const conflictOf = (change: CatalogChange) => conflicts.some((key) => key.kind === change.record.kind && key.id === change.record.id && (change.field === key.field || change.field.startsWith(`${key.field}[`)));

    const mark = (rowId: string, issue: Issue | null) => {
        const row = built.rows.get(rowId);
        const change = built.change.get(rowId);
        if (!row || !change) return;
        const conflict = conflictOf(change);
        let seen = marked.get(rowId);
        if (!seen) {
            const fix = conflict ? conflictFix(change) : fixOf(change, input, names);
            row.blocks = true;
            if (fix) row.fix = fix;
            if (conflict) {
                // 15-4: a field a restore's rebase left in conflict. Its own label, not "Stale review", and the edit that settles it.
                const live = activeNumber(input);
                row.review = 'conflict';
                row.detail = `Your draft and revision ${live ?? 'live now'} both changed it.`;
            }
            // Every blocker names its row's record, so the list and the row say the same thing.
            const record = names.record(change.record);
            seen = { detail: row.detail, errors: [], blocker: { key: rowId, rowId, record, field: '', message: '', link: linkOf(fix, record) } };
            marked.set(rowId, seen);
            blockers.push(seen.blocker);
        }
        // What the row waits on: a conflict, or each review that waits for its own reason, the fix's first.
        const lacks = !conflict && undescribed(change, input);
        const waits = conflict ? [] : change.review.fields.filter((entry) => entry.state !== 'reviewed' && !(lacks && isAlt(entry))).map((entry) => ({ entry, text: reviewMessage(change, entry, input, names) }));
        const reasons = waits.filter(({ text }, index) => waits.findIndex((other) => other.text === text) === index);
        if (issue && !REVIEW_CODES.has(issue.code) && !(issue.code === 'description.required' && (lacks || waits.some(({ entry }) => isGeneratedAlt(entry))))) seen.errors.push(issue);
        const own = { record: change.record, field: change.field };
        const fields = conflict || (reasons.length === 0 && seen.errors.length === 0 && !lacks) ? [blockerField(change, own, names)] : reasons.map(({ entry }) => blockerField(change, entry, names));
        seen.blocker.field = list([...new Set([...(lacks ? [PHOTO_FIELD.alt] : []), ...fields, ...seen.errors.map((error) => fieldName({ record: error.record, field: baseField(error.field) }))])]);
        seen.blocker.message = [conflict ? 'This field changed both here and in the live revision, in different ways.' : '', lacks ? NO_DESCRIPTION : '', ...reasons.map(({ text }) => text), issueText(seen.errors, input, names)].filter(Boolean).join(' ') || 'Review the change, then check it again.';
        // The way to each error's fix. A fix already on the row is where its description is settled.
        const ways = waysOf(seen.errors, input, names).filter((way) => row.fix?.type !== 'description' || way.label !== 'Describe it');
        if (ways.length > 0) {
            seen.blocker.ways = ways;
            row.ways = [...ways, ...(row.ways ?? []).filter((way) => !ways.some((one) => one.href === way.href))];
            // The row itself has nothing more to press than these.
            if (!row.fix) seen.blocker.link = { type: 'none' };
        }
        // The row says it too: before Validate it's the only place that does.
        if (seen.errors.length > 0) row.detail = [issueText(seen.errors, input, names), seen.detail].filter(Boolean).join(' ');
    };

    const block = (issue: Issue) => {
        const rowId = rowOf(issue, built);
        if (rowId !== null) {
            mark(rowId, issue);
            return;
        }
        // One entry per record here too: a series no change adds, say, with everything it lacks.
        const seriesId = orderedSeries(issue);
        const record: IssueRecord = seriesId ? { kind: 'series', id: seriesId } : issue.record;
        const key = record.kind === 'site' ? `issue:${issue.code}:${issue.field}:${issue.message}` : `issue:${keyOf(record, '')}`;
        const errors = [...(rowless.get(key)?.errors ?? []), issue];
        const ways = waysOf(errors, input, names);
        const blocker: Blocker = { key, rowId: null, record: names.record(record), field: list([...new Set(errors.map((error) => (error.field ? fieldName({ record: error.record, field: baseField(error.field) }) : error.code)))]), message: issueText(errors, input, names), link: { type: 'none' }, ...(ways.length > 0 ? { ways } : {}) };
        const seen = rowless.get(key);
        if (seen) Object.assign(seen.blocker, blocker);
        else blockers.push(blocker);
        rowless.set(key, { errors, blocker: seen?.blocker ?? blocker });
    };

    if (input.issues === null) {
        // A page load: every visible change waiting on a review blocks, as review.authored-change and description.required would.
        for (const [rowId, change] of built.change) {
            if (!change.visible) continue;
            // A rebase conflict blocks too (working.conflicts), and the load predicts it from the layer, not the rules.
            if (change.review.fields.some((field) => field.state !== 'reviewed') || conflictOf(change)) mark(rowId, null);
        }
    }
    // What Validate said, or this load's own check: an error it would stop on shows before anyone presses it.
    for (const issue of input.issues ?? input.diagnostics ?? []) {
        // A warning is listed on its own and never marks a row.
        if (issue.severity === 'error') block(issue);
        else warn(issue);
    }

    const ledger: Ledger = { authored: [], derived: [], health: [] };
    for (const [rowId, row] of built.rows) ledger[built.group.get(rowId) ?? 'authored'].push(row);
    const sets = setsOf(ledger.authored, built, input, names);
    if (sets.length > 0) {
        ledger.authored = inSets(ledger.authored, sets);
        ledger.sets = sets;
    }
    // The list follows the ledger's order, so Tab meets the blockers in the order of the rows they name; a rule with no row comes last.
    const order = [...ledger.authored, ...ledger.derived, ...ledger.health].map((row) => row.id);
    const rank = (blocker: Blocker) => (blocker.rowId === null ? order.length : order.indexOf(blocker.rowId));
    blockers.sort((a, b) => rank(a) - rank(b));
    const warnings = warned.map((issue): PublishWarning => {
        const missing = missingFile(issue, input, names);
        const photoId = missing ? missing.key.split(' ')[1] : issue.record.kind === 'photo' ? issue.record.id : null;
        const about = photoId === null ? [] : [...built.change].filter(([, { record, field }]) => (record.kind === 'photo' && record.id === photoId) || (record.kind === 'series' && field === `photoIds[${photoId}]`)).map(([rowId]) => rowId);
        const aboutRows = about.length > 0 ? { rows: about } : {};
        if (missing) return { ...missing, ...aboutRows };
        const field = fieldName({ record: issue.record, field: baseField(issue.field) });
        const { record, link } = warningTarget(issue.record, input, names, built);
        return { key: `${issue.code} ${issue.record.kind} ${issue.record.id} ${issue.field}`, record, field, message: named(issue.message, names), hint: issue.hint ? named(issue.hint, names) : null, link, ...aboutRows };
    });
    return { ledger, blockers, warnings };
}

/** The series the panel opens: the one with the most authored rows, and its first changed photograph in series order. */
export function panelTarget(diff: CatalogDiff, candidate: CandidateContent, active: RevisionContent): { seriesId: string | null; photoId: string | null } {
    const authoredRows = new Map<string, number>();
    const changedPhotos = new Set<string>();
    const seriesOfPhoto = (photoId: string) => candidate.series.find((series) => series.photoIds.includes(photoId))?.id ?? null;
    for (const change of diff.changes) {
        if (!change.visible) continue;
        let seriesId: string | null = null;
        if (change.record.kind === 'series') seriesId = change.record.id;
        if (change.record.kind === 'photo') {
            seriesId = seriesOfPhoto(change.record.id);
            if (change.category !== 'derived' && change.category !== 'removed') changedPhotos.add(change.record.id);
        }
        if (seriesId === null || !candidate.series.some((series) => series.id === seriesId)) continue;
        if (change.provenance !== 'derived') authoredRows.set(seriesId, (authoredRows.get(seriesId) ?? 0) + 1);
    }
    let best: string | null = null;
    for (const series of candidate.series) {
        const count = authoredRows.get(series.id) ?? 0;
        if (count > 0 && (best === null || count > (authoredRows.get(best) ?? 0))) best = series.id;
    }
    if (best === null) return { seriesId: null, photoId: null };
    const series = candidate.series.find((entry) => entry.id === best);
    const photoId = series?.photoIds.find((id) => changedPhotos.has(id)) ?? null;
    void active;
    return { seriesId: best, photoId };
}

/** The panel's lines: the series and its counts, and what changes in its copy, or nothing. */
export function panelLines(diff: CatalogDiff, candidate: CandidateContent, active: RevisionContent, seriesId: string | null, names: Names): { count: string; copyLine: string } {
    // With no series left to open, the panel shows the draft's Work, which a series that leaves has changed.
    const gone = active.series.filter((was) => !candidate.series.some((series) => series.id === was.id));
    if (seriesId === null && gone.length > 0) return { count: `Work, without ${gone.length === 1 ? names.series(gone[0].id) : `${gone.length} series that leave`}.`, copyLine: 'No other series changes its photographs or copy.' };
    if (seriesId === null) return { count: 'Work: what visitors see now.', copyLine: 'No series changes its photographs or copy.' };
    const now = candidate.series.find((series) => series.id === seriesId);
    const was = active.series.find((series) => series.id === seriesId);
    const name = names.series(seriesId);
    const nowCount = now?.derived.photoCount ?? 0;
    const count = was && was.derived.photoCount !== nowCount ? `${name}: ${nowCount} ${nowCount === 1 ? 'photograph' : 'photographs'}, was ${was.derived.photoCount}` : `${name}: ${nowCount} ${nowCount === 1 ? 'photograph' : 'photographs'}`;
    // A series the live revision lacks has published nothing to keep.
    if (now && !was) return { count, copyLine: /\S/.test(now.statement) ? 'New series.' : 'New series. It has no statement yet.' };
    const touched = (field: string) => diff.changes.some((change) => change.visible && change.record.kind === 'series' && change.record.id === seriesId && change.field === field);
    return { count, copyLine: [touched('statement') ? 'The statement changes.' : '', touched('shortStatement') ? 'The short statement changes.' : ''].filter(Boolean).join(' ') };
}
