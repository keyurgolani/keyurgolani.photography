/**
 * #150's 2a: what the curator's Series screen and a series' page show, and
 * the answers their forms get back, in the page's words. Client-safe: the
 * screens import it, and lib/curation/series-form.ts reads the working layer
 * into it and runs the forms.
 */

export type SeriesVisibility = 'published' | 'draft' | 'hidden';

/** The order the page offers them in: what the series is for, then the two ways of keeping it back. */
export const VISIBILITIES: readonly SeriesVisibility[] = ['published', 'draft', 'hidden'];

export const VISIBILITY_LABEL: Record<SeriesVisibility, string> = { published: 'Published', draft: 'Draft', hidden: 'Hidden' };

/** What each visibility does at the next publish, beside its choice. */
export const VISIBILITY_HINT: Record<SeriesVisibility, string> = {
    published: 'On the site from the next publish, once it has all it needs.',
    draft: 'Not on the site yet. Use it while the series is being written.',
    hidden: 'Kept off the site, and off Work, at the next publish.',
};

/** One row of the Series screen. */
export interface SeriesRow {
    id: string;
    title: string;
    slug: string;
    visibility: SeriesVisibility;
    photoCount: number;
    /** `photos carry-over` made it at the launch, and its marker still stands. */
    carriedOver: boolean;
    /** The site record's Work order lists it. */
    inWorkOrder: boolean;
    /** Its cover's w400 WebP from the curator-only route, or null with no cover, or no ready set. */
    coverUrl: string | null;
    href: string;
}

/** What a series' page shows and its form edits, with the version the form carries. */
export interface SeriesDetail {
    id: string;
    version: number;
    title: string;
    slug: string;
    statement: string;
    shortStatement: string;
    visibility: SeriesVisibility;
    photoCount: number;
    carriedOver: boolean;
    inWorkOrder: boolean;
    /** One of its own photographs is its cover. */
    hasCover: boolean;
    /** With no photographs, so it can be deleted: what that takes with it besides its words. Absent while it has any. */
    goes?: { live: boolean; /** Whether any revision ever had it, so History can bring it back. */ wasPublic: boolean; onHome: boolean; onlyOnHome: boolean };
    /** Its photographs with no description, which a publish stops on, in its order. Absent with none. */
    undescribed?: string[];
    /** Its photographs that another published series holds too, by that series, and the first of them. Absent with none. */
    shared?: { title: string; count: number; first: string }[];
}

/** The id of a photograph's row on its series' page. */
export const rowId = (photoId: string) => `row-${photoId}`;

/** Where a series' photographs are described one after another, starting on `photoId`, or on the first with no description. */
export const describeHref = (seriesId: string, photoId?: string) => `/curation/series/${encodeURIComponent(seriesId)}?describe=${photoId ?? 1}`;
/** The button that opens it. */
export const describeLabel = (count: number) => (count === 1 ? 'Describe the one without a description' : `Describe the ${count} without a description`);
/** A thumbnail's photograph at the size an Inbox item shows it, from the same set. */
export const shownUrl = (thumbnailUrl: string) => thumbnailUrl.replace(/w400\.webp$/, 'w800.webp');

/**
 * What a published series still lacks, each with where it's given: what a publish would refuse it for
 * (description.series-copy, order.empty-series, order.cover, description.required, refs.membership and refs.series-order in lib/catalog). Gallery, carried over
 * at the launch, goes without both statements until one is written.
 */
export function publishNeeds(series: Pick<SeriesDetail, 'id' | 'title' | 'statement' | 'shortStatement' | 'photoCount' | 'hasCover' | 'inWorkOrder' | 'carriedOver' | 'undescribed' | 'shared'>): { label: string; href: string }[] {
    const blank = (text: string) => text.trim() === '';
    const wordless = series.carriedOver && blank(series.statement) && blank(series.shortStatement);
    return [
        ...(blank(series.title) ? [{ label: 'A title', href: '#series-title' }] : []),
        ...(blank(series.statement) && !wordless ? [{ label: 'A statement', href: '#series-statement' }] : []),
        ...(blank(series.shortStatement) && !wordless ? [{ label: 'A short statement', href: '#series-short-statement' }] : []),
        ...(series.photoCount === 0 ? [{ label: 'Photographs', href: '#sequence-heading' }] : []),
        ...(series.undescribed ? [{ label: `A description for ${series.undescribed.length} ${series.undescribed.length === 1 ? 'photograph' : 'photographs'}`, href: describeHref(series.id) }] : []),
        ...(series.shared ?? []).map(({ title, count, first }) => ({ label: `${count} ${count === 1 ? 'photograph' : 'photographs'} taken out of here or ${title}, since both hold ${count === 1 ? 'it' : 'them'}`, href: `#${rowId(first)}` })),
        ...(series.hasCover ? [] : [{ label: 'A cover', href: '#cover-heading' }]),
        ...(series.inWorkOrder ? [] : [{ label: 'A place on Work', href: '/curation/series#put-on-work-heading' }]),
    ];
}

export type SeriesActionKind = 'create' | 'edit' | 'delete' | 'undelete';

/** The fields an answer can be about, as the forms name them. */
export type SeriesField = 'title' | 'slug' | 'statement' | 'shortStatement' | 'visibility';

export type SeriesActionState =
    | { status: 'idle' }
    | {
          /** `unchanged`: what was sent is what's stored already. `stale`: the series moved since the page loaded, and nothing was written. `busy`: another write held the authored lock. */
          status: 'done' | 'unchanged' | 'stale' | 'busy' | 'refused' | 'invalid' | 'failed';
          action: SeriesActionKind;
          /** The series the answer is about: the one made, for a New series that went through. */
          seriesId: string | null;
          message: string;
          /** The form field the answer is about, when it's about one, so the page shows it there. */
          field?: SeriesField;
          /** New series: where the series it made opens, and its title, for the link to it. */
          href?: string;
          title?: string;
          /** Counts up, so the page can tell one answer from the next. */
          serial: number;
      };

export const IDLE_SERIES: SeriesActionState = { status: 'idle' };

/** How the page names a field in an answer. */
export const FIELD_LABEL: Record<'title' | 'statement' | 'shortStatement', string> = { title: 'The title', statement: 'The statement', shortStatement: 'The short statement' };

/** A series by its title, or as one with none yet. Never by its ID. */
export const seriesName = (title: string) => title.trim() || 'Untitled series';

export function photoCountLabel(count: number): string {
    if (count === 0) return 'No photographs';
    return count === 1 ? '1 photograph' : `${count} photographs`;
}

/** Every answer's last words: nothing on the site changes until a publish. */
export const NOTHING_PUBLIC = 'Nothing is public until you publish.';

/** Where a series put back after its delete is now. `newAddress`: another series took its own meanwhile. */
export function backAnswer({ title, slug, onWork, onHome, newAddress }: { title: string; slug: string; onWork: boolean; onHome: boolean; newAddress: boolean }): string {
    const places = [onWork ? 'on Work' : '', onHome ? 'featured on Home' : ''].filter(Boolean);
    return `${seriesName(title)} is back in the draft${places.length > 0 ? `, ${places.join(' and ')}` : ", and isn't on Work or Home"}.${newAddress ? ` Its web address is /work/${slug} now, since another series has its old one.` : ''}`;
}

/** The address a delete gives a series that was never public, so its own is free for another (series-form.ts). */
export const MADE_BY_DELETE_RE = /-deleted(?:-\d+)?$/;

export const DONE_ANSWER = {
    create: ({ title, slug }: { title: string; slug: string }, /** Another series of the same title, if there is one. */ twin: { title: string; slug: string } | null, /** A deleted series that keeps the address this one's title makes. */ keeps: { title: string } | null = null) =>
        twin
            ? `Made ${seriesName(title)}, a draft at /work/${slug}. There was already a series called ${seriesName(twin.title)}, at /work/${twin.slug}. ${NOTHING_PUBLIC}`
            : `Made ${seriesName(title)}, a draft.${keeps ? ` Its web address is /work/${slug}, since the ${seriesName(keeps.title)} you deleted keeps the old one.` : ''} ${NOTHING_PUBLIC}`,
    /** The press before this one made it, and its answer was lost. */
    repeat: (title: string) => `${seriesName(title)} was already made by your earlier press, so no second one was made.`,
    edit: `Saved to the draft. ${NOTHING_PUBLIC}`,
    delete: (title: string) => `Deleted ${seriesName(title)} from the draft. ${NOTHING_PUBLIC}`,
} as const;

export const STALE_ANSWER = 'This series changed since the page loaded, so nothing was written. Refresh to see what it holds now, and edit it again.';

export const BUSY_ANSWER = 'Another change is being written right now, so nothing was written. Try again in a moment.';

/** The web address field's hint, which New series' field is described by. */
export const SLUG_HINT = 'The series’ address on the site, after /work/: lowercase letters and digits in words joined by hyphens. Leave it empty to make one from the title.';

/**
 * #150's 2b: one photograph a series' page shows, in its sequence or offered to it. Named by its title, or its file's
 * name, never by its ID; the ID is only what the page's forms send back.
 */
export interface SequencePhoto {
    id: string;
    name: string;
    /** The curator-only route's w400 WebP of the set it pins, or null when no set is ready. */
    thumbnailUrl: string | null;
    /** One of the series' own: the words its photo record holds, or null with no record to read. */
    words?: PhotoWords | null;
}

/** A placed photograph's words, as the row's form opens on them, with the photo record's version that it carries. */
export interface PhotoWords {
    version: number;
    title: string;
    /** Empty with none yet, or for a decorative one. */
    description: string;
    decorative: boolean;
    /** A suggested description nobody has marked ready yet. */
    suggested: boolean;
    caption: string;
    /** The place name the site shows, only ever the owner's own words. */
    location: string;
}

/** A photograph the page offers to add: the draft holds its photo record and its source is in the library. */
export interface AddablePhoto extends SequencePhoto {
    /** The title of a series that already holds it, or null when none does. */
    heldBy: string | null;
}

export interface SequenceChapter {
    id: string;
    title: string;
    startPhotoId: string;
}

/** A series' order, as its page shows it and its ordering forms change it, with the version they carry. */
export interface SeriesOrderView {
    version: number;
    published: boolean;
    photos: SequencePhoto[];
    /** A focal point from 0 to 1 across and down, as the record holds it. */
    cover: { photoId: string; focalPoint: { x: number; y: number } | null; wide: boolean } | null;
    openingPhotoId: string | null;
    /** In the order they start. */
    chapters: SequenceChapter[];
    addable: AddablePhoto[];
}

/** One series in the Work order editor, by its title. */
export interface WorkSeries {
    id: string;
    title: string;
    visibility: SeriesVisibility;
}

/** The site record's Work order and featured series, as the Series screen changes them, with the version they carry. */
export interface WorkOrderView {
    /** 0 while there's no site record yet. */
    version: number;
    /** Every series the Work order lists that the screen can show, in its order. */
    order: WorkSeries[];
    /** Series the Work order doesn't list, by title. */
    offWork: WorkSeries[];
    /** Every series the screen can show, in Work order and then by title, for the featured choice. */
    all: WorkSeries[];
    /** The featured series' IDs, in the order Home plays them, from whichever it starts on. */
    featured: string[];
}

export type SeriesOrderKind = 'insert' | 'move' | 'remove' | 'cover' | 'opening' | 'chapter-add' | 'chapter-move' | 'chapter-remove';
export type WorkOrderKind = 'work-order' | 'featured';
export type OrderActionKind = SeriesOrderKind | WorkOrderKind;

/** The ordering forms' fields an answer can be about. */
export type OrderField = 'addPhoto' | 'position' | 'cover' | 'focal' | 'chapterTitle' | 'chapterStart';

export type OrderActionState =
    | { status: 'idle' }
    | {
          /** As SeriesActionState's: `stale` and `busy` wrote nothing, and the page refreshes or tries again. */
          status: 'done' | 'unchanged' | 'stale' | 'busy' | 'refused' | 'invalid' | 'failed';
          action: OrderActionKind;
          message: string;
          field?: OrderField;
          serial: number;
      };

/** A photograph's words from its row on the series' page: saved, or put back as they were before the save. */
export type WordsActionKind = 'save' | 'back';
export type WordsField = 'title' | 'description' | 'caption' | 'location';

export type WordsActionState =
    | { status: 'idle' }
    | {
          /** As SeriesActionState's, of the photograph. */
          status: 'done' | 'unchanged' | 'stale' | 'busy' | 'refused' | 'invalid' | 'failed';
          action: WordsActionKind;
          photoId: string | null;
          message: string;
          field?: WordsField;
          serial: number;
      };

export const IDLE_WORDS: WordsActionState = { status: 'idle' };

export const IDLE_ORDER: OrderActionState = { status: 'idle' };

/** A photograph's place, as the page numbers it: from 1. */
export const placeLabel = (index: number, name: string) => `${index + 1}. ${name}`;
