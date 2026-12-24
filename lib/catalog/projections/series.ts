// A client bundle that reaches this fails the build. Client code takes only types from it (#3, #5).
import 'server-only';
import type { VariantFormat, VariantWidth } from '../../identity/variants';
import { decodeSeriesCursor, encodeSeriesCursor } from '../cursor';
import type { CatalogContent, CatalogReader, RouteBuilder } from '../reader';
import { photoParamOf } from '../routes';
import { SERIES_PAGE_SIZE, sequenceSections, type SequenceSection } from '../series-sections';
import type { Crop, FocalPoint, SeriesRecord } from '../types';
import { imageOf, type Ladder } from './ladder';
import { CENTER, focal, openableSeries, routeSlug, seriesParams, text, type ScreenCatalog } from './shared';

export { seriesParams } from './shared';

/**
 * #5's series page read model: one series on `/work/<slug>`, from one
 * compiled revision or candidate. Pure: no I/O and no Next. The content
 * already holds only published series and the photos they hold, so a draft,
 * hidden, or removed series and its former slugs are absent and resolve like
 * an unknown slug: one not-found, so the route can't tell a visitor which one
 * it was. Only the fields the page shows leave here: no `accent` (Chromatic
 * Chapters stays in the Viewer), `openingPhotoId`, `slugAliases`, credit,
 * capture date per photo, camera facts, profile, or source path.
 * Every prop the page hands a client component ships to visitors, so this
 * allowlist bounds those props too.
 *
 * The sequence comes in pages of SERIES_PAGE_SIZE (#6): the page model
 * holds one, the first, or with `?photo=` the one that holds that
 * photograph (B5), and seriesContinuationOf() each one before or after it,
 * for `/api/catalog/series/<slug>/pages/<cursor>`. Both build entries the
 * same way, so a continued entry is the entry the page model would have
 * shown.
 */

type Photo = CatalogContent['photos'][number];

export { SERIES_PAGE_SIZE } from '../series-sections';

/** Where the catalog endpoints start on the public site. */
const API_CATALOG = '/api/catalog/';

/** The continuation endpoint's path for one page. Server-made only: a client follows it and never builds one. */
export function seriesPagesPath(slug: string, cursor: string): string {
    return `${API_CATALOG}series/${encodeURIComponent(slug)}/pages/${cursor}`;
}

/** One photograph's #10 derivative set, as ResponsivePhoto takes it. */
export interface SeriesImage {
    /** Oriented. */
    width: number;
    height: number;
    variants: Ladder;
    /** Only on the cover, the one image the page paints first. */
    lqip?: string;
}

/** One photograph in the authored sequence. */
export interface SeriesEntry {
    photoId: string;
    /** 1-based, in the series' published order. Numbering runs across chapters. */
    position: number;
    /** Authored, or null. */
    title: string | null;
    /** The described text, or null for a decorative photo or one whose description is pending (a draft only). */
    description: string | null;
    /** The owner's own note, or null. The page shows it in the description's place, as the Viewer's reading area does. */
    caption: string | null;
    /** #7's canonical Viewer link, from the route builder: `/work/<slug>/photo/<photoId>`. */
    href: string;
    /**
     * Null when the set can't be shown (a hand-built revision or a partial
     * set). The entry keeps its position, text, and Viewer link, and the page
     * shows its missing-image state, never another file. An image that fails
     * to load at runtime gets the same state on the page.
     */
    image: SeriesImage | null;
}

/** The series' authored cover, the page's one decisive photograph. */
export interface SeriesCover {
    photoId: string;
    /** The cover's place in the sequence, 1-based. */
    position: number;
    /** The photograph's authored title, or null, as its entry carries it, so the cover's name leads with it too. */
    title: string | null;
    /** The cover's Viewer link. */
    href: string;
    image: SeriesImage;
    /** The series cover's focal point, else the photo's, else the center. 0 to 1. */
    focalPoint: FocalPoint;
    /** The photo's authored crop, `cover` by default. */
    crop: Crop;
    /** The cover's described text, as its entry carries it, so the alt holds when the entry isn't on the first page. */
    description: string | null;
}

/** The next series, as the end of this one shows it: its title, its link, and the cover its own page opens with, or null when that can't be shown. */
export interface SeriesNext {
    slug: string;
    title: string;
    href: string;
    cover: Pick<SeriesCover, 'image' | 'focalPoint' | 'crop'> | null;
}

/** An authored chapter label over the one sequence. It starts at `startPosition` and runs to the next chapter or the end. */
export interface SeriesChapter {
    id: string;
    title: string;
    /** 1-based, the position of the chapter's first photograph. */
    startPosition: number;
}

/** Where a derived fact came from, so the page labels it apart from authored copy. */
export type SeriesFactSource = 'published-sequence' | 'capture-dates' | 'photograph-records';

/**
 * Facts derived from the published photographs, never authored. Each names
 * its source. A fact with nothing behind it is null, never filled in.
 */
export interface SeriesFacts {
    /** Published photographs, from compile's `derived.photoCount`, the number Work shows. */
    photoCount: { value: number; source: 'published-sequence' };
    /**
     * The capture year range, from compile's `derived` (members' `capturedAt`:
     * EXIF `DateTimeOriginal` or an authored date, never a file time), with how
     * many entries carry a date. Years only: the Viewer withholds per-photo
     * dates, and a one-photo series would otherwise ship its exact day. Null
     * when none is dated.
     */
    captured: { fromYear: number; toYear: number; datedCount: number; source: 'capture-dates' } | null;
    /** Distinct authored `location` values in sequence order, and how many entries carry one. Null when no member has one. Never from GPS. */
    locations: { values: string[]; placedCount: number; source: 'photograph-records' } | null;
}

/** What `generateMetadata` needs, with paths only: the page makes them absolute on the site origin, or leaves them out. */
export interface SeriesMetadataInputs {
    /** The canonical series path, from the route builder. */
    canonicalPath: string;
    /** The series title. The shell's template adds the site name. */
    title: string;
    /** The authored short statement, or null when blank. */
    description: string | null;
    /** The cover's 1200 px WebP, or null when there's no usable cover. */
    shareImage: { path: string; width: number; height: number; alt: string } | null;
}

/** The approved data contract's published series, for one page. */
export interface PublishedSeriesPage {
    /** The revision (or candidate) every field below came from. */
    catalogRevision: string;
    /** The immutable series ID. */
    id: string;
    /** The current canonical slug. */
    slug: string;
    /** The stable series link, from the route builder. */
    href: string;
    /** The All work link at the end of the sequence. */
    workHref: string;
    /** The series after this one in Work's order, for the link at the end, or null after the last: nothing wraps. */
    next: SeriesNext | null;
    /** Authored copy, plain text only. */
    authored: {
        title: string;
        /** The statement split on blank lines, each paragraph trimmed. Empty when blank. Plain text: never HTML or Markdown. */
        statement: string[];
    };
    /** Derived from the published photographs, apart from the authored copy. */
    facts: SeriesFacts;
    /** Null when the cover can't be shown, so the page opens text-led. */
    cover: SeriesCover | null;
    /**
     * One page: up to SERIES_PAGE_SIZE of the members that resolve, in the
     * series' `photoIds` order. The first, from position 1, or the page that
     * holds `focusPhotoId`. Never empty.
     */
    entries: SeriesEntry[];
    /** How many members resolve: the whole sequence, the count #7's Viewer gives as "of N". */
    total: number;
    /** The page before this one's continuation path (Show earlier, B5), or null when `entries` starts at position 1. */
    prevHref: string | null;
    /** The next page's continuation path, or null when `entries` runs to the end of the sequence. */
    nextHref: string | null;
    /**
     * The photograph a valid `?photo=` named, when it's one of this series'
     * members in this revision, for the page to focus (B5). Null otherwise,
     * and then the page is the plain one. It comes from the record, never
     * from the request.
     */
    focusPhotoId: string | null;
    /** Authored chapters over the whole sequence, in order, each starting after the last. Never a second order. */
    chapters: SeriesChapter[];
    metadata: SeriesMetadataInputs;
}

/** One continuation page, as the endpoint answers it. */
export interface SeriesContinuation {
    /** The revision the entries came from, the one the cursor named. */
    revisionId: string;
    /** Up to SERIES_PAGE_SIZE entries, built as the first page's are, with their absolute positions. */
    entries: SeriesEntry[];
    /** The page before this one, or null at the start of the sequence (Show earlier, B5). */
    prevHref: string | null;
    /** The page after this one, or null at the end of the sequence. */
    nextHref: string | null;
}

export type SeriesContinuationResult =
    | { kind: 'ok'; page: SeriesContinuation }
    /** A malformed cursor, one for another series, or an offset that isn't a page in range. */
    | { kind: 'bad-request' }
    /** The cursor names another revision than the one being served. Never served from it, never restarted. */
    | { kind: 'revision-changed' }
    /** #5's not-found set, plus a former slug, which an API doesn't redirect. */
    | { kind: 'not-found' };

export type SeriesPageResult =
    | { kind: 'ok'; page: PublishedSeriesPage }
    /**
     * The slug is a former one, or a letter-case variant of the slug or a
     * former one. The route answers 308 to `location`, the canonical series
     * path, with the request's query after it.
     */
    | { kind: 'redirect'; slug: string; location: string }
    /** Malformed, unknown, draft, hidden, removed, or empty. The route renders the one public not-found page. */
    | { kind: 'not-found' };

/** What seriesPageOf() reads. A CatalogReader has all of it. */
export interface SeriesSource {
    revisionId: string;
    listSeries(): readonly SeriesRecord[];
    seriesBySlug(slugOrAlias: string): { series: SeriesRecord; canonical: boolean } | null;
    photosOf(seriesId: string): readonly Photo[];
}

const NOT_FOUND = Object.freeze({ kind: 'not-found' as const });
/** The shape the revision schema's dates take. Checked whole, though only the year leaves here. */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** The share image variant: wide enough for link previews, and a format every current one reads. */
const SHARE_WIDTH: VariantWidth = 'w1200';
const SHARE_FORMAT: VariantFormat = 'webp';

/** The described text, from the alt union alone. Decorative, pending, or blank gives null. */
function descriptionOf(alt: Photo['alt'] | undefined): string | null {
    return alt?.kind === 'described' ? text(alt.text) : null;
}

/** Paragraphs split on blank lines, each trimmed, blanks dropped. */
function paragraphs(value: unknown): string[] {
    if (typeof value !== 'string') return [];
    return value.split(/\r?\n[ \t]*(?:\r?\n[ \t]*)+/).map((paragraph) => paragraph.trim()).filter((paragraph) => paragraph !== '');
}

/**
 * Chapters over the resolved members. A chapter keeps its place only when
 * its start resolves, comes after the chapter above it, and its title and ID
 * hold something, with each ID once. #8's `order.chapter-anchor` and #13's
 * chapter rules block anything else at publish, so the fallback (drop the
 * chapter, its photographs stay under the one above) only meets a draft or
 * a hand-built revision. It never reorders a photograph.
 */
function chaptersOf(series: SeriesRecord, members: readonly Photo[]): SeriesChapter[] {
    const position = new Map(members.map((photo, index) => [photo.id, index + 1] as const));
    const seen = new Set<string>();
    const chapters: SeriesChapter[] = [];
    let previous = 0;
    for (const chapter of Array.isArray(series.chapters) ? series.chapters : []) {
        const id = text(chapter?.id);
        const title = text(chapter?.title);
        const at = typeof chapter?.startPhotoId === 'string' ? position.get(chapter.startPhotoId) : undefined;
        if (id === null || title === null || at === undefined || at <= previous || seen.has(id)) continue;
        seen.add(id);
        previous = at;
        chapters.push({ id, title, startPosition: at });
    }
    return chapters;
}

function factsOf(series: SeriesRecord, members: readonly Photo[], photoCount: number): SeriesFacts {
    const from = series.derived?.capturedFrom;
    const to = series.derived?.capturedTo;
    const datedCount = members.filter((photo) => typeof photo.capturedAt === 'string' && DATE_RE.test(photo.capturedAt)).length;
    const captured = typeof from === 'string' && typeof to === 'string' && DATE_RE.test(from) && DATE_RE.test(to) && from <= to && datedCount > 0
        ? { fromYear: Number(from.slice(0, 4)), toYear: Number(to.slice(0, 4)), datedCount, source: 'capture-dates' as const }
        : null;
    const values: string[] = [];
    let placedCount = 0;
    for (const photo of members) {
        const location = text(photo.location)?.trim();
        if (!location) continue;
        placedCount++;
        if (!values.includes(location)) values.push(location);
    }
    return {
        photoCount: { value: photoCount, source: 'published-sequence' },
        captured,
        locations: values.length ? { values, placedCount, source: 'photograph-records' } : null,
    };
}

type Routes = Pick<RouteBuilder, 'seriesHref' | 'photoHref' | 'workHref' | 'catalogApiHref'>;

/** The series' authored cover among its members, where it sits, and its image. A cover from anywhere else finds nothing (#3's rule). */
function coverPhotoOf(series: SeriesRecord, members: readonly Photo[], lqip: boolean): { index: number; photo: Photo | null; image: SeriesImage | null } {
    const coverId = series.cover?.photoId;
    const index = typeof coverId === 'string' ? members.findIndex((photo) => photo.id === coverId) : -1;
    const photo = index === -1 ? null : members[index];
    return { index, photo, image: photo ? imageOf(photo, lqip) : null };
}

/** How a cover sits in its frame. */
const framingOf = (series: SeriesRecord, photo: Photo): Pick<SeriesCover, 'focalPoint' | 'crop'> => ({
    focalPoint: { ...(focal(series.cover.focalPoint) ?? focal(photo.focalPoint) ?? CENTER) },
    crop: photo.crop === 'contain' ? 'contain' : 'cover',
});

/** The next series Work lists that its own link opens, in Work's order. Null after the last. */
function nextOf(source: SeriesSource, series: SeriesRecord, routes: Routes): PublishedSeriesPage['next'] {
    const all = source.listSeries();
    const next = all.slice(all.indexOf(series) + 1).find((record) => openableSeries(source, record) && seriesParams(record.slug) !== null && source.seriesBySlug(record.slug)?.series === record);
    if (next === undefined) return null;
    const { photo, image } = coverPhotoOf(next, source.photosOf(next.id), false);
    return { slug: next.slug, title: next.title, href: routes.seriesHref(next.slug), cover: photo && image ? { image, ...framingOf(next, photo) } : null };
}

type Resolved =
    | { kind: 'ok'; series: SeriesRecord; canonical: boolean; members: readonly Photo[]; photoCount: number }
    | { kind: 'not-found' };

/**
 * The series `slug` names in one source, for the page and its continuation
 * alike: a malformed slug, an unknown one, and a series openableSeries()
 * refuses (a repeated ID, no positive published count, or no member that
 * resolves) are all not-found. A letter-case variant of a slug or a former
 * one finds its series too, as not canonical, so the page redirects it and
 * the continuation refuses it. Members are the ones that resolve, in
 * `photoIds` order, the list #7's Viewer counts, so positions agree.
 */
function resolveSeries(source: SeriesSource, slug: unknown): Resolved {
    const params = routeSlug(slug);
    if (params === null) return NOT_FOUND;
    const hit = source.seriesBySlug(params.slug);
    if (hit === null) return NOT_FOUND;
    const { series } = hit;
    // Work's rule, so Work never links a page that is not-found and the page never serves a series Work leaves out.
    if (!openableSeries(source, series)) return NOT_FOUND;
    return { kind: 'ok', series, canonical: hit.canonical && params.exact, members: source.photosOf(series.id), photoCount: series.derived.photoCount };
}

/** The entries of one page, from member `offset` on, with their absolute positions. */
function pageOf(series: SeriesRecord, members: readonly Photo[], offset: number, routes: Routes): SeriesEntry[] {
    return members.slice(offset, offset + SERIES_PAGE_SIZE).map((photo, index) => ({
        photoId: photo.id,
        position: offset + index + 1,
        title: text(photo.title),
        description: descriptionOf(photo.alt),
        caption: text(photo.caption),
        href: routes.photoHref(series.slug, photo.id),
        image: imageOf(photo, false),
    }));
}

/** The continuation path of the page starting at member `offset`, or null when nothing is left. */
function nextHrefOf(revisionId: string, series: SeriesRecord, offset: number, total: number, routes: Routes): string | null {
    if (offset >= total) return null;
    return routes.catalogApiHref(seriesPagesPath(series.slug, encodeSeriesCursor({ revisionId, seriesId: series.id, offset })).slice(API_CATALOG.length));
}

/** The continuation path of the page before the one at member `offset`, or null when that one starts the sequence. */
function prevHrefOf(revisionId: string, series: SeriesRecord, offset: number, total: number, routes: Routes): string | null {
    return offset <= 0 ? null : nextHrefOf(revisionId, series, offset - SERIES_PAGE_SIZE, total, routes);
}

/**
 * The member `?photo=` names and the offset of the page that holds it, or
 * the first page and no photograph. The value has to be one photo ID as it
 * stands (photoParamOf()), and one of these members, which come from the
 * revision being served, so an unknown ID, another series' photograph, or a
 * photograph that has left the series gets the plain page. Nothing from the
 * request reaches the page but a member's own ID.
 */
function deepEntryOf(members: readonly Photo[], photoId: unknown): { offset: number; focusPhotoId: string | null } {
    const wanted = photoParamOf(photoId);
    const index = wanted === null ? -1 : members.findIndex((photo) => photo.id === wanted);
    if (index === -1) return { offset: 0, focusPhotoId: null };
    return { offset: index - (index % SERIES_PAGE_SIZE), focusPhotoId: members[index].id };
}

/** What a series page request asks for beyond its slug: `?photo=`'s value, unread until deepEntryOf() checks it. */
export interface SeriesPageQuery {
    photoId?: unknown;
}

/**
 * Resolve `/work/<slug>` in one source: resolveSeries()'s not-found cases,
 * then a former slug whose canonical slug the route would refuse, the series
 * #3's Work leaves out, so Work never links a missing page and the page never
 * serves a series Work hides; a former slug, or a letter-case variant of the
 * slug or a former one, redirects to the canonical slug, which renders, so a
 * redirect never loops; anything else is the
 * projection, with the first page of entries and the path to the next.
 * Hrefs come from `routes`: #13's `publicRoutes` on the site, a preview's own
 * builder in a preview. The continuation path comes from it too: the
 * public endpoint, which serves only the active revision, or a preview's
 * mirror of it.
 */
export function seriesPageOf(source: SeriesSource, slug: unknown, routes: Routes, query: SeriesPageQuery = {}): SeriesPageResult {
    const resolved = resolveSeries(source, slug);
    if (resolved.kind === 'not-found') return NOT_FOUND;
    const { series, members, photoCount } = resolved;
    if (!resolved.canonical) {
        // Only route.slug-format, at render, checks a canonical slug's shape. If the route's own check would refuse it, the
        // 308 would be permanent and point at a page that is always not-found, so a series the route can't serve has no former slugs.
        if (seriesParams(series.slug) === null) return NOT_FOUND;
        // A hand-written revision can give two series one slug, and the later takes it: the 308 would show the other series.
        if (source.seriesBySlug(series.slug)?.series !== series) return NOT_FOUND;
        return { kind: 'redirect', slug: series.slug, location: routes.seriesHref(series.slug) };
    }

    const { offset, focusPhotoId } = deepEntryOf(members, query.photoId);
    const entries = pageOf(series, members, offset, routes);
    const { index: coverIndex, photo: coverPhoto, image: coverImage } = coverPhotoOf(series, members, true);
    const cover: SeriesCover | null = coverPhoto && coverImage
        ? {
            photoId: coverPhoto.id,
            position: coverIndex + 1,
            title: text(coverPhoto.title),
            href: routes.photoHref(series.slug, coverPhoto.id),
            image: coverImage,
            ...framingOf(series, coverPhoto),
            description: descriptionOf(coverPhoto.alt),
        }
        : null;
    // The shipped ladder drops each file's height, so the share image's comes from the record ladderOf() checked.
    const share = cover && coverPhoto ? coverPhoto.variants[SHARE_WIDTH][SHARE_FORMAT] : undefined;
    const href = routes.seriesHref(series.slug);

    return {
        kind: 'ok',
        page: {
            catalogRevision: source.revisionId,
            id: series.id,
            slug: series.slug,
            href,
            workHref: routes.workHref(),
            next: nextOf(source, series, routes),
            authored: { title: series.title, statement: paragraphs(series.statement) },
            facts: factsOf(series, members, photoCount),
            cover,
            entries,
            total: members.length,
            prevHref: prevHrefOf(source.revisionId, series, offset, members.length, routes),
            nextHref: nextHrefOf(source.revisionId, series, offset + SERIES_PAGE_SIZE, members.length, routes),
            focusPhotoId,
            chapters: chaptersOf(series, members),
            metadata: {
                canonicalPath: href,
                title: series.title,
                description: text(series.shortStatement),
                shareImage: cover && share && coverPhoto
                    ? { path: share.url, width: share.width, height: share.height, alt: cover.description ?? `${series.title}, cover photograph` }
                    : null,
            },
        },
    };
}

const BAD_REQUEST: SeriesContinuationResult = Object.freeze({ kind: 'bad-request' });
const REVISION_CHANGED: SeriesContinuationResult = Object.freeze({ kind: 'revision-changed' });

/**
 * One continuation page of `/work/<slug>` in one source, checked in this
 * order: a malformed slug is not-found; a cursor that doesn't decode is a
 * bad request; a cursor from another revision is revision-changed, whatever
 * the slug, so a stale cursor says nothing about which series exist; then
 * resolveSeries()'s not-found cases and a former slug; then a cursor for
 * another series, or an offset that isn't the start of a page in range, is
 * a bad request. A cursor never pins its revision: the page always comes
 * from this source, and only when the source is the revision it named.
 */
export function seriesContinuationOf(source: SeriesSource, slug: unknown, cursor: unknown, routes: Routes): SeriesContinuationResult {
    if (seriesParams(slug) === null) return NOT_FOUND;
    const position = decodeSeriesCursor(cursor);
    if (position === null) return BAD_REQUEST;
    if (position.revisionId !== source.revisionId) return REVISION_CHANGED;
    const resolved = resolveSeries(source, slug);
    if (resolved.kind === 'not-found' || !resolved.canonical) return NOT_FOUND;
    const { series, members } = resolved;
    if (position.seriesId !== series.id) return BAD_REQUEST;
    if (position.offset % SERIES_PAGE_SIZE !== 0 || position.offset >= members.length) return BAD_REQUEST;
    return {
        kind: 'ok',
        page: {
            revisionId: source.revisionId,
            entries: pageOf(series, members, position.offset, routes),
            prevHref: prevHrefOf(source.revisionId, series, position.offset, members.length, routes),
            nextHref: nextHrefOf(source.revisionId, series, position.offset + SERIES_PAGE_SIZE, members.length, routes),
        },
    };
}

/** One run of entries under one heading: the photographs before the first chapter (`chapter: null`), then each chapter's. */
export type SeriesSection = SequenceSection;

/**
 * The sections of the entries a page holds, cut at each chapter's start, so
 * every entry appears once, in order, and numbering runs across chapters.
 * See sequenceSections(), which the client's SeriesSequence runs as pages
 * append.
 */
export function seriesSections(page: Pick<PublishedSeriesPage, 'entries' | 'chapters'>): SeriesSection[] {
    return sequenceSections(page.entries, page.chapters);
}

/** The parts of #13's ActiveCatalog that seriesPageFrom() and seriesContinuationFrom() read. */
export type SeriesActiveCatalog<Reason extends string = string> = ScreenCatalog<Pick<CatalogReader, 'getSeriesPage' | 'getSeriesContinuation'>, Reason>;

/**
 * The series page's answer for the site as it stands, for the route and its
 * `generateMetadata` to call with getActiveCatalog(), which reads one
 * revision per request:
 *
 * | catalog                         | `/work/<slug>`                      |
 * | ------------------------------- | ----------------------------------- |
 * | malformed slug                  | not-found, the catalog unread       |
 * | ok or degraded                  | the page, a 308, or not-found       |
 * | unavailable, not-published too  | unavailable, for a 500, never a 404 |
 *
 * The 308 goes out only while a revision is being served, so nothing
 * permanent is sent from a catalog that can't be read. A degraded catalog
 * serves the last revision it loaded.
 */
export async function seriesPageFrom<Reason extends string>(
    load: () => Promise<SeriesActiveCatalog<Reason>>,
    slug: unknown,
    routes: Routes,
    query: SeriesPageQuery = {},
): Promise<SeriesPageResult | { kind: 'unavailable'; reason: Reason }> {
    // A letter-case variant is in shape once folded, so it reads the catalog, and the projection answers its 308.
    if (routeSlug(slug) === null) return NOT_FOUND;
    const catalog = await load();
    if (catalog.state === 'unavailable') return { kind: 'unavailable', reason: catalog.reason };
    return catalog.reader.getSeriesPage(slug as string, routes, query);
}

/**
 * The continuation endpoint's answer for the site as it stands. A malformed
 * slug or cursor is answered before the catalog is read; an unavailable
 * catalog, one that has published nothing too, is unavailable, for a 503, as
 * the page is; anything else is seriesContinuationOf() on the served revision (a
 * degraded catalog's last loaded one).
 */
export async function seriesContinuationFrom<Reason extends string>(
    load: () => Promise<SeriesActiveCatalog<Reason>>,
    slug: unknown,
    cursor: unknown,
    routes: Routes,
): Promise<SeriesContinuationResult | { kind: 'unavailable'; reason: Reason }> {
    const params = seriesParams(slug);
    if (params === null) return NOT_FOUND;
    if (decodeSeriesCursor(cursor) === null) return BAD_REQUEST;
    const catalog = await load();
    if (catalog.state === 'unavailable') return { kind: 'unavailable', reason: catalog.reason };
    return catalog.reader.getSeriesContinuation(params.slug, cursor as string, routes);
}
