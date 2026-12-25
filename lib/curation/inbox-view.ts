/**
 * What the curator's inbox page shows, as plain data a client component can
 * take: no Node imports, no paths outside the library, and nothing a public
 * route loads. lib/curation/inbox.ts builds it on the server, and the
 * page's forms read the event versions and the active revision from it, so
 * every action is checked against what the curator saw.
 */

import type { CurationEventStatus, CurationEventType, Placement } from './events';
import { describeHref, rowId } from './series-view';

/** The watcher's reasons for making nothing from a file, as lib/curation/events.ts's FAILURE_REASONS names them. */
/** A6 adds `io-error`. */
export type FailureCode = 'unsupported-format' | 'digest-collision' | 'undecodable' | 'io-error';

export const BADGE_LABELS: Record<CurationEventType, string> = {
    new: 'New photograph',
    replacement: 'Replacement',
    missing: 'Missing source',
    reappeared: 'Source reappeared',
    ambiguous: 'Ambiguous match',
    'processing-failure': 'Processing failure',
    'library-unavailable': 'Library unavailable',
};

/** Why a photograph whose file can't be decoded can't be placed. */
export const DAMAGED_FILE = "This file can't be read, so it can't be placed. Put a good copy in its place in the library, and it can be.";

/** The item's title in the list, by type. */
/** #17: a replacement left in draft whose set the writer refused because the source moved on to a newer file. */
export const SUPERSEDED_TITLE = 'Superseded by a newer file';

export function itemTitle(type: CurationEventType, waiting: boolean): string {
    switch (type) {
        case 'new':
            return 'Uncurated photograph';
        case 'replacement':
            return waiting ? 'Replacement building' : 'Replacement ready';
        case 'missing':
            return 'Source file missing';
        case 'reappeared':
            return 'Source file back';
        case 'ambiguous':
            return 'Which photograph is it?';
        case 'processing-failure':
            return 'Processing failed';
        case 'library-unavailable':
            return 'Library unavailable';
    }
}

/** The types whose own title only says their badge again ("Processing failure", "Processing failed"). */
const TITLE_REPEATS: ReadonlySet<CurationEventType> = new Set(['new', 'missing', 'processing-failure', 'library-unavailable']);

/** Whether a row's title says more than its badge: what a replacement waits for, or how an item was settled. */
export function titleAdds(item: Pick<InboxItem, 'type' | 'title'>): boolean {
    return !(TITLE_REPEATS.has(item.type) && item.title === itemTitle(item.type, false));
}

/**
 * #17: a settled missing item's title, so the list's settled group never reads "Source file missing" for a source
 * that's back or a photograph that's archived. Null for every other item, which keeps its type's title.
 */
export function settledMissingTitle(status: CurationEventStatus, cause: ResolvedCause | null): string | null {
    // Only #17's archive approves a missing item, and only a source present again resolves one. The watcher dismisses
    // one when the same bytes come back at its own path, which resolvedCauseOf() reads as `same-file`.
    // An archive whose file is back is `same-file` as well: the photograph isn't archived.
    if (status === 'approved') return cause?.kind === 'same-file' ? 'Source file back' : 'Photograph archived';
    if (status === 'resolved') return cause?.kind === 'bound' ? 'Bound to a new file' : 'Source file back';
    if (status === 'dismissed' && cause?.kind === 'same-file') return 'Source file back';
    return null;
}

/** What the system did with the item, by type. Never a claim about what a visitor sees changing. */
export const SYSTEM_RESPONSE: Record<CurationEventType, string> = {
    new: 'It has a stable ID and waits here as a draft suggestion. Nothing publishes.',
    replacement: 'The file in the library changed. It is still the same photograph.',
    missing: 'Its file is missing from the library.',
    reappeared: 'Its file is back in the library. Nothing a visitor sees changed.',
    ambiguous: 'It matches more than one photograph, so it belongs to none of them until you choose.',
    'processing-failure': "The watcher couldn't process it, so nothing was made from it.",
    'library-unavailable': "The watcher can't see the library, so it changes nothing and marks nothing missing until it can. The site keeps showing what it published.",
};

/**
 * The primary action for each type that has one. The mockup's own names,
 * except a new photograph's, which the owner renamed (2026-10-25), since it
 * commits an approval. A missing source has two ways to settle it in the
 * inbox, Bind and Archive (#118), so neither is its one primary action.
 */
export const PRIMARY_ACTION: Partial<Record<CurationEventType, string>> = {
    new: 'Approve into draft',
    replacement: 'Use the new version',
};

/** The button that defers an item (14-1's `defer`), as the owner named it (2026-10-25). */
export const DEFER_LABEL = 'Decide later';

/**
 * What Decide later says after "Left for later." (or "Left <file> for later.") about the draft, by what it did. Only a
 * replacement (#17) gets the last two: `putBack` when leaveInDraft() put the earlier version back, `keepsNew` when the
 * draft already used the new version and still does.
 */
const DEFER_TAIL = {
    defer: 'Nothing in the draft changed.',
    putBack: 'The draft is back on the earlier version of this photograph, and the next publish uses that one.',
    keepsNew: 'The draft already uses the new version of this photograph, so the next publish uses it too.',
} as const;

/** What an approval, Decide later, and Reopen answer on the item they were taken on. Any later notes from the action follow. */
export const DONE_ANSWER = {
    leaveOut: "Left out on purpose. It's off the list of photographs in no series, and Publish no longer counts it.",
    listAgain: 'Back in Approved, in no series, and Publish counts it again.',
    approve: 'Approved into the draft. Nothing is published until you publish.',
    defer: `Left for later. ${DEFER_TAIL.defer}`,
    putBack: `Left for later. ${DEFER_TAIL.putBack}`,
    keepsNew: `Left for later. ${DEFER_TAIL.keepsNew}`,
    /** Reopen on a confirmed replacement whose Decide later would put the earlier version back. */
    reopenedPutBack: 'Reopened. The draft still uses the new version until you decide.',
    /** #118: a confirm that pointed the photo record at the new bytes. */
    confirm: 'The draft uses the new version now. Its series, position, title, description, and story stay as they were. What visitors see stays the same until you publish.',
    /** #118: a confirm on a photo record that already pinned the new bytes, which writes the item only. */
    confirmedAlready: "The draft already uses the new version, so nothing in it changed. Nothing is published until you publish.",
    /** #118: an archive, which is the next publish's takedown. Any notes about the series it left follow. */
    archive: "Archived. It's out of every series in the draft, and the next publish takes it off the public site. Visitors see it until then. Nothing was deleted.",
    /** The same for a photograph the live site didn't show. */
    archiveUnseen: "Archived. It's out of every series in the draft. Visitors didn't see it, so nothing on the public site changes. Nothing was deleted.",
} as const;

/**
 * #118: what a bind answers. It only records the decision, which the watcher applies on its next pass, so the answer
 * says it waits and never that it's done. `path` is the library path it binds, or null when the event doesn't say.
 * `ownBytes` says whether the file holds the photograph's own bytes (nothing new to confirm) or other ones (a
 * replacement item opens), and is null when the writer didn't say.
 */
export function bindAnswer(path: string | null, ownBytes: boolean | null): string {
    const file = path === null ? 'the file you chose' : `the file at ${path}`;
    const waiting = `Bind recorded, and waiting for the watcher. On its next pass, unless the file is still changing, it gives this photograph ${file}, and this item closes then. Refresh after it runs.`;
    if (ownBytes === null) return waiting;
    return ownBytes
        ? `${waiting} That file is this photograph's own, so there's no new version to choose.`
        : `${waiting} A replacement item then opens for the new version: choose it there once its web copies are made. What visitors see stays the same until you publish.`;
}

/** #118: what Archive says before the reason field, plainly: it's the takedown, at the next publish. */
export const ARCHIVE_TAKEDOWN =
    "Archiving is a takedown. It takes this photograph out of every series in the draft now, and the next publish takes it off the public site. Copies already served can stay in browsers and caches for a while. Nothing is deleted, and reopening the item doesn't undo it.";

/** The same for a photograph the live site doesn't show, which archiving takes down from nowhere. */
export const ARCHIVE_UNSEEN =
    "Archiving takes this photograph out of every series in the draft now. Visitors don't see it, so nothing on the public site changes. Nothing is deleted, and reopening the item doesn't undo it.";

/** #118: Archive's second step, which names the file, so the curator confirms the one they mean. */
export function archiveQuestion(fileName: string, unseen = false): string {
    return `Archive ${fileName}? ${unseen ? 'It leaves every series in the draft.' : 'The next publish takes it off the public site.'}`;
}

/** Whether the live site is known not to show a photograph. When what holds it can't be read, it may, so this is false. */
export function unseenByVisitors(references: readonly HolderRef[] | null | undefined): boolean {
    return references != null && !references.some((ref) => ref.kind === 'revision');
}

/** #118: the hint under Bind's library path field. */
export const LIBRARY_PATH_HINT = "From the library's top folder, such as harbor/landscape.jpg.";

type ArrivalAnswer = 'approve' | keyof typeof DEFER_TAIL;

/** What each answer says on the page it opens, which names the file it decided. The same words as under the button. */
const ARRIVAL_HEAD: Record<ArrivalAnswer, (fileName: string) => string> = {
    approve: (fileName) => `Approved ${fileName} into the draft. Nothing is published until you publish.`,
    defer: (fileName) => `Left ${fileName} for later. ${DEFER_TAIL.defer}`,
    putBack: (fileName) => `Left ${fileName} for later. ${DEFER_TAIL.putBack}`,
    keepsNew: (fileName) => `Left ${fileName} for later. ${DEFER_TAIL.keepsNew}`,
};

/**
 * The answer an approval or Decide later carries to the page it opens. That
 * page shows another item, or none, so the answer names the file it decided
 * (design review, 2026-10-25). `message` is the action's own answer; any
 * notes after its first sentences, such as a missing description, follow.
 * `into` is where the approval put it: a series' title, null for no series,
 * which says what that means, or undefined when it can't be told.
 */
export function arrivalMessage(action: 'approve' | 'defer', fileName: string, message: string, into?: string | null): string {
    const answer: ArrivalAnswer = action === 'approve' ? 'approve' : (['putBack', 'keepsNew'] as const).find((kind) => message.startsWith(DONE_ANSWER[kind])) ?? 'defer';
    const head = answer !== 'approve' || into === undefined ? ARRIVAL_HEAD[answer](fileName)
        : into === null ? `Approved ${fileName} with no series. It's in the draft, but publishing leaves it out until it's in a series.`
        : `Approved ${fileName} into ${into}, in the draft. Nothing is published until you publish.`;
    const notes = message.startsWith(DONE_ANSWER[answer]) ? message.slice(DONE_ANSWER[answer].length).trim() : '';
    return notes ? `${head} ${notes}` : head;
}

export const STATUS_LABELS: Record<CurationEventStatus, string> = {
    open: 'Draft only',
    // A file that produced nothing isn't a draft of anything.
    failed: 'Not processed',
    // What Decide later leaves it as. "Draft" names only where an approval goes.
    deferred: 'Left for later',
    dismissed: 'Dismissed',
    approved: 'Approved',
    // #17's: the watcher, a bind, or an archive closed it, since what it reported is over.
    resolved: 'Resolved',
};

/** The status of a confirmed replacement (#17), which was never a suggestion. */
export const CONFIRMED_LABEL = 'New version chosen';

/** Where an item sits in the list. */
/**
 * Where an item sits in the list, the way `curation list` counts it:
 * `placed` is a new photograph's open or deferred item whose photo a series
 * or the live revision already holds, and `unplaced` an approval whose photo
 * nothing holds now (lib/curation/placement.ts).
 */
export type ItemGroup = 'judgment' | 'unplaced' | 'waiting' | 'deferred' | 'placed' | 'settled';

export interface InboxSuggestion {
    /** Null is "Leave unassigned". */
    value: string | null;
    confidence: 'high' | 'medium' | 'low';
    producedBy: string;
    producedAt: string;
    evidence: string[];
}

export interface InboxPlacementSuggestion extends Omit<InboxSuggestion, 'value'> {
    value: Placement;
}

export interface InboxItem {
    id: string;
    version: number;
    type: CurationEventType;
    status: CurationEventStatus;
    group: ItemGroup;
    title: string;
    photoId: string | null;
    /** The photo ID's head and tail, as the mockup shows it (`ph_7f3a…91c2`). */
    shortId: string;
    /** Library-relative, with anything unprintable escaped. What tells one row from the next. */
    sourcePath: string;
    /** A curator-only URL for the row's thumbnail, the ready set's w400 WebP, or null when no set is ready. */
    thumbnailUrl: string | null;
    /** The picture is still being made, so the row says so and its watch fills it in. Without it, a null URL is one that won't come. */
    making?: boolean;
    waiting: string | null;
    /** What holds its photo, for an item settled by placement, or one whose approval was reopened, or null. */
    placedBy: string | null;
    /** The series its last approval named, for an approval whose photo nothing holds now, or null. */
    unplacedSeries: string | null;
    /** When the watcher first saw what the item reports, for its age label (#14, A8). */
    observedAt: string;
    /** A series is saved on the item (`edits.seriesId`, not null), so Leave unassigned would drop it (A8 review S2). */
    seriesChosen: boolean;
    /**
     * #17: a missing item the open library item holds (heldMissingIds()), since its file went missing while the
     * library couldn't be reached. It counts as held, not as needing judgment, and the Status filter's Held lists it.
     */
    held: boolean;
    /** Approved, and nothing holds its photograph (approvedInNoSeries()), so a publish leaves it out. */
    noSeries?: boolean;
    /** The same, but left out on purpose (left-out.ts), so it isn't listed as one still to place. */
    leftOut?: boolean;
}

/** What names an item's file in the list and its heading. A6's library item has no file: it's the library (#14, A8). */
export function itemName(item: Pick<InboxItem, 'type' | 'sourcePath'>): string {
    return item.type === 'library-unavailable' ? 'The photo library' : fileParts(item.sourcePath).name;
}

/** One thing that holds a photograph: the active revision, or a working-layer series, by ID. */
export interface HolderRef {
    kind: 'revision' | 'series';
    id: string;
}

export interface SeriesOption {
    id: string;
    /** The authored title, or the ID when it has none. */
    label: string;
    visibility: 'draft' | 'published' | 'hidden';
    /** In authored order. */
    members: SeriesMember[];
}

/** A series deleted since: nothing goes in it, but an item's own past can name it. */
export type GoneSeries = Pick<SeriesOption, 'id' | 'label'>;

export interface SeriesMember {
    photoId: string;
    shortId: string;
    /** Its title or its file's name, and its w400 thumbnail or null, both only where the open item offers a position. */
    name?: string;
    thumbnailUrl?: string | null;
}

/** Another photograph an item is about, as the page names one: by title or file, with the series that hold it. */
export interface NamedPhoto {
    name: string;
    series: string[];
}

export interface CopyOf extends NamedPhoto {
    match: 'file' | 'picture' | 'earlier';
    thumbnailUrl: string | null;
}

export interface InboxDetail extends InboxItem {
    assetRevision: string | null;
    lastObservedAt: string;
    /** The capture date the file holds, or null when it holds none or nothing was read. */
    capturedDate: string | null;
    fromPath: string | null;
    identity: string;
    derivatives: string;
    /** A curator-only URL for the candidate's w800 WebP, or null when no set is ready. */
    previewUrl: string | null;
    /** What the file holds, in words. A date carries its `YYYY-MM-DD` as `dateTime`, for the page's `<time>`. */
    facts: { label: string; value: string; dateTime?: string }[];
    /** Why the watcher made nothing from the file, in words, and the reason's code. */
    failure: string | null;
    failureCode: FailureCode | null;
    candidates: string[];
    /** Who still shows it: the active revision, or a working-layer series. Null when it can't be told. */
    references: HolderRef[] | null;
    suggestions: { series: InboxSuggestion | null; placement: InboxPlacementSuggestion | null };
    edits: {
        seriesId?: string | null;
        placement?: Placement;
        description?: { kind: 'described'; text: string } | { kind: 'decorative' } | null;
        /** Null takes the title off. */
        title?: string | null;
        editedAt: string;
        editedBy: string;
    } | null;
    /** Words saved on the item before the photograph's own changed, so `edits` leaves them out: the form offers them beside the newer ones. */
    outdated?: { title?: string | null; description?: { kind: 'described'; text: string } | { kind: 'decorative' } | null } | null;
    /**
     * What the working layer already holds for this photograph, once an
     * approval placed it: its title, its reviewed description or the decorative
     * flag (an unreviewed description shows as none), and the series that hold it.
     * Null before any approval. A reopened form starts from it.
     */
    placed: { alt: { kind: 'described'; text: string } | { kind: 'decorative' } | null; title?: string; seriesIds: string[]; /** A suggested description waits for its review, which Publish asks for. */ suggested?: true } | null;
    /** The series the last approval on this item named, or null when none did or it left the photo unassigned. */
    lastApprovedSeries: string | null;
    decisions: { action: string; at: string; by: string; detail: string }[];
    reviewedAt: string | null;
    reviewedBy: string | null;
    /** What each action would do now, so the page offers only those that can work. */
    can: { approve: boolean; edit: boolean; defer: boolean; dismiss: boolean; retry: boolean; reopen: boolean; confirm: boolean; bind: boolean; archive: boolean };
    /**
     * The hint under the actions while Decide later is offered: for a replacement, what Decide later does with the
     * draft now; for a missing source, what settles it, or why Bind and Archive wait. For a new photograph a pending
     * bind merges, why it can't be approved yet. Null when none applies.
     */
    primaryUnavailable: string | null;
    /** #118: why an open replacement's Confirm is unavailable now (CONFIRM_UNAVAILABLE), or null when it's offered or settled. */
    confirmUnavailable: string | null;
    /**
     * #118: for an open missing source, the new files #10 found at its last path, which Bind offers: each one's item
     * ID, which the form sends, and its library path, escaped for the page. Empty for every other item.
     */
    linkedFiles: { id: string; path: string }[];
    /**
     * #17: for an open missing source, the new files the watcher suggests, as `curation show` lists them
     * (bindSuggestions()): each one's item ID, its library path escaped for the page (`path`), the path itself as
     * `curation bind --path` takes it (`libraryPath`), which the form sends, and why it's suggested. Never chosen
     * for the curator. Empty for every other item.
     */
    suggestedFiles: { id: string; path: string; libraryPath: string; by: 'basename' | 'capture-time' }[];
    /**
     * For an open missing source, the library paths of the other new files nothing has placed yet, which Library path
     * offers as it's typed in. The paths themselves, as the form sends them. Empty for every other item.
     */
    arrivalPaths: string[];
    /**
     * #17: for a new photograph whose bytes are an archived photograph's, which an approval restores (approveEvent()),
     * that photograph's file name. The page offers Restore in Approve's place then, with no series, position or
     * description. Null for every other item.
     */
    restores: { name: string } | null;
    /** The archived photograph a pressed Restore brings back once the watcher applies it, by file name, or null when none waits. */
    restoreWaiting?: { name: string } | null;
    /** An archived missing item whose photograph's file is in the library again, so it isn't archived, whatever was asked. */
    fileBack?: boolean;
    /** When Retry processing was last pressed, while the watcher hasn't taken that try yet, or null. */
    retryWaiting?: string | null;
    /** When it was last pressed, once the watcher has made that try and it failed again, or null. */
    retried?: string | null;
    /**
     * For a failure whose file has been replaced since: the item that's about the file as it is now, or a null ID when
     * none is. Trying the old one again would make nothing. Null while the file is still the one that failed.
     */
    newer?: { itemId: string | null } | null;
    /** The photograph a match turned out to be, once the watcher settled it: `own` when it became a photograph of its own. */
    identified?: (NamedPhoto & { own: boolean }) | null;
    /**
     * For an undecided new photograph, the one the library already holds it as, unless Restore is what it's offered: the
     * very same file, the same picture in another file, or an earlier version of it (`match`).
     */
    copyOf?: CopyOf | null;
    /** For a replacement whose photograph visitors see from other bytes: that picture and the new file's, each null while it has no web copies. */
    versions?: { live: string | null; next: string | null } | null;
    /** #17: a held missing item that `curation confirm-missing` would take, so the page offers Release. */
    release: boolean;
    /** For a replacement of a known photo and revision, what its draft holds and what Decide later does with it. Null otherwise. */
    replacement: ReplacementDraft | null;
    /**
     * #17: what closed a resolved item, or a missing item the watcher dismissed because the same bytes came back at
     * its path (`same-file`). Null for any other status, or when the page can't tell.
     */
    resolvedBy: ResolvedCause | null;
    /** #17: a bind decision waiting for the watcher's next pass that involves this item's photograph, or null. */
    bindWaiting: BindWaiting | null;
    /** For an open ambiguous match, the photographs its file may be, and whether it can be answered now. Null for every other item. */
    match?: MatchQuestion | null;
}

/** m-257: a photograph an ambiguous match's file may be. */
export interface MatchCandidate {
    photoId: string;
    /** Its title, or its file's name. */
    name: string;
    /** The library path the watcher last saw it at, escaped for the page. */
    path: string;
    /** The titles of the series that hold it. */
    series: string[];
    thumbnailUrl: string | null;
    /** Why the file can't be this one, in words, or null when it can be chosen. */
    unavailable: string | null;
}

export interface MatchQuestion {
    candidates: MatchCandidate[];
    /** Whether an answer can be given now. */
    open: boolean;
    /** What the page says first: the answer already waiting, the watcher's refusal of the last one, or why none can be given. */
    note: string | null;
}

/** m-257: what an answer to an ambiguous match says, and what the item says until the watcher applies it. `name` is null for a new photograph. */
export function matchAnswer(name: string | null): string {
    const next = name === null ? 'its next pass makes it a photograph of its own, with an item here to place it' : `its next pass gives ${name} this file`;
    return `Recorded: it’s ${name ?? 'a new photograph'}. Unless the file is still changing, the watcher takes it from here: ${next}, and this item closes. Nothing is published.`;
}

export const MATCH_NOTE = {
    refused: 'The watcher refused the last answer, as when the file moves first, so nothing changed and it still needs one.',
    ended: 'The watcher isn’t in doubt about this file any more. It closes this item on its next pass.',
    unknown: 'The watcher’s records can’t be read, so this can’t be answered now. The server log names the problem.',
} as const;

/**
 * #17: what the watcher's close on a resolved item says happened. `same-file` and `other-bytes` are a missing
 * source back, `bound` one back through a bind, `merged` a new photograph a bind gave to another, whose file is
 * `into` (library-relative, or null when the registry can't say), `archived` an archived photograph, and `built`,
 * `gone` and `moved` a failed build that built, whose photograph the registry dropped, or whose file moved on.
 * `identified` and `unheld` are an ambiguous item #10 no longer holds in doubt (#14), because a photograph has its
 * bytes or because the file changed or left, and `superseded` a replacement whose source changed again first.
 * A5's: `reverted` a replacement whose source went back to earlier bytes, `withdrawn` a missing photograph nothing
 * lists, `split` a replacement whose file became its own photograph, and `restored` a new photograph whose bytes
 * brought an archived one back.
 */
export type ResolvedCause =
    | { kind: 'same-file' | 'other-bytes' | 'bound' | 'archived' | 'built' | 'gone' | 'moved' | 'identified' | 'unheld' | 'superseded' | 'reverted' | 'withdrawn' | 'split' | 'restored' | 'available' | 'readable' }
    | { kind: 'merged'; into: string | null };

/** #17: what a restored item's system response says, once the watcher has applied the restore. */
export const RESTORED_TEXT = 'This file brought the archived photograph back under its old ID, so its own item places it.';

/**
 * #17: what Restore answers. It only records the restore, which the watcher applies on its next pass, so it says it
 * waits, as Bind's answer does (bindAnswer()). `name` is the archived photograph's file name.
 */
export function restoreAnswer(name: string): string {
    return `Restore recorded, and waiting for the watcher. On its next pass, ${name} comes back with its original details, outside any series.`;
}

/** #17: the hint beside Restore, which takes Approve's place on a new photograph whose bytes are an archived one's. */
export function restoreHint(name: string): string {
    return `This file matches ${name}, an archived photograph. Restore brings it back with its original details, outside any series. Add it to a series from the Series screen afterwards.`;
}

/** #17: a file the watcher suggests in Bind's choices, by its path and why: its file name, or its capture time. */
export function suggestedFileLabel(path: string, by: 'basename' | 'capture-time'): string {
    return by === 'capture-time' ? `${path}: taken at the same moment, but not identical` : `${path}: same file name, but not identical`;
}

/** #17: the hint beside Release, on a missing item the library item holds. */
export const RELEASE_HINT = "This item is on hold because the library can't be reached. Release it only if its file is really gone: it then counts as missing, and Bind or Archive settles it.";

/** #17: what Release answers once confirm-missing went through. */
export const RELEASED_ANSWER = 'Released.';

/** The same with the reason left empty, which it may be: it says so, and what settles the item now. */
export const RELEASED_NO_REASON = 'Released, with no reason given. It counts as missing now, and Bind or Archive settles it.';

/**
 * #17: a pending bind for the item's photograph. `merge`: it makes this new photograph's file the new version of the
 * photograph at `into` (library-relative, or null when the registry can't say). `bind`: it gives this missing
 * photograph the file at `path`.
 */
export type BindWaiting = { kind: 'merge'; into: string | null } | { kind: 'bind'; path: string };

/** The last sentence of every word on a pending merge, the hint and approve's refusal alike. */
export const BIND_WAITING_NEXT = "Refresh after the watcher runs: this item closes if the bind went through, and you can approve it if it didn't.";

/**
 * #17: the photograph a bind merges this file into, by the path it was at. A file replaced in place shares its path
 * with that photograph, so the sentence then says "this path" rather than naming the item's own file as the other one.
 */
function mergedIntoText(into: string | null, ownPath: string | null): string {
    if (into === null) return 'another photograph';
    return into === ownPath ? 'the photograph that was at this path' : `the photograph that was at ${into}`;
}

/** What the page says about a pending bind, before any click. `ownPath` is the item's own source path. */
export function bindWaitingText(waiting: BindWaiting, ownPath: string | null = null): string {
    if (waiting.kind === 'merge') {
        return `A bind waiting for the watcher's next pass makes this file the new version of ${mergedIntoText(waiting.into, ownPath)}. ${BIND_WAITING_NEXT}`;
    }
    return `A bind waiting for the watcher's next pass gives this photograph the file at ${waiting.path}. Refresh after the watcher runs: this item closes once the bind goes through.`;
}

/**
 * What a resolved item's system response says, by what closed it: never IDs, and never a bare "Resolved". `ownPath`
 * is the item's own source path.
 */
export function resolvedResponse(cause: ResolvedCause | null, type: CurationEventType, ownPath: string | null = null): string {
    switch (cause?.kind) {
        case 'same-file':
            return 'The same file came back, so nothing a visitor sees changed.';
        case 'other-bytes':
            return 'The file came back changed, so its replacement item shows the new version. What visitors see stays the same until you choose the new one and publish.';
        case 'bound':
            return 'Bound to the new file, so its replacement item shows the new version. What visitors see stays the same until you choose the new one and publish.';
        case 'merged':
            return `A bind made this file the new version of ${mergedIntoText(cause.into, ownPath)}, so that photograph's replacement item shows it.`;
        case 'archived':
            return type === 'processing-failure' ? 'The photograph is archived, so nothing needs retrying.' : 'The photograph is archived, so this file needs no decision.';
        case 'built':
            return 'Its web copies were made on a later try, so nothing needs retrying.';
        case 'gone':
            return 'The watcher no longer holds the photograph, so nothing needs retrying.';
        case 'moved':
            return "The file has changed since, and the photograph's newer items cover it.";
        case 'identified':
            return "The watcher now knows whose file this is, so there's nothing left to decide here.";
        case 'unheld':
            return "The file changed or left the library, so there's nothing left to decide here.";
        case 'superseded':
            return 'The file changed again before this version was ready, so the newer replacement item shows it instead.';
        case 'reverted':
            return 'The file went back to an earlier version, so there is nothing new here to choose.';
        case 'withdrawn':
            return 'No published revision or draft series lists the photograph, so its file going takes nothing down.';
        case 'split':
            return "The file is its own photograph now, and that photograph's new item shows it.";
        case 'restored':
            return RESTORED_TEXT;
        case 'readable':
            return 'The watcher can read the file again, so it processes it as usual.';
        case 'available':
            return 'The library is available again. A file that is still gone now shows as missing.';
        default:
            return 'The watcher closed it. History says what it found.';
    }
}

/**
 * #17: a replacement item's draft, from the same plan leaveInDraft() acts on
 * (lib/curation/pins.ts draftPlan()), so the page says before the click what
 * Decide later then does. Never an ID: the page names versions as new,
 * earlier, or another.
 */
export interface ReplacementDraft {
    /** Which version the photograph's draft (its photo record) uses: this item's new one, another, or none, with no record yet. */
    draft: 'new' | 'other' | 'none';
    /** The active revision serves this item's new version. */
    live: boolean;
    /**
     * What Decide later does now: puts the earlier version back (`put-back`), refuses since the draft moved to another
     * version after this item's confirm (`refuses`) or the earlier version has no ready set (`blocked`), or writes
     * nothing (`keeps`).
     */
    decideLater: 'put-back' | 'refuses' | 'blocked' | 'keeps';
}

/** Why Decide later can't put back an earlier version that isn't ready, and the way out, for the hint and the refusal. */
export const BLOCKED_WHY = "The earlier version of this photograph isn't ready to show on the site, so Decide later can't put it back. The draft keeps the new version.";
/** The two ways out, each with its own goal: dismissing keeps the new version, waiting puts the earlier one back. */
export const BLOCKED_NEXT = 'Dismiss this item to keep the new version, or leave it open until the earlier version is ready, then choose Decide later to put that one back.';

/** The hint under a replacement's actions, by what Decide later does with its draft now. */
export const REPLACEMENT_HINT = {
    /** Never confirmed, or the draft already on another version: Decide later writes nothing. */
    keeps: 'Decide later changes nothing, so the draft keeps the version it has. Use the new version puts the new one in the draft instead. Nothing is published until you publish.',
    keepsNew: 'The draft already uses the new version, so Decide later keeps it there, and the next publish uses it. Nothing is published until you publish.',
    putBack: 'The draft uses the new version, as you chose earlier. Decide later puts the earlier version back in the draft. Nothing is published until you publish.',
    refuses: "This photograph's draft moved to another version after you chose the new one, so Decide later can't tell which one to put back. Set its version with photos edit, or dismiss this item.",
    /** As leaveInDraft()'s refusal says it after the click (lib/curation/inbox-form.ts REFUSAL_WORDING). */
    blocked: `${BLOCKED_WHY} ${BLOCKED_NEXT}`,
    /** #118: no photo record, so Confirm is unavailable and Decide later writes nothing. Promises neither. */
    noRecord: "This photograph isn't in the draft yet, so there's no version for the new one to replace, and Decide later changes nothing. Nothing is published until you publish.",
} as const;

/**
 * #118: why a replacement's Confirm is disabled, for that button alone; the hint beside it is about Decide later. By
 * what confirmReplacement() would refuse: a set still building or failed, a source that changed again, a photograph
 * with no photo record, or a registry the page can't read.
 */
export const CONFIRM_UNAVAILABLE = {
    building: "Its new web copies are still being made. You can use it once they're ready.",
    failed: "Making the new version's web copies failed, so there's nothing ready to use. Choose Decide later to keep the current version.",
    changed: 'The file changed again since this item opened, so a newer item shows it.',
    noRecord: "This photograph isn't in the draft yet, so there's no version for the new one to replace.",
    unknown: "The watcher's records can't be read, so the page can't tell whether the new version is ready.",
} as const;

/** #118: the hint under a missing source's actions, while Decide later is offered. */
export const MISSING_HINT = {
    open: 'Decide later keeps it here, and the published photograph stays as it is. To settle it, put the same file back in the library, bind it to the file that replaces it, or archive it.',
    /** The live site doesn't show the photograph, so there's no published one to keep. */
    unseen: "Decide later keeps it here. To settle it, put the same file back in the library, bind it to the file that replaces it, or archive it.",
    bindWaiting: 'Bind and Archive wait until the watcher applies the bind on its next pass. Decide later keeps it here meanwhile.',
    /** A reopened item whose archive the watcher hasn't applied yet. */
    archiveWaiting: "An archive waits for the watcher's next pass, which takes this photograph down, so Bind and Archive aren't offered. Decide later keeps it here meanwhile.",
    back: 'Its file is back in the library, so the watcher closes this item on its next pass. Decide later keeps it here meanwhile.',
} as const;

/** Decide later can't do anything for this draft, so the page shows it disabled with the hint as its reason. */
export function decideLaterRefuses(replacement: ReplacementDraft | null): boolean {
    return replacement?.decideLater === 'refuses' || replacement?.decideLater === 'blocked';
}

/** The replacement hint for a draft, as primaryUnavailable carries it. */
export function replacementHint(replacement: ReplacementDraft | null): string {
    if (replacement?.decideLater === 'put-back') return REPLACEMENT_HINT.putBack;
    if (replacement?.decideLater === 'refuses') return REPLACEMENT_HINT.refuses;
    if (replacement?.decideLater === 'blocked') return REPLACEMENT_HINT.blocked;
    if (replacement?.draft === 'none') return REPLACEMENT_HINT.noRecord;
    return replacement?.draft === 'new' ? REPLACEMENT_HINT.keepsNew : REPLACEMENT_HINT.keeps;
}

/** What Decide later answers when the draft moved after the confirm (the `refuses` plan): what changed, and what to do. */
export const MOVED_ANSWER = "This photograph's draft moved to another version after you chose the new one, so Decide later can't tell which one to put back. Nothing was saved. Set its version with photos edit, or dismiss this item.";

/**
 * #14: whether the watcher checks in, from its heartbeat in the data root.
 * `stale` is over 5 minutes old, or stamped that far ahead of the server's
 * clock (negative `ageMs`). `missing` is no heartbeat, or one that can't be
 * used. The Inbox warns on either, since new photographs don't arrive then.
 */
export type InboxWatcher = { state: 'running' } | { state: 'stale'; heartbeatAt: string; ageMs: number } | { state: 'missing' };

/**
 * #17: the open library item, as the Inbox's banner says it: the cause in words that name no path
 * (libraryCauseText()), how many missing items it holds, and the item's ID, which the banner links to.
 */
export interface InboxLibrary {
    cause: string;
    held: number;
    itemId: string;
}

/**
 * #17: the Inbox's banner while the library item is open. Its lead links to that item; the rest follows it. With
 * nothing held it keeps its first sentence alone.
 */
export const LIBRARY_BANNER = {
    lead: "The library can't be reached",
    rest: (cause: string, held: number) => ` (${cause}), so nothing changes until it's back.${held === 0 ? '' : ` ${held} missing ${held === 1 ? 'item is' : 'items are'} on hold.`}`,
} as const;

export type InboxView =
    | { state: 'not-ready'; message: string }
    | {
          state: 'ready';
          watcher: InboxWatcher;
          /** When the server read the inbox, which the list's age labels count from, so the server and the browser agree (#14, A8). */
          readAt: string;
          /** The arrival sequence as the page read it, which the poll sends back as `since` (A8 review, 4a). */
          cursor: number;
          /** The active revision every action is checked against. Null before the first publish. */
          activeRevisionId: string | null;
          /** Items that need judgment, the held ones left out. */
          needsJudgment: number;
          /** #17: missing items the open library item holds, which need no judgment until it closes or they're released. */
          held: number;
          /** #17: the open library item, for the banner, or null while the library is available. */
          library: InboxLibrary | null;
          waiting: number;
          /** Items settled by placement, and approvals no longer placed, as `curation list` counts them. */
          placed: number;
          unplaced: number;
          /** The placement lookup couldn't tell, so every item counts by its stored status. */
          placementUnknown: boolean;
          items: InboxItem[];
          /** Event folders that couldn't be read, by ID and reason. Never a path. */
          problems: { id: string; message: string }[];
          series: SeriesOption[];
          /** The series deleted since, by name, for what an item says of its past. */
          gone?: GoneSeries[];
          /** A problem reading the working layer's series, which empties the series choices. */
          seriesProblem: string | null;
          selected: InboxDetail | null;
          /** The `item` the URL asked for, when no event has that ID. */
          missingSelection: string | null;
      };

/** "N items need a decision" (or "N of M items", once other items are listed too, as in "5 of 25 items need a decision, 20 held"), then what's held, what waits, what's already placed, and what's no longer placed, counted as `curation list` counts them. */
export function summaryText(view: { needsJudgment: number; held?: number; waiting: number; placed?: number; unplaced?: number; items?: readonly unknown[] }): string {
    // Once the list holds more than the items needing judgment (settled ones too), the summary names both counts.
    const n = view.needsJudgment;
    const total = view.items?.length ?? n;
    const judgment = total === n ? `${n} ${n === 1 ? 'item needs' : 'items need'} a decision` : `${n} of ${total} ${total === 1 ? 'item needs' : n === 1 ? 'items needs' : 'items need'} a decision`;
    const rest = [
        // #17: held items are left out of the judgment count, and said apart: "5 of 25 items need a decision, 20 held".
        ...((view.held ?? 0) > 0 ? [`${view.held} held`] : []),
        ...(view.waiting > 0 ? [`${view.waiting} waiting`] : []),
        ...((view.placed ?? 0) > 0 ? [`${view.placed} already placed`] : []),
        ...((view.unplaced ?? 0) > 0 ? [`${view.unplaced} approved but no longer placed`] : []),
    ];
    return [judgment, ...rest].join(', ');
}

const PLACEMENT_RE = /^(start|end|after:ph_[0-9a-f-]{36})$/;

/** A placement as a form value: `start`, `end`, or `after:<photoId>`. */
export function placementValue(placement: Placement): string {
    return typeof placement === 'string' ? placement : `after:${placement.after}`;
}

/** The placement a form value names, or null for anything else. */
export function parsePlacementValue(value: string): Placement | null {
    if (!PLACEMENT_RE.test(value)) return null;
    if (value === 'start' || value === 'end') return value;
    return { after: value.slice('after:'.length) };
}

/**
 * The series the form starts on, the way lib/curation/actions.ts resolves an
 * approval with nothing chosen: the saved edit; then, once an earlier
 * approval placed the photo, where it is now (the series that holds it, or
 * unassigned when none does); then the suggestion. Undefined when none names one.
 */
export function defaultSeries(detail: Pick<InboxDetail, 'edits' | 'suggestions'> & { placed?: InboxDetail['placed']; decisions?: InboxDetail['decisions'] }): string | null | undefined {
    if (detail.edits?.seriesId !== undefined) return detail.edits.seriesId;
    const approvedBefore = detail.decisions?.some((decision) => decision.action === 'approve') ?? false;
    if (approvedBefore && detail.placed) return detail.placed.seriesIds[0] ?? null;
    if (detail.suggestions.series) return detail.suggestions.series.value;
    return undefined;
}

/** Where the page's form takes its starting series from, so the caption under it can say so. */
export type FormStartSource = 'edit' | 'placed' | 'approved' | 'suggestion' | 'none';

/**
 * The series the page's form starts on, and where it comes from:
 * defaultSeries(), except that a reopened item whose photo no series holds
 * now starts on the series its last approval named, while that series is
 * still one of `seriesIds`. That's the series "No longer placed" says to
 * approve it into. The form sends the series it shows, so the approval goes
 * there only if the curator leaves it chosen; the CLI's bare approve still
 * leaves it unassigned, and says to pass --series. A photograph a series holds
 * already starts on it even before an approval is on record, while the CLI's
 * bare first approve still takes the suggestion.
 */
export function formStart(
    detail: Parameters<typeof defaultSeries>[0] & Pick<InboxDetail, 'lastApprovedSeries'>,
    seriesIds: readonly string[],
): { series: string | null | undefined; from: FormStartSource } {
    if (detail.edits?.seriesId !== undefined) return { series: detail.edits.seriesId, from: 'edit' };
    const approvedBefore = detail.decisions?.some((decision) => decision.action === 'approve') ?? false;
    // A series can hold it with no approval on record, as when the last write of one failed: it starts there too.
    if (detail.placed && (approvedBefore || detail.placed.seriesIds.length > 0)) {
        const now = detail.placed.seriesIds[0] ?? null;
        const last = detail.lastApprovedSeries;
        if (now === null && last !== null && seriesIds.includes(last)) return { series: last, from: 'approved' };
        return { series: now, from: 'placed' };
    }
    if (detail.suggestions.series) return { series: detail.suggestions.series.value, from: 'suggestion' };
    return { series: undefined, from: 'none' };
}

/**
 * The series an approval into `chosen` takes the photograph out of: the one the form says it's in now. A saved choice
 * starts the form elsewhere, so then it's the one series that holds it. Null when nothing is left behind, or when
 * several hold it and none was shown as its place, since the curator said nothing about which.
 */
export function movesFrom(detail: Pick<InboxDetail, 'placed'>, start: ReturnType<typeof formStart>, chosen: string | null): string | null {
    if (chosen === null) return null;
    if (start.from === 'placed' && start.series) return start.series === chosen ? null : start.series;
    const held = detail.placed?.seriesIds ?? [];
    // A suggestion is nobody's choice, so it never moves a photograph by itself.
    return start.from === 'edit' && held.length === 1 && held[0] !== chosen ? held[0] : null;
}

/** What approving into `chosen` does to where the photograph is now, said before the press. Null when it only adds it, or keeps it. */
export function moveText(detail: Pick<InboxDetail, 'placed'>, from: string | null, chosen: string | null, labelOf: (seriesId: string) => string): string | null {
    if (chosen === null) return null;
    const stays = (detail.placed?.seriesIds ?? []).filter((id) => id !== from && id !== chosen).map(labelOf);
    const also = stays.length === 0 ? '' : `It stays in ${joined(stays)}.`;
    return [from === null ? '' : `Approving moves it from ${labelOf(from)} to ${labelOf(chosen)}.`, also].filter(Boolean).join(' ') || null;
}

/** The series the page's form starts on (formStart() without its source). */
export function formSeries(detail: Parameters<typeof formStart>[0], seriesIds: readonly string[]): string | null | undefined {
    return formStart(detail, seriesIds).series;
}

/** The same photograph in the widest size every set has, for a close look. Never the original. */
export const largerUrl = (previewUrl: string): string => previewUrl.replace(/w800\.webp$/, 'w1920.webp');

/** The description the form starts on: the saved edit, then what the photo record holds. */
export function defaultDescription(detail: Pick<InboxDetail, 'edits' | 'placed'>): { kind: 'described'; text: string } | { kind: 'decorative' } | null {
    if (detail.edits?.description !== undefined) return detail.edits.description;
    return detail.placed?.alt ?? null;
}

/** The title the form starts on, as the description does. */
export const defaultTitle = (detail: Pick<InboxDetail, 'edits' | 'placed'>): string => (detail.edits?.title !== undefined ? detail.edits.title : detail.placed?.title) ?? '';

/** The words `outdated` holds for a field, for the form to offer, and '' when they're none or the decorative flag, which outdatedNote() says. */
export function outdatedText(detail: Pick<InboxDetail, 'outdated'>, name: 'title' | 'description'): string {
    if (name === 'title') return detail.outdated?.title ?? '';
    return detail.outdated?.description?.kind === 'described' ? detail.outdated.description.text : '';
}

/** What was saved on the item before the photograph's own words changed, when there are no words to offer. */
export function outdatedNote(detail: Pick<InboxDetail, 'outdated'>, name: 'title' | 'description'): string | null {
    const saved = detail.outdated?.[name];
    if (saved === undefined || outdatedText(detail, name) !== '') return null;
    if (saved !== null) return 'You saved this item as decorative before the photograph’s description changed. It opens on the newer one: tick Decorative to choose that again.';
    return `You cleared the ${name} on this item before the photograph’s own changed. It opens on the newer one: clear it again to take it off.`;
}

/**
 * The position an approval would use for `seriesId` with no new choice, the
 * way lib/curation/actions.ts resolves it: a saved position for that series,
 * then the suggested one when it's for the same series, then the end.
 */
export function defaultPlacement(detail: Pick<InboxDetail, 'edits' | 'suggestions'>, seriesId: string): Placement {
    const edits = detail.edits;
    const suggested = detail.suggestions.series?.value;
    if (edits?.placement !== undefined && (edits.seriesId ?? suggested) === seriesId) return edits.placement;
    if (suggested === seriesId && detail.suggestions.placement) return detail.suggestions.placement.value;
    return 'end';
}

/** The position list's value for leaving a photograph where it is. It sends no position, so an approval keeps its place. */
export const STAY = 'stay';

/**
 * The place, from 1, a photograph the series already holds keeps when it's approved with no position picked, as
 * approveEvent() leaves it, or null when it isn't in the series or a position saved for that series would move it.
 */
export function keepsPlace(detail: Pick<InboxDetail, 'edits' | 'suggestions' | 'photoId'>, option: Pick<SeriesOption, 'id' | 'members'>): number | null {
    if (detail.edits?.placement !== undefined && (detail.edits.seriesId ?? detail.suggestions.series?.value) === option.id) return null;
    const at = option.members.findIndex((member) => member.photoId === detail.photoId);
    return at < 0 ? null : at + 1;
}

/** A position in words, for a select or a message. */
export function placementLabel(placement: Placement, members: readonly Pick<SeriesMember, 'photoId' | 'shortId' | 'name'>[]): string {
    if (placement === 'start') return 'At the start';
    if (placement === 'end') return 'At the end';
    const index = members.findIndex((member) => member.photoId === placement.after);
    if (index < 0) return `After ${placement.after.slice(0, 11)}`;
    const place = String(index + 1).padStart(2, '0');
    const { name, shortId } = members[index];
    return name ? `After ${place}, ${name}` : `After photograph ${place} (${shortId})`;
}

/** `ph_7f3a…91c2`: an ID's prefix, then the first and last four characters, as the mockup shows IDs and revisions. */
export function headTail(id: string): string {
    const prefix = /^[a-z0-9]+?[_-]/i.exec(id)?.[0] ?? '';
    const rest = id.slice(prefix.length);
    return rest.length <= 10 ? id : `${prefix}${rest.slice(0, 4)}…${rest.slice(-4)}`;
}

/** A photo ID as the list and the detail show it. */
export function shortIdOf(photoId: string | null): string {
    return photoId === null ? 'no photo ID' : headTail(photoId);
}

/** A library path's file name, and its folder when it has one. */
export function fileParts(sourcePath: string): { name: string; folder: string | null } {
    const slash = sourcePath.lastIndexOf('/');
    return slash < 0 ? { name: sourcePath, folder: null } : { name: sourcePath.slice(slash + 1), folder: sourcePath.slice(0, slash) };
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A `YYYY-MM-DD` date as the Inbox says dates, `4 January 2024`, or null for anything else. */
export function humanDate(date: string): string | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    const month = match ? MONTHS[Number(match[2]) - 1] : undefined;
    return match && month ? `${Number(match[3])} ${month} ${match[1]}` : null;
}

/**
 * How long ago, in the CLI's and the Inbox's short words: `under a minute`,
 * `N min` below an hour, `N h` below two days, then `N days`. Rounded down,
 * so a stale heartbeat never reads younger than it is.
 */
export function ageText(ms: number): string {
    const minutes = Math.floor(Math.abs(ms) / 60_000);
    if (minutes < 1) return 'under a minute';
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    if (hours < 48) return `${hours} h`;
    return `${Math.floor(hours / 24)} days`;
}

/**
 * A stored timestamp the same way, in `timeZone` with its abbreviation:
 * `1 February 2026, 00:03 UTC` by default, as the server sends it, and the
 * browser's own zone once the page runs. Anything that isn't a timestamp, or
 * a zone the runtime doesn't know, shows as it is.
 */
export function humanTime(iso: string, timeZone = 'UTC'): string {
    const at = new Date(iso);
    if (!/^\d{4}-\d{2}-\d{2}T/.test(iso) || Number.isNaN(at.getTime())) return iso;
    try {
        const format = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' });
        const part = Object.fromEntries(format.formatToParts(at).map((entry) => [entry.type, entry.value]));
        return `${humanDate(`${part.year}-${part.month}-${part.day}`)}, ${part.hour}:${part.minute} ${part.timeZoneName}`;
    } catch {
        return iso;
    }
}

/** The line under the file name: its folder and its capture date, which tell the owner which photograph this is. */
export function identityLine(sourcePath: string, capturedDate: string | null): string {
    const { folder } = fileParts(sourcePath);
    const day = capturedDate === null ? null : humanDate(capturedDate);
    const date = day ? `captured ${day}` : 'no capture date read';
    return `${folder === null ? 'At the top of the library' : `In ${folder}`}, ${date}`;
}

/** A series by its authored title, one deleted since included where `series` holds it, or its ID when the working layer doesn't hold it now. */
export function seriesName(series: readonly GoneSeries[], seriesId: string): string {
    return series.find((option) => option.id === seriesId)?.label ?? seriesId;
}

/** A suggestion the rules file couldn't make, which is a fact about the setup and not a suggestion: what to say of it, and nothing where no rules are set up. */
function rulesProblem(suggested: InboxSuggestion | null): string | null {
    if (suggested === null || suggested.value !== null) return null;
    if (suggested.producedBy === 'rules@none') return '';
    if (suggested.producedBy === 'rules@invalid') return suggested.evidence[0] ?? 'curation/rules.json is not valid, so no series is suggested.';
    return null;
}

/** The suggestion's evidence lines, except where rulesProblem() already says the one thing they hold. */
export function suggestionEvidence(suggested: InboxSuggestion | null): string[] {
    return suggested === null || rulesProblem(suggested) !== null ? [] : suggested.evidence;
}

/**
 * The caption under the series select: where the form starts, in words, and
 * what the rules suggested when the start isn't the suggestion. So a reopened
 * form on a chosen series never reads as if it held the suggestion.
 */
export function seriesCaption(
    detail: Pick<InboxDetail, 'suggestions'>,
    start: { series: string | null | undefined; from: FormStartSource },
    labelOf: (seriesId: string) => string,
    deleted: (seriesId: string) => boolean = () => false,
): string {
    const suggested = detail.suggestions.series;
    const problem = rulesProblem(suggested);
    const named = (value: string | null) => (value === null ? 'leaving it unassigned' : labelOf(value));
    const gone = suggested?.value && deleted(suggested.value) ? `The rules suggested ${labelOf(suggested.value)}, which you deleted.` : null;
    const rules = problem ?? gone ?? (suggested ? `The rules suggested ${named(suggested.value)}.` : null);
    const withRules = (lead: string) => (rules ? `${lead} ${rules}` : lead);
    switch (start.from) {
        case 'suggestion':
            return problem ?? (gone ? `${gone} Choose another.` : null) ?? `Suggested ${named(suggested?.value ?? null)}, ${suggested?.confidence} confidence.`;
        case 'edit':
            return withRules(start.series ? `Starts on your saved choice, ${labelOf(start.series)}.` : 'Starts unassigned, as you saved it.');
        case 'placed':
            return withRules(start.series ? `Starts on ${labelOf(start.series)}, where it is now.` : 'Starts unassigned, as it is now.');
        case 'approved':
            return withRules(`Starts on ${labelOf(start.series as string)}, where it was approved.`);
        case 'none':
            return 'No series is suggested. Choose one, or leave it unassigned.';
    }
}

/** The hint under the description field: what the field starts with, and how to withdraw it. */
export function descriptionHint(detail: Pick<InboxDetail, 'edits' | 'placed'>): string {
    const fromEdit = detail.edits?.description !== undefined;
    const saved = defaultDescription(detail);
    if (saved?.kind === 'described') return fromEdit ? 'Your saved description. Clear it to withdraw it.' : 'The description the photograph has now. Clear it to withdraw it.';
    if (saved?.kind === 'decorative') return fromEdit ? 'Saved as decorative. Uncheck Decorative to withdraw it.' : 'The photograph is marked decorative now. Uncheck Decorative to withdraw it.';
    return 'Publishing waits until the photograph has a description or is marked decorative.';
}

type StateFacts = Pick<InboxDetail, 'type' | 'status' | 'group' | 'unplacedSeries' | 'placed' | 'lastApprovedSeries' | 'references'> & Partial<Pick<InboxDetail, 'restoreWaiting' | 'fileBack' | 'replacement' | 'resolvedBy' | 'sourcePath' | 'identified' | 'leftOut'>>;

/** The status beside the item's identity, from its status and where it sits now, so an approval nothing holds never reads approved. */
export function statusLabel(item: Pick<InboxItem, 'status' | 'group'> & Partial<Pick<InboxItem, 'type'> & Pick<InboxDetail, 'references' | 'restoreWaiting' | 'fileBack' | 'restores' | 'placed' | 'noSeries' | 'leftOut'>>): { text: string | null; tone: 'approved' | 'change' | null } {
    // Restore records an approval, but nothing is in the draft until the watcher applies it.
    if (item.restoreWaiting) return { text: 'Restore waiting', tone: 'change' };
    if (item.leftOut) return { text: 'Left out on purpose', tone: null };
    if (item.group === 'unplaced') return { text: 'Approved, no longer placed', tone: 'change' };
    if (item.noSeries) return { text: 'Approved, in no series', tone: 'change' };
    // Only #17's archive approves a missing item. The watcher refuses one whose file came back first, and Restore undoes one.
    if (item.type === 'missing' && item.status === 'approved') return { text: item.fileBack ? 'Back in the library' : 'Archived', tone: null };
    if (item.status === 'open') {
        const live = item.references?.some((ref) => ref.kind === 'revision') ?? false;
        switch (item.type) {
            // What visitors see is nothing one of these can be asked: no photograph is named yet, or it's the library.
            case 'ambiguous':
            case 'library-unavailable':
                return { text: null, tone: null };
            case 'processing-failure':
                return { text: STATUS_LABELS.failed, tone: null };
            // The photograph is wherever it was before its file went, came back or changed.
            case 'missing':
            case 'reappeared':
            case 'replacement':
                if (item.references === undefined || item.references === null) return { text: null, tone: null };
                return { text: live ? 'Still live' : item.references.length > 0 ? STATUS_LABELS.open : 'Not shown anywhere', tone: null };
            default:
                if (item.references === null) return { text: null, tone: null };
                // The file is an archived photograph's, back again: that one stays archived until Restore.
                if (item.restores) return { text: 'Archived', tone: null };
                if (live) return { text: 'Already live', tone: null };
                // Nothing is in the draft until an approval puts it there.
                if (!item.placed && !item.references?.length) return { text: 'Not placed yet', tone: null };
        }
    }
    if (item.status === 'approved') return { text: item.type === 'replacement' ? CONFIRMED_LABEL : STATUS_LABELS.approved, tone: 'approved' };
    return { text: STATUS_LABELS[item.status], tone: null };
}

/** "and"-joined, for a short list of names. */
function joined(names: string[]): string {
    return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** "Two camels, in Winter Lights", or the name and that no series holds it. */
export const namedIn = ({ name, series }: NamedPhoto): string => `${name}, in ${series.length === 0 ? 'no series' : joined(series)}`;

const COPY: Record<CopyOf['match'], string> = { file: 'The same file as', picture: 'The same picture as', earlier: 'The same as an earlier version of' };

/** What a new photograph is a copy of. */
export const copyText = (copy: CopyOf): string => `${COPY[copy.match]} ${namedIn(copy)}.`;

/** What the system did with the item, from its status as well as its type. Never a claim about what a visitor sees changing. */
export function systemResponse(item: StateFacts, labelOf: (seriesId: string) => string, deleted: (seriesId: string) => boolean = () => false): string {
    if (item.restoreWaiting) return restoreAnswer(item.restoreWaiting.name);
    if (item.leftOut) return 'In the draft, and left out of every series on purpose, so publishing leaves it out.';
    if (item.group === 'unplaced' && item.unplacedSeries) {
        if (deleted(item.unplacedSeries)) return `It was in ${labelOf(item.unplacedSeries)}, which you deleted. No series holds it now, so it sits in the draft unassigned. Nothing is published.`;
        return `It was approved into ${labelOf(item.unplacedSeries)}, but no series holds it now, so it sits in the draft unassigned. Nothing is published.`;
    }
    if (item.status === 'approved' && item.type === 'replacement') {
        // A confirm writes the draft only. Which version the draft and the live revision use is the item's own fact, not the photo ID's.
        const replacement = item.replacement ?? null;
        if (replacement?.draft === 'new') return replacement.live ? 'The draft uses the new version, and so does the live site.' : 'The draft uses the new version. What visitors see stays the same until you publish.';
        if (replacement) return 'You chose the new version earlier, but the draft uses another one now. Nothing is published until you publish.';
        return 'You put the new version in the draft. Nothing is published until you publish.';
    }
    if (item.type === 'missing' && item.status === 'approved' && item.fileBack) {
        const head = "Its file is back in the library, so this photograph isn't archived.";
        if (item.references === null) return `${head} Can't tell what shows it now: a file that says so can't be read.`;
        const live = item.references.some((ref) => ref.kind === 'revision');
        const listed = item.references.filter((ref) => ref.kind === 'series').map((ref) => labelOf(ref.id));
        if (listed.length > 0) return `${head} It is in ${joined(listed)} in the draft${live ? ', and live on the site' : ''}.`;
        return `${head} No series in the draft holds it: add it to one from the Series screen.${live ? ' The live site shows it until you publish.' : ''}`;
    }
    if (item.type === 'missing' && item.status === 'approved') {
        // #17's archive: out of every series in the draft, and off the site once a publish leaves it out. A rollback, or
        // photos sequence insert, can put it back in a draft series. A publish then refuses any change (`<id> is
        // archived`), and with none, finds the draft already active, so nothing publishes either way.
        if (item.references === null) return "Archived. Can't tell what shows it now: a file that says so can't be read.";
        const live = item.references.some((ref) => ref.kind === 'revision');
        const listed = item.references.filter((ref) => ref.kind === 'series').map((ref) => labelOf(ref.id));
        if (listed.length > 0) {
            return `Archived, but the draft lists it in ${joined(listed)} again, so nothing publishes until it's taken out.${live ? ' The live site still shows it.' : ''}`;
        }
        if (live) return 'Archived and out of every series in the draft. The live site shows it until you publish.';
        return 'Archived, and nothing shows it any more.';
    }
    if (item.status === 'approved') {
        // Live only when the active revision is known to hold it; when the holders can't be read, it claims nothing about live.
        const live = item.references?.some((ref) => ref.kind === 'revision') ?? false;
        const held = item.placed?.seriesIds ?? [];
        if (live) {
            const draft = item.placed === null ? '' : held.length > 0 ? `, and in ${joined(held.map(labelOf))} in the draft` : ', and in no series in the draft';
            return `Live on the site${draft}. Draft changes publish only when you publish.`;
        }
        if (item.placed === null) return 'Approved into the draft. Nothing publishes until you publish.';
        return held.length > 0 ? `In the draft, in ${joined(held.map(labelOf))}. Nothing publishes until you publish.` : "In the draft, in no series, so publishing leaves it out until it's in one.";
    }
    // #17: the watcher, not the curator, dismisses a missing item whose same bytes came back at its own path.
    if (item.status === 'dismissed' && item.type === 'missing' && item.resolvedBy?.kind === 'same-file') return 'The same file came back at its path, so nothing a visitor sees changed.';
    // A dismissal writes nothing, so a replacement whose draft a confirm left on the new version keeps it there, and
    // the blocked hint sends the owner here to keep it. Saying only that nothing changed would leave out the next publish.
    if (item.status === 'dismissed' && item.type === 'replacement' && item.replacement?.draft === 'new') {
        return item.replacement.live
            ? 'Dismissed, so it needs no decision. The draft keeps the new version, and so does the live site.'
            : 'Dismissed, so it needs no decision. The draft keeps the new version, and the next publish uses it. Nothing is published until you publish.';
    }
    // Nor does it take a photograph an approval placed out of its series (gc-1).
    if (item.status === 'dismissed' && item.type === 'new') {
        const head = 'Dismissed, so it needs no decision.';
        if (item.references === null) return `${head} Can't tell what shows it now: a file that says so can't be read.`;
        const live = item.references.some((ref) => ref.kind === 'revision');
        const held = item.references.filter((ref) => ref.kind === 'series').map((ref) => labelOf(ref.id));
        if (held.length > 0) return `${head} It is still in ${joined(held)}, and ${live ? 'live on the site' : `goes live with ${held.length === 1 ? 'it' : 'them'}`}.`;
        if (live) return `${head} The live site shows it until you publish.`;
    }
    if (item.status === 'dismissed') return 'Dismissed, so it needs no decision. Nothing a visitor sees changed.';
    if (item.status === 'resolved' && item.resolvedBy?.kind === 'identified' && item.identified) {
        return item.identified.own ? 'This is a photograph of its own now, and its own item is where you place it.' : `This is ${namedIn(item.identified)}.`;
    }
    if (item.status === 'resolved') return resolvedResponse(item.resolvedBy ?? null, item.type, item.sourcePath ?? null);
    if (item.type === 'missing' && unseenByVisitors(item.references)) return "Its file is missing from the library. Visitors don't see this photograph.";
    return SYSTEM_RESPONSE[item.type];
}

/**
 * Why the watcher made nothing from a file, and what the owner can do about
 * it, for the strip at the top of a processing failure, so neither waits in
 * Source facts. Null for every other item. `next` is null once the item is
 * settled. The formats are lib/identity/scan.ts's SOURCE_EXTENSIONS.
 */
export function failureNotice(
    detail: Pick<InboxDetail, 'type' | 'failure' | 'failureCode' | 'status' | 'can' | 'sourcePath'> & Partial<Pick<InboxDetail, 'group' | 'retryWaiting' | 'newer'>>,
): { reason: string; next: string | null } | null {
    if (detail.type !== 'processing-failure') return null;
    // A settled item, dismissed or closed by the watcher (#17), has nothing to warn about: What happened says what
    // settled it, and Source facts keeps the reason.
    if (detail.group === 'settled') return null;
    // A format it doesn't read is named by the file's own extension, which says more to the owner than "not a format".
    const extension = /\.([a-z0-9]{2,5})$/i.exec(fileParts(detail.sourcePath).name)?.[1];
    const format = extension && ({ jpg: 'JPEG', jpeg: 'JPEG', png: 'PNG', webp: 'WebP' } as Record<string, string>)[extension.toLowerCase()];
    const reason =
        detail.failureCode === 'unsupported-format' && extension
            ? `This is a ${extension.toUpperCase()} file, which the watcher doesn't read.`
            : detail.failureCode === 'undecodable' && format
              ? `This file is damaged, or isn't really a ${format}.`
              : (detail.failure ?? "The watcher couldn't process the file.");
    if (detail.status !== 'failed' && detail.status !== 'open' && detail.status !== 'deferred') return { reason, next: null };
    if (detail.newer) return { reason: 'A newer version of this file is in the library.', next: 'This item is about the one it replaced, so there is nothing to try again. Dismiss it with a reason.' };
    // The page says when the try was asked for instead: there's nothing to do until the watcher has made it.
    if (detail.retryWaiting) return { reason, next: null };
    const keep = detail.can.defer ? ' Decide later keeps it here meanwhile.' : '';
    switch (detail.failureCode) {
        case 'unsupported-format':
            return { reason, next: `The watcher reads JPEG, PNG and WebP. Export the photograph as one of those into the library, and it shows up here as a new photograph. Then dismiss this one with a reason.${keep}` };
        case 'digest-collision':
            // The failure doesn't record the other file, so the step can't name it.
            return { reason, next: `Find the other copy in the library and keep the one you mean, or dismiss this one with a reason.${keep}` };
        case 'io-error':
            return { reason, next: `Check the file's permissions, or the disk it is on. The watcher reads it again on every pass; once it can, dismiss this one with a reason.${keep}` };
        case 'undecodable':
            // Not Retry, which reads the same bytes again: a good copy is a new revision, which the watcher picks up by itself (gc-5).
            return { reason, next: `Put a good copy in its place in the library: it shows up here as a new version. Then dismiss this one with a reason.${keep}` };
        default:
            return { reason, next: detail.can.retry ? `Choose Retry processing to try it again, or dismiss it with a reason.${keep}` : `Dismiss it with a reason.${keep}` };
    }
}

/**
 * The hint under an approved item's Reopen: what reopening it is for. A replacement has no series or description to
 * change, and reopening an archived missing item undoes nothing.
 */
export function reopenHint(item: Pick<InboxDetail, 'type' | 'replacement'> & Partial<Pick<InboxDetail, 'references' | 'restoreWaiting'>>): string {
    if (item.restoreWaiting) return "Reopening doesn't undo the restore. The watcher still applies it on its next pass.";
    if (item.type === 'missing') {
        // #17's archive: the registry keeps the photograph archived, and the series removals stay. When the page can't
        // read what lists it, it claims nothing about series, as the status line says it can't tell.
        if (item.references === null) return "Reopening doesn't undo the archive. The photograph stays archived.";
        const listed = item.references?.some((ref) => ref.kind === 'series') ?? false;
        return listed ? "Reopening doesn't undo the archive. The photograph stays archived." : "Reopening doesn't undo the archive. The photograph stays archived and out of every series.";
    }
    if (item.type !== 'replacement') return 'Reopen it to change its series, title or description.';
    if (item.replacement?.decideLater === 'put-back') return 'Reopen it to leave the new version out of the draft. Decide later then puts the earlier version back.';
    // Reopening doesn't make the earlier set ready, so no put back is promised.
    if (item.replacement?.decideLater === 'blocked') return "Reopening it changes nothing in the draft, which keeps the new version. The earlier version isn't ready to show on the site, so Decide later can't put it back.";
    return item.replacement?.draft === 'new' ? 'Reopening it changes nothing in the draft, which keeps the new version.' : 'Reopening it changes nothing in the draft.';
}

export const visibilityNote = (option: SeriesOption | undefined) => (option && option.visibility !== 'published' ? ` (${option.visibility})` : '');

/**
 * What reopening a placed photograph's item asks for: a decision (`decide`) where it undid an approval, whose changes
 * publishing then waits on, or nothing (`free`). Null for one that isn't reopened, or can't be approved.
 */
export function placedReopened(detail: Pick<InboxDetail, 'can' | 'decisions' | 'group'>): 'decide' | 'free' | null {
    if (!detail.can.approve || !detail.decisions.some((decision) => decision.action === 'reopen')) return null;
    return detail.group === 'judgment' ? 'decide' : 'free';
}

/** Where an item settled by placement is, by title, and that it needs nothing, or, `reopened` to change it, what to do. */
export function placedText(references: readonly HolderRef[] | null, series: readonly SeriesOption[], reopened: 'decide' | 'free' | null = null): string {
    const names = (references ?? []).filter((ref) => ref.kind === 'series').map((ref) => seriesName(series, ref.id));
    const where = `It is ${names.length > 0 ? `in ${joined(names)}` : references?.length ? 'on the site already' : 'placed already'}`;
    if (reopened === 'decide') return `${where}. Change what you want below and approve it again, or choose Decide later to keep it as it is. Until you do, any change to it that isn't live yet holds up publishing.`;
    return reopened === 'free' ? `${where}. Change what you want below and approve it, or leave it as it is.` : `${where}, so it needs nothing.`;
}

/** Who did something to an item, after what was done or when, in the owner's words where the recorded name is one of ours. */
export function whoText(by: string | null): string {
    if (by === 'curator:web') return 'from this screen';
    if (by === 'curator:cli') return 'with the photos command';
    return by === 'watcher' ? 'by the watcher' : `by ${by ?? 'unknown'}`;
}

/** What holds a photograph, by title: the live revision apart from the working layer's series, and a draft series marked as one. */
export function referencedByText(references: readonly HolderRef[] | null, series: readonly SeriesOption[]): string {
    if (references === null) return "Can't tell: a file that says so can't be read.";
    if (references.length === 0) return 'Nothing';
    const revision = references.find((ref) => ref.kind === 'revision');
    const names = references.filter((ref) => ref.kind === 'series').map((ref) => `${seriesName(series, ref.id)}${visibilityNote(series.find((option) => option.id === ref.id))}`);
    // The revision's ID is Active revision's, the row below, so it isn't repeated here.
    const live = revision ? 'The live site' : null;
    if (names.length === 0) return live as string;
    return live ? `${live}; series ${joined(names)}` : `Series ${joined(names)}, not published`;
}

/** Where the photograph is now, for Archive, which takes it out of all of it. Null when it can't be told, so nothing is claimed. */
export function nowInText(references: readonly HolderRef[] | null, series: readonly SeriesOption[]): string | null {
    if (references === null) return null;
    const live = references.some((ref) => ref.kind === 'revision');
    const names = references.filter((ref) => ref.kind === 'series').map((ref) => `${seriesName(series, ref.id)}${visibilityNote(series.find((option) => option.id === ref.id))}`);
    if (names.length > 0) return `Now in ${joined(names)}, ${live ? 'and live on the site' : 'not live yet'}.`;
    return live ? 'Now in no series in the draft, but still live on the site.' : 'Now in no series, and not live.';
}

/**
 * What dismissing a placed photograph leaves as it is, before the press and after it, and the way to its row in each
 * series, where Remove is (gc-1). Dismiss settles the question alone, so the owner who meant "not in the series" is told
 * how. Null when no series holds it.
 */
export function dismissLeaves(detail: Pick<InboxDetail, 'type' | 'status' | 'photoId' | 'references'>, series: readonly SeriesOption[]): { text: string; ways: { name: string; href: string }[] } | null {
    const { photoId } = detail;
    const holders = detail.references?.filter((ref) => ref.kind === 'series') ?? [];
    if (detail.type !== 'new' || photoId === null || holders.length === 0) return null;
    const ways = holders.map((ref) => ({ name: seriesName(series, ref.id), href: `/curation/series/${encodeURIComponent(ref.id)}#${rowId(photoId)}` }));
    const live = detail.references?.some((ref) => ref.kind === 'revision') ?? false;
    const out = (where: string) => (live ? `To take it off the site, take it out ${where} and publish.` : `To keep it off the site, take it out ${where}.`);
    if (detail.status === 'dismissed') return { text: out(`of ${joined(ways.map((way) => way.name))}`), ways };
    const names = holders.map((ref) => `${seriesName(series, ref.id)}${visibilityNote(series.find((option) => option.id === ref.id))}`);
    return { text: `Dismissing leaves it in ${joined(names)}, and ${live ? 'live on the site' : `it goes live with ${names.length === 1 ? 'it' : 'them'}`}. ${out('there')}`, ways };
}

/** An approved photograph with no description: what that holds up, and where one is written, or null for any other item. */
export function lacksDescription(detail: Pick<InboxDetail, 'type' | 'status' | 'group' | 'photoId' | 'placed'>): { text: string; href: string | null } | null {
    if (detail.type !== 'new' || detail.status !== 'approved' || detail.group === 'unplaced' || detail.photoId === null || detail.placed === null || detail.placed.alt !== null || detail.placed.suggested) return null;
    const seriesId = detail.placed.seriesIds.at(0);
    const text = 'It has no description yet, so publishing it waits until one is added.';
    // A photograph in no series has no row to write one in, so its item takes it, reopened.
    return seriesId === undefined ? { text: `${text} Reopen it to write one.`, href: null } : { text, href: describeHref(seriesId, detail.photoId) };
}

/** A replacement's series, by title and position, as the mockup words it ("At the Waterline, position 05"). */
export function seriesMembershipText(photoId: string | null, references: readonly HolderRef[] | null, series: readonly SeriesOption[]): string {
    if (references === null) return "Can't tell: a file that says so can't be read.";
    const rows = references
        .filter((ref) => ref.kind === 'series')
        .map((ref) => {
            const option = series.find((entry) => entry.id === ref.id);
            const index = option?.members.findIndex((member) => member.photoId === photoId) ?? -1;
            return index < 0 ? seriesName(series, ref.id) : `${option?.label}, position ${String(index + 1).padStart(2, '0')}`;
        });
    return rows.length === 0 ? 'In no series' : rows.join('; ');
}

/**
 * The item to open after an approval or Decide later (owner, 2026-10-25):
 * the next one after `currentId` in `seen`, the list order the curator saw,
 * that still needs a decision in `open`, read after the action. It wraps at
 * the end, and skips any item someone else resolved meanwhile. An item that
 * arrived since the page loaded comes after those, in `open`'s order. Null
 * when nothing else needs a decision, so the page shows the empty state.
 */
export function nextItemId(seen: readonly string[], currentId: string, open: readonly string[]): string | null {
    const waiting = new Set(open);
    waiting.delete(currentId);
    if (waiting.size === 0) return null;
    const at = seen.indexOf(currentId);
    for (let step = 1; step <= seen.length; step += 1) {
        const id = seen[(at + step) % seen.length];
        if (waiting.has(id)) return id;
    }
    return open.find((id) => waiting.has(id)) ?? null;
}

/** What a curator action answered, as the page shows it. #118 added confirm, bind and archive, #17 restore and release, m-257 resolve, and r5 leaveOut and its undo, listAgain. */
export type InboxActionKind = 'approve' | 'edit' | 'defer' | 'dismiss' | 'retry' | 'reopen' | 'confirm' | 'bind' | 'archive' | 'restore' | 'release' | 'resolve' | 'leaveOut' | 'listAgain';

/** A series New series… made on the way to an approval: its ID and title, and what making it answered. */
export interface MadeSeries {
    id: string;
    title: string;
    said: string;
}

export type InboxActionState =
    | { status: 'idle' }
    | {
          /** `stale`: the event, the active revision, or the source moved since the page loaded, and nothing was written. */
          status: 'done' | 'stale' | 'busy' | 'refused' | 'invalid' | 'failed';
          action: InboxActionKind;
          eventId: string | null;
          message: string;
          /** The form field the answer is about, when it's about one, so the page shows it there. */
          field?: 'title' | 'description' | 'reason' | 'path' | 'bindTo' | 'newSeries';
          /** The series this press made first. The page adds it. */
          made?: MadeSeries;
          /** Where an approval put the photograph: the series' title, or null for no series. Left out when it can't be told. */
          into?: string | null;
          /** Counts up, so the page can tell one answer from the next. */
          serial: number;
      };

export const IDLE: InboxActionState = { status: 'idle' };

/**
 * #14 (A8): what /api/curation/inbox/summary answers, which the Inbox's poll reads. Only what the page already shows:
 * the counts, the watcher, and for the open item its ID, version and status, which its forms carry. Never a path.
 */
export interface ReadyInboxSummary {
    state: 'ready';
    readAt: string;
    /** The newest arrival sequence the server issued (lib/curation/arrivals.ts). The poll sends it back as `since`. */
    cursor: number;
    /** How many items that need judgment now arrived after `since`, or null when no `since` was asked. */
    arrived: number | null;
    needsJudgment: number;
    waiting: number;
    placed: number;
    unplaced: number;
    /** Every item the inbox holds, settled ones too. */
    total: number;
    /** Item folders that can't be read. */
    unreadable: number;
    watcher: InboxWatcher;
    item: { id: string; version: number; status: CurationEventStatus } | null;
}

/** `bad-cursor`: a `since` the server didn't issue, which the route answers with a 400. */
export type InboxSummary = ReadyInboxSummary | { state: 'not-ready' } | { state: 'bad-cursor' };

/** #14 (A8): the bulk actions. `defer` is Decide later (the mockup's "Leave in draft"), `unassigned` approves with no series, and `leaveOut` marks an approved one left out on purpose, which `listAgain` undoes. */
export const BULK_KINDS = ['defer', 'unassigned', 'series', 'leaveOut', 'listAgain'] as const;
export type BulkKind = (typeof BULK_KINDS)[number];

/** One item's answer inside a bulk action, in the page's words. */
export interface BulkResult {
    eventId: string;
    status: Exclude<InboxActionState, { status: 'idle' }>['status'];
    message: string;
    /** It went through with an answer of its own, such as an approval that says publishing waits (A8 review S1). */
    note?: boolean;
}

/**
 * #14 (A8): what a bulk action answered. `done`: every item went through. `partial`: some did. `refused`: none did,
 * each with its own answer. `invalid`: the form itself was refused, and nothing ran (`field`
 * is the checkboxes, or the series to put them in).
 */
export type InboxBulkState =
    | { status: 'idle' }
    | {
          status: 'done' | 'partial' | 'refused' | 'invalid';
          kind: BulkKind;
          message: string;
          results: BulkResult[];
          field?: 'items' | 'series' | 'newSeries';
          made?: MadeSeries;
          serial: number;
      };

const NO_DESCRIPTION = 'It has no description yet, so publishing it waits until one is added and reviewed.';

/** The same as a bulk answer's note: its photographs' links go where a description is written. */
export const NO_DESCRIPTION_NOTE = 'No description yet, so publishing waits until one is added and reviewed';

/**
 * What a bulk action's own answers add to its headline, each said once with the items it's about. The part of an answer
 * every item shares is the headline's, so it's left out.
 */
export function bulkNotes(results: readonly BulkResult[]): { text: string; eventIds: string[] }[] {
    const notes = new Map<string, string[]>();
    for (const result of results) {
        if (result.status !== 'done' || !result.note) continue;
        const text = result.message.startsWith(DONE_ANSWER.approve) ? result.message.slice(DONE_ANSWER.approve.length).trim() : result.message;
        notes.set(text, [...(notes.get(text) ?? []), result.eventId]);
    }
    return [...notes].map(([text, eventIds]) => ({ text: text === NO_DESCRIPTION ? NO_DESCRIPTION_NOTE : text.replace(/\.$/, ''), eventIds }));
}

export const BULK_IDLE: InboxBulkState = { status: 'idle' };

/**
 * The bulk form's ID. The rows stay in the list's own lists, as before A8, so each row's checkbox names the form it
 * belongs to with this, by its `form` attribute (A8's CI: Dark parity compares the list against next by position).
 */
export const BULK_FORM_ID = 'inbox-bulk';
