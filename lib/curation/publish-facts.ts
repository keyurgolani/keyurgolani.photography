import type { HistoryView } from './publish-history';
import type { TextPart } from './text-diff';

/**
 * #16's Publish screen: the view the page renders and the facts that
 * follow its state. Client-safe: types and pure functions only, no Node
 * imports, so the screen's client component shares them with the server.
 * lib/curation/publish-view.ts builds the ledger and the blocker list (the
 * join), app/curation/publish/load.ts reads the data root, and the screen
 * renders what displayFacts() says for the page and its latest answer.
 */

export type ReviewLabel = 'reviewed' | 'not-reviewed' | 'stale' | 'generated' | 'automatic' | 'confirmed' | 'published' | 'conflict';

export type KindLabel = 'New' | 'Removed' | 'Changed' | 'Moved' | 'Hidden' | 'Route' | 'New image' | 'Recalculated' | 'Source health';

export interface Picture {
    src: string;
    alt: string;
}

/** An order compare: both full orders and the move. The screen shows a window around both ends (orderRuns()). */
export interface OrderCompare {
    type: 'list';
    before: string[];
    after: string[];
    /** The moved entry, by name, and its 1-based positions. `from` is 0 for an entry the draft adds. */
    moved: string;
    from: number;
    to: number;
}

export type Compare =
    /** `diff`: the words kept, removed and added (#198), which the screen shows as `<del>` and `<ins>`. */
    | { type: 'text'; before: string | null; after: string | null; diff?: TextPart[] }
    | { type: 'images'; before: Picture | null; after: Picture | null }
    | OrderCompare
    /** A new photograph's description, on its own: there is no published one to set it beside. */
    | { type: 'description'; label: 'Description' | 'Generated description'; text: string };

/** The record a stamp-only review writes, and exactly what the screen showed of it. */
export interface ReviewTarget {
    kind: 'site' | 'series' | 'photo';
    id: string;
    /** The record version the page read. */
    version: number;
    /** Each field the review stamps, with the hashValue() of the value shown. */
    hashes: Record<string, string>;
}

export type Fix =
    | {
          type: 'description';
          /** The photograph's name, for the action's accessible name. */
          record: string;
          /** The full photo ID, so the command can be copied and run. */
          photoId: string;
          /** The photograph's Inbox item, for itemUrl(); null leaves the Inbox clause out. */
          inboxItem: string | null;
          picture: Picture | null;
          text: string;
          suggested: string;
          version: number;
          valueHash: string;
      }
    | { type: 'restamp'; record: string; label: string; target: ReviewTarget; field: string }
    | { type: 'inbox'; record: string; eventId: string }
    /** A photograph with no description, and where one is written: its series' describing view, or its Inbox item. No review can stand in for it. */
    | { type: 'describe'; record: string; href: string; eventId: string | null }
    /** `command`: the photos command with the record's full ID, which a rebase conflict's fix carries (#15). */
    | { type: 'hint'; text: string; command?: string };

/**
 * #198's "Use the published value" on a row: the record and field the writer
 * puts back, and exactly what the page read of it. `record` is the
 * action's accessible name after the label ("the order of Salt Roads, from Pier lamps' move"), and
 * `note` says when it puts back more than the row shows.
 */
export interface UsePublishedFix {
    kind: 'site' | 'series' | 'photo';
    id: string;
    field: string;
    version: number;
    valueHash: string;
    record: string;
    note?: string;
}

/** Ends what Use the published value says, but not when it left nothing to publish. */
export const VALIDATE_AGAIN = ' Check it again before you publish.';

/** What takes a Use the published value back: the version it wrote, the published value's hash and the live revision then. `text` says whose value it replaced. */
export interface UndoPublished {
    kind: UsePublishedFix['kind'];
    id: string;
    field: string;
    version: number;
    valueHash: string;
    active: string;
    record: string;
    text: string;
    /** After a photograph went back out of a series or into one: the series' photographs, not only their order. */
    photographs?: true;
}

/** One field whose old value can go back: what the page saw of it, and the two revisions. `record` names it for the button, and `label` is the button's words when they aren't "Put the old one back". */
export interface OldValueOffer {
    kind: 'series' | 'photo';
    id: string;
    field: string;
    valueHash: string;
    oldHash: string;
    before: string;
    live: string;
    record: string;
    label?: string;
}

/** One thing the live revision changed: its line, what it was and is, and the old value's way back, or why it has none. */
export interface ChangedItem {
    key: string;
    summary: string;
    detail?: string;
    compare?: Compare;
    old?: OldValueOffer;
    why?: string;
    /** The old one is in the draft already. */
    back?: true;
}

export interface ChangedView {
    items: ChangedItem[];
    /** How many more there are than `items` lists. */
    more: number;
}

/** A link out to the control that clears a blocker: "Put it on Work: Monsoon". */
export interface Way {
    label: string;
    name?: string;
    href: string;
}

export interface LedgerRow {
    id: string;
    kind: KindLabel;
    review: ReviewLabel;
    summary: string;
    detail?: string;
    blocks: boolean;
    compare?: Compare;
    fix?: Fix;
    /** Where to fix what a rule stops on, when that's on another screen, or to take a dismissed photograph out of its series. */
    ways?: Way[];
    usePublished?: UsePublishedFix;
    /** On the row of a series the curator deleted: what puts it back, until this publishes. */
    putBack?: { seriesId: string; version: number; name: string };
}

/** One small picture of a series, by its place there. */
export interface StripEntry {
    at: number;
    src: string | null;
    /** This change moves it or adds it, so it's outlined. */
    changed?: boolean;
    /** The place it had, for one that moves. */
    was?: number;
}

/**
 * What one series' photographs do, told once: a new series' photographs, or several that join or move in one. Its
 * rows are the ledger's own, which count and block as before; only how they're shown changes.
 */
export interface SeriesSet {
    id: string;
    kind: 'new' | 'added' | 'moved';
    series: string;
    /** A new series' own row, which leads the set. The others lead with `summary`. */
    head: string | null;
    summary: string;
    /** The rows, one for each photograph, in the ledger's order. */
    rows: string[];
    /** The rows whose photograph is new to the site with a description, which the fold counts: nobody has read it here before. */
    described?: string[];
    /** The series as it will be, the places around what changes when it's long. */
    strip: StripEntry[];
    /** How many of its photographs come after the last one shown. */
    after: number;
}

export interface Ledger {
    authored: LedgerRow[];
    derived: LedgerRow[];
    health: LedgerRow[];
    /** The sets the authored rows fall into, their rows together, each set's head first. */
    sets?: SeriesSet[];
}

/** The disclosure's words: every photograph of the set, or the others when some stay in the open under it, and how many new descriptions `rows`, the ones it folds, hold. */
export function foldLabel(set: SeriesSet, rows: readonly string[]) {
    const folded = rows.length;
    const words = set.described?.filter((id) => rows.includes(id)).length ?? 0;
    const noun = folded === 1 ? 'photograph' : 'photographs';
    const which = folded === set.rows.length ? `each of the ${folded} ${noun}` : `the other ${folded} ${noun}`;
    const inside = words === 0 ? '' : `, with ${words} ${words === 1 ? 'description' : 'descriptions'}`;
    return (open: boolean) => `${open ? 'Hide' : 'Show'} ${which}${inside}`;
}

const WAITING: ReadonlySet<ReviewLabel> = new Set(['not-reviewed', 'stale', 'generated', 'conflict']);

/** Whether a row asks something of the curator: it blocks, waits on a review, warns, or holds a control. One that does is never folded away. */
export const asksForYou = (row: LedgerRow, warnings: readonly PublishWarning[]): boolean =>
    row.blocks || WAITING.has(row.review) || Boolean(row.fix || row.ways || row.usePublished || row.putBack) || warnings.some((warning) => warning.rows?.includes(row.id));

export type BlockerLink = { type: 'description'; name: string } | { type: 'restamp'; name: string } | { type: 'inbox'; record: string; eventId: string } | { type: 'describe'; record: string; href: string } | { type: 'row'; record: string } | { type: 'none' };

export interface Blocker {
    key: string;
    /** The row the blocker marks, or null for a rule not tied to one change. */
    rowId: string | null;
    record: string;
    field: string;
    message: string;
    link: BlockerLink;
    ways?: Way[];
}

/**
 * Where a warning takes the curator: a series' own page, or for a photograph the fix its ledger row already offers,
 * its description review on this screen or its Inbox item.
 */
export type WarningLink = { type: 'series'; href: string; name: string } | { type: 'description'; rowId: string; name: string } | { type: 'inbox'; eventId: string; name: string };

/**
 * A warning a check of the draft found: a rule of severity warning, which never blocks a publish. Its message and
 * hint are the rule's own, as `photos validate` prints them; `record` names the series, with its slug, so two of one
 * title read apart, or the photograph; `link` is where to fix it, where there's one.
 */
export interface PublishWarning {
    key: string;
    record: string;
    field: string;
    message: string;
    hint: string | null;
    link: WarningLink | null;
    /** The ledger's rows about the photograph it warns of. */
    rows?: string[];
}

/** The answer's line about the warnings listed above it, where the focus lands, or none. */
export function warningsLine(warnings: readonly PublishWarning[] | undefined): string[] {
    const n = warnings?.length ?? 0;
    if (n === 0) return [];
    return [n === 1 ? "1 warning, listed above, which doesn't block publishing." : `${n} warnings, listed above, which don't block publishing.`];
}

/** A revision as the page names it. */
export interface RevisionFacts {
    revisionId: string;
    number: number;
    /** The 8 hex after `rev_`. */
    hash: string;
}

export interface PanelView {
    /** The most affected series' name and photo counts, or null when the candidate changes none. */
    count: string;
    copyLine: string;
    /** The frame's address for a pending draft: the preview's page of the most affected series. */
    draftSrc: string | null;
    /** The same page on the live site. */
    liveSrc: string;
    /** The first changed photograph's entry on that page, which the frame scrolls its own window to. */
    scrollToId?: string;
}

/**
 * #117: whether the active revision is rollback-ready, from verify.ts's
 * rollbackReadiness(), repeated here so this module stays client-safe.
 * `verified`: the live checks pass and the last `photos verify` passed it.
 * `live-ok`: the live checks pass and no verify has checked it. Both show
 * the line. `failed`: evidence of a problem, which a warning that names the
 * fix shows in its place: the live checks fail, a verify failed it, its
 * record can't be read, or the pointer chain doesn't show it going live.
 * `unknown`: the gate found no live revision to judge, which a page that
 * loaded a live one never sees, so it shows neither.
 */
export type RollbackReadiness =
    | { state: 'verified' | 'live-ok' | 'unknown' }
    | { state: 'failed'; reason: 'live-check' | 'last-verify' | 'record-damaged' | 'chain' };

/** Everything a page load knows: Unvalidated, or one of the Nothing states. */
/** A series that holds photographs and isn't on the site: why, and where that's changed, its Visibility or its place on Work. */
export interface KeptBack {
    name: string;
    /** `published` for one the Work order doesn't list yet. */
    visibility: 'draft' | 'hidden' | 'published';
    photoCount: number;
    href: string;
}

/** "Kutch is a draft, so its 10 photographs aren't on the site." */
export const keptBackLine = ({ name, visibility, photoCount }: KeptBack): string =>
    `${name} is ${{ draft: 'a draft', hidden: 'hidden', published: "set to Published but isn't on Work" }[visibility]}, so its ${photoCount === 1 ? "photograph isn't" : `${photoCount} photographs aren't`} on the site.`;

export interface ScreenView {
    draftId: string;
    draftNumber: number;
    draftHash: string;
    /** When the page was read, so a review made today doesn't also name the day. */
    readAt?: string;
    active: RevisionFacts;
    /** The activation before the active one, what `photos rollback` returns to now. */
    previous: RevisionFacts | null;
    /** 'ledger' with changes, or one of the Nothing states. */
    kind: 'ledger' | 'nothing' | 'no-visible-change';
    ledger: Ledger;
    /** The blockers the review context and the load's own check show, before any Validate. */
    blockers: Blocker[];
    /** The warnings this load's own check of the draft found, current with the draft and the registry's source health. */
    warnings?: PublishWarning[];
    panel: PanelView;
    /** With nothing to publish: the series that hold photographs and that a publish leaves out. */
    keptBack?: KeptBack[];
    /** The live revision's publish or restore stopped after visitors got it, so the draft and History haven't caught up. */
    unfinished?: Publisher['kind'];
    /** Whether the active revision is rollback-ready (#117), which the line while a draft is pending says. */
    rollbackReady: RollbackReadiness;
}

export type Answer =
    | { kind: 'blocked'; lead: string; blockers: Blocker[]; ledger: Ledger; warnings?: PublishWarning[] }
    | { kind: 'blocked-at-publish'; lead: string; blockers: Blocker[]; ledger: Ledger; warnings?: PublishWarning[] }
    /** `warnings`: what this check found that never blocks, in the rules' own words. */
    | { kind: 'valid'; stakes: string; warnings?: PublishWarning[] }
    /** #15: `history` is History read again, on every answer that moved the pointer or found it moved. */
    | { kind: 'published'; live: RevisionFacts; previous: RevisionFacts | null; history?: HistoryView }
    | { kind: 'already-live'; live: RevisionFacts; previous: RevisionFacts | null; by: Publisher | null; history?: HistoryView }
    | { kind: 'changed'; body: string }
    | { kind: 'someone-published'; live: RevisionFacts; previous: RevisionFacts | null; by: Publisher | null; history?: HistoryView }
    /** `lock`: the catalog lock (a publish or rollback) or the authored lock (any working-catalog write). `since`: when its holder took it. */
    | { kind: 'busy'; lock: 'catalog' | 'authored'; since: string | null; retry: 'validate' | 'publish' }
    | { kind: 'failed'; heading: string; body: string; live: RevisionFacts | null; previous: RevisionFacts | null; retry: 'validate' | 'publish'; history?: HistoryView }
    | { kind: 'not-validated' }
    | { kind: 'fixed'; rowId: string }
    /** #198: Use the published value wrote the live value back; the row leaves the ledger, so this says what happened. */
    /** `undo`: what puts the draft's own value back. An undo's own answer has none. */
    | { kind: 'reverted'; text: string; undo?: UndoPublished }
    /** `retry`: what refused it passes, a busy catalog or a write that failed, so the same press may go through. `moved`: the record isn't the one the page showed. */
    | { kind: 'fix-refused'; rowId: string; text: string; retry?: true; moved?: true }
    /** Finishing what a publish or restore left: done, or why not. */
    | { kind: 'finished' | 'finish-refused'; text: string };

/** Who made the active revision live, read from its activation: a publish or a rollback, by an actor, at a time. */
export interface Publisher {
    actor: string;
    kind: 'publish' | 'rollback';
    at: string;
}

export type Intent = 'validate' | 'publish' | 'mark-description' | 'mark-reviewed' | 'use-published' | 'undo-published' | 'put-back-series' | 'put-old-back' | 'finish';

/**
 * #198's watch (lib/curation/publish-watch.ts): what the server says when the
 * open page asks again. `ok`: the rows stale now, by row ID with their
 * summaries, and whether the draft compiles to another candidate than the
 * page shows. `base-moved`: another revision is live. `unavailable`: the
 * input wasn't the page's, or the catalog couldn't be read. The boundary
 * refusing the check isn't an answer: the call rejects, as every curator
 * action's refusal does (#198's CI fix).
 */
export type WatchAnswer =
    | { kind: 'ok'; stale: { rowId: string; summary: string }[]; draftChanged: boolean }
    | { kind: 'base-moved'; live: RevisionFacts }
    | { kind: 'unavailable' };

/**
 * What the screen's one action returns. `serial` grows with every answer, so
 * the screen moves focus once per answer. `answer` is the latest one;
 * `result` is what the result slot shows, the latest answer to Validate or
 * Publish. A fix clears it, and a refused fix leaves it as it was.
 */
export interface PublishState {
    serial: number;
    intent: Intent | null;
    answer: Answer | null;
    result: Answer | null;
}

export const IDLE_STATE: PublishState = { serial: 0, intent: null, answer: null, result: null };

export type ActionState = 'available' | 'unavailable' | 'hidden';

/** The screen's fixed facts for the page and its latest answer (spec, Facts by state). */
export interface DisplayFacts {
    mode: 'draft' | 'out-of-date' | 'live' | 'nothing';
    heading: string;
    lead?: string;
    /** Under the lead: what a publish leaves out, and why. */
    keptBack?: KeptBack[];
    countLine?: string;
    /** Failed with the pointer moved: the count line says so in the alert tone. */
    countAlert?: boolean;
    revision: { current: string; hashes: string };
    ledgerHeading: string;
    outOfDate?: string;
    groups: { authored: string; derived: string };
    compareLabels: { before: string; after: string };
    /** Live: every row reads "Published". */
    publishedLabels: boolean;
    showFixes: boolean;
    panel: {
        title: string;
        link: { label: string; href: string } | null;
        marker: string;
        frameTitle: string;
        frameSrc: string | null;
        frameNote?: string;
        scrollToId?: string;
        count?: string;
        copyLine?: string;
        rollback: string | null;
        /** #117: the rollback line is a warning, set in the alert tone. */
        rollbackTone?: 'alert';
    };
    bar: { validate: ActionState; publish: ActionState; reason?: string; loadUpdated: boolean } | null;
    /** The ledger and blockers to show: the latest answer's when it carries a fresh join, else the page's. */
    ledger: Ledger;
    blockers: Blocker[];
    /** The warnings to list while a draft is pending: the latest check's on this page, else the page load's own. None otherwise. */
    warnings: PublishWarning[];
    /** True while Publish may go: a validation of this candidate passed on this page and still holds. */
    validated: boolean;
}

/** Spec: the approved line while a draft is pending. */
export const DRAFT_LEAD = 'This is what changes on the site. Nothing is public until you publish.';
export const OUT_OF_DATE_COUNT = 'Out of date. Load the latest changes to see what publishes now.';
export const FAILED_MOVED_COUNT = "The publish didn't finish. Publish again to finish it.";

const changes = (n: number) => `${n} ${n === 1 ? 'change' : 'changes'}`;

/** "9 changes for visitors: 5 you made, 4 automatic. 2 block publishing." With one kind only, "12 changes for visitors, all yours." Health rows never count. */
export function countLine(ledger: Ledger, blockers: number, live = false): string {
    const authored = ledger.authored.length;
    const derived = ledger.derived.length;
    const total = authored + derived;
    const whose = total < 2 ? '' : derived === 0 ? ', all yours' : authored === 0 ? ', all automatic' : `: ${authored} you made, ${derived} automatic`;
    const head = `${changes(total)} ${live ? 'went live' : 'for visitors'}${whose}.`;
    if (live || blockers === 0) return head;
    return `${head} ${blockers} ${blockers === 1 ? 'blocks' : 'block'} publishing.`;
}

/** The rows that block, counted once each. */
export function blockingRows(ledger: Ledger): number {
    return [...ledger.authored, ...ledger.derived].filter((row) => row.blocks).length;
}

/** The Publish screen's and the Inbox's actor (lib/curation/inbox-form.ts's WEB_ACTOR), repeated here so this module stays client-safe. */
const WEB_ACTOR = 'curator:web';

/**
 * Where a thing was done from, in the owner's words: "from this screen" for
 * the web actor, "from the command line" otherwise. The owner is the only
 * one who publishes, so the screen never names the CLI's actor (v1.2.1).
 */
export function actorPhrase(actor: string): string {
    return actor === WEB_ACTOR ? 'from this screen' : 'from the command line';
}

/**
 * Who made the active revision live, as one sentence: a rollback says so,
 * and a publish from this screen in another tab or window says that.
 * `elsewhere`: the answer is about a revision this page didn't publish.
 */
export function publisherLine(by: Publisher | null, timeZone: string, elsewhere: boolean): string {
    if (by === null) return elsewhere ? 'It went live from the command line.' : 'It is live now.';
    const at = timeOf(by.at, timeZone);
    // #15: the screen's word for a rollback is Restore (spec, Decided 3); the command keeps its name.
    // The owner is the only one who publishes or restores, so every line is his, in the second person (v1.2.1).
    const where = actorPhrase(by.actor);
    if (by.kind === 'rollback') return `You restored it ${where} at ${at}.`;
    return by.actor === WEB_ACTOR && elsewhere ? `You published it ${where} at ${at}, in another tab or window.` : `You published it ${where} at ${at}.`;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "25 October", from an ISO time, in UTC so the server and the browser agree. */
export function dayOf(iso: string): string {
    const at = new Date(iso);
    return Number.isNaN(at.getTime()) ? iso : `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]}`;
}

/**
 * "14:05", from an ISO time, in `timeZone`. The screen passes the browser's
 * zone, which is the owner's, as the Inbox's LocalTime does; the server's
 * default is UTC, and an answer is only ever rendered in the browser.
 */
export function timeOf(iso: string, timeZone = 'UTC'): string {
    const at = new Date(iso);
    if (Number.isNaN(at.getTime())) return iso;
    try {
        const part = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at).map((entry) => [entry.type, entry.value]));
        return `${part.hour}:${part.minute}`;
    } catch {
        return `${String(at.getUTCHours()).padStart(2, '0')}:${String(at.getUTCMinutes()).padStart(2, '0')}`;
    }
}

/** The positions an order compare shows: one either side of both ends of the move, runs that touch merged. */
export function orderRuns({ before, after, from, to }: Pick<OrderCompare, 'before' | 'after' | 'from' | 'to'>): number[][] {
    const length = Math.max(before.length, after.length);
    const keep = new Set<number>();
    for (const end of [from, to]) {
        for (let position = end - 1; position <= end + 1; position++) {
            if (position >= 1 && position <= length) keep.add(position);
        }
    }
    const runs: number[][] = [];
    for (const position of [...keep].sort((a, b) => a - b)) {
        const run = runs.at(-1);
        if (run && run.at(-1) === position - 1) run.push(position);
        else runs.push([position]);
    }
    return runs;
}

/**
 * #117's warning in place of the rollback-ready line, and of the Validate
 * stakes clause, on evidence that revision `n` isn't rollback-ready. Each
 * names the fix: `photos verify` says what fails and what to do about it.
 */
export function rollbackWarning(n: number, reason: Extract<RollbackReadiness, { state: 'failed' }>['reason']): string {
    switch (reason) {
        case 'last-verify':
            return `Revision ${n} failed its last check, so it isn't rollback-ready. Run \`photos verify\` to see what to fix.`;
        case 'live-check':
            return `Revision ${n} fails the checks a restore runs, so it isn't rollback-ready. Run \`photos verify\` to see what to fix.`;
        case 'record-damaged':
            return `Revision ${n} isn't rollback-ready: the record of its last check can't be read. Run \`photos verify\` in the watcher's container to write it again.`;
        case 'chain':
            return `Revision ${n} isn't rollback-ready: the activation records don't show it going live. Run \`photos verify\` to check the active pointer, or restore a revision from History, below.`;
    }
}

/** The Validate answer's last clause about revision `n`, with its leading space, or nothing when the page can't say. */
export function rollbackStakes(n: number, ready: RollbackReadiness): string {
    if (ready.state === 'failed') return ` ${rollbackWarning(n, ready.reason)}`;
    return ready.state === 'unknown' ? '' : ` You can go back to revision ${n} afterwards.`;
}

/**
 * The rollback line: while a draft is pending, the active revision (approved
 * line), gated by `ready` (#117, AC 14): the line while the live checks pass
 * and no `photos verify` has failed it, a warning that names the fix on any
 * evidence of a problem. Otherwise the activation before the active one,
 * restored from History below (#15), which the gate doesn't cover.
 */
function rollbackLine(pending: boolean, active: RevisionFacts, previous: RevisionFacts | null, ready: RollbackReadiness = { state: 'live-ok' }): Pick<DisplayFacts['panel'], 'rollback' | 'rollbackTone'> {
    if (!pending) return { rollback: previous ? `Revision ${previous.number} is kept. Restore it from History, below.` : null };
    if (ready.state === 'failed') return { rollback: rollbackWarning(active.number, ready.reason), rollbackTone: 'alert' };
    return { rollback: ready.state === 'unknown' ? null : `Revision ${active.number} stays live until you publish, and you can go back to it afterwards.` };
}

/** The series page's cover (components/series/returnPosition.ts's COVER_ID), which the live site's panel opens on: the photograph, not the words above it. */
const LIVE_SCROLL_TO = 'series-cover';

const PREVIEW_PANEL_TITLE = 'Visitor preview';

/**
 * The page's facts after `answer` (null for a fresh load). Every number comes
 * from the page or the answer, and an answer that moved the pointer carries
 * the new one, so the page never shows a number it no longer believes.
 */
export function displayFacts(view: ScreenView, answer: Answer | null, previewHref: string | null, baseMoved: RevisionFacts | null = null): DisplayFacts {
    const n = view.draftNumber;
    const fresh = answer && (answer.kind === 'blocked' || answer.kind === 'blocked-at-publish') ? answer : null;
    // A passing Validate is the gate's word: no row blocks then, whatever the page predicted on load.
    const cleared = (ledger: Ledger): Ledger => ({ ...ledger, authored: ledger.authored.map((row) => ({ ...row, blocks: false })), derived: ledger.derived.map((row) => ({ ...row, blocks: false })) });
    const ledger = fresh?.ledger ?? (answer?.kind === 'valid' ? cleared(view.ledger) : view.ledger);
    const blockers = fresh?.blockers ?? (answer?.kind === 'valid' ? [] : view.blockers);
    // A warning never blocks: the latest check's, when it carries them, else what the last check of this draft found.
    const warnings = (fresh ?? (answer?.kind === 'valid' ? answer : null))?.warnings ?? view.warnings ?? [];
    const draftGroups = { authored: 'Your changes', derived: 'Automatic changes' };
    const liveGroups = { authored: 'Your changes', derived: 'Automatic changes' };
    const draftLabels = { before: 'Published', after: 'This draft' };
    const liveLabels = { before: 'Before', after: 'Now live' };
    const hashes = (live: RevisionFacts, draft: boolean) => (draft ? `Draft ${view.draftHash} · Live ${live.hash}` : `Live ${live.hash}`);

    if (view.kind !== 'ledger') {
        const stopped = view.unfinished && (view.unfinished === 'rollback' ? 'restore' : 'publish');
        return {
            mode: 'nothing',
            heading: stopped ? `Finish the ${stopped}` : 'Nothing to publish',
            ...(stopped ? { countLine: `Revision ${view.active.number} is live, but the ${stopped} didn't finish.`, countAlert: true } : {}),
            lead: stopped
                ? `Visitors already see revision ${view.active.number}. Your draft and History still have to catch up, and any changes you have waiting show here once they do.`
                : view.kind === 'nothing'
                ? `The working catalog matches revision ${view.active.number}, which is live. New photographs reach this screen once you approve them into a published series.`
                : 'No visitor-visible changes. Edits to hidden or draft series stay saved and publish when the series becomes visible.',
            ...(stopped || !view.keptBack?.length ? {} : { keptBack: view.keptBack }),
            revision: { current: `Current public revision ${view.active.number}`, hashes: hashes(view.active, false) },
            ledgerHeading: '',
            groups: liveGroups,
            compareLabels: liveLabels,
            publishedLabels: true,
            showFixes: false,
            panel: {
                title: 'Live site',
                link: { label: 'Open the site', href: '/' },
                marker: `Live, revision ${view.active.number}`,
                frameTitle: `The live site, revision ${view.active.number}`,
                frameSrc: view.panel.liveSrc,
                scrollToId: LIVE_SCROLL_TO,
                count: view.panel.count,
                copyLine: 'What visitors see now.',
                ...rollbackLine(false, view.active, view.previous),
            },
            bar: null,
            ledger,
            blockers: [],
            warnings: [],
            validated: false,
        };
    }

    // `alert`: a publish that failed after the switch. Its Publish is the way to finish, so it holds the validation it ran on.
    const live = (current: RevisionFacts, previous: RevisionFacts | null, ledgerHeading: string, bar: DisplayFacts['bar'], alert = false): DisplayFacts => ({
        mode: 'live',
        heading: `Revision ${current.number} is live`,
        countLine: alert ? FAILED_MOVED_COUNT : countLine(ledger, 0, true),
        ...(alert ? { countAlert: true } : {}),
        revision: { current: `Current public revision ${current.number}`, hashes: hashes(current, false) },
        ledgerHeading,
        groups: liveGroups,
        compareLabels: liveLabels,
        publishedLabels: true,
        showFixes: false,
        panel: {
            title: 'Live site',
            link: null,
            marker: `Live, revision ${current.number}`,
            frameTitle: `The live site, revision ${current.number}`,
            frameSrc: view.panel.liveSrc,
            scrollToId: view.panel.scrollToId ?? LIVE_SCROLL_TO,
            count: view.panel.count.replace(/, was \d+$/, ''),
            copyLine: 'What visitors see now.',
            ...rollbackLine(false, current, previous),
        },
        bar,
        ledger,
        blockers: [],
        warnings: [],
        validated: alert,
    });

    if (answer?.kind === 'published') return live(answer.live, answer.previous, `Published in revision ${answer.live.number}`, null);
    if (answer?.kind === 'already-live') return live(answer.live, answer.previous, `Live in revision ${answer.live.number}`, null);
    if (answer?.kind === 'failed' && answer.live !== null) {
        return live(answer.live, answer.previous, `Live in revision ${answer.live.number}`, {
            validate: 'hidden',
            publish: 'available',
            reason: `Visitors already see revision ${answer.live.number}. Publishing again finishes the switch.`,
            loadUpdated: false,
        }, true);
    }

    // #198: the watch found another revision live after the page loaded. An answer that says more about it reads first.
    const moved = baseMoved && answer?.kind !== 'changed' && answer?.kind !== 'someone-published' ? baseMoved : null;
    if (answer?.kind === 'changed' || answer?.kind === 'someone-published' || moved) {
        const pointer = answer?.kind === 'someone-published' ? answer.live : moved ?? view.active;
        const previous = answer?.kind === 'someone-published' ? answer.previous : null;
        return {
            mode: 'out-of-date',
            heading: 'Preview your draft',
            countLine: OUT_OF_DATE_COUNT,
            revision: { current: `Current public revision ${pointer.number}`, hashes: hashes(pointer, false) },
            ledgerHeading: 'What changes, out of date',
            outOfDate: moved
                ? `Base moved. Revision ${moved.number} went live after this page loaded, so this compares the draft against revision ${view.active.number}.`
                : `This compares the draft this page loaded against revision ${view.active.number}.`,
            groups: draftGroups,
            compareLabels: draftLabels,
            publishedLabels: false,
            showFixes: false,
            panel: {
                title: PREVIEW_PANEL_TITLE,
                link: null,
                marker: 'Preview · not public',
                frameTitle: 'Visitor preview of the draft catalog',
                frameSrc: null,
                frameNote: 'Load the latest changes to preview the new draft.',
                ...(answer?.kind === 'someone-published' ? rollbackLine(false, pointer, previous) : moved ? rollbackLine(false, pointer, null) : rollbackLine(true, view.active, null, view.rollbackReady)),
            },
            bar: { validate: 'hidden', publish: 'hidden', loadUpdated: true },
            ledger,
            blockers: [],
            warnings: [],
            validated: false,
        };
    }

    // A draft is pending: Unvalidated to Failed with the pointer unmoved.
    // A busy or failed Publish leaves the validation it ran on standing, so Publish itself is the retry. A busy or failed Validate doesn't.
    const validated = answer?.kind === 'valid' || (answer?.kind === 'busy' && answer.retry === 'publish') || (answer?.kind === 'failed' && answer.live === null && answer.retry === 'publish');
    const blocking = fresh ? blockers.length : blockingRows(ledger) + blockers.filter((blocker) => blocker.rowId === null).length;
    let reason: string | undefined;
    if (fresh) reason = blockers.length === 1 ? 'Fix the change above, then check it again.' : 'Fix the changes above, then check it again.';
    else if (answer?.kind === 'not-validated') reason = 'Check it first. Publish unlocks after the check.';
    else if (!validated) reason = blocking > 0 ? `${blocking === 1 ? '1 change blocks' : `${blocking} changes block`} publishing. ${blocking === 1 ? 'Fix it' : 'Fix them'}, then check it.` : 'Publish unlocks after the check, which makes nothing public.';
    return {
        mode: 'draft',
        heading: `Review revision ${n}`,
        lead: DRAFT_LEAD,
        countLine: countLine(ledger, blocking),
        revision: { current: `Current public revision ${view.active.number}`, hashes: hashes(view.active, true) },
        ledgerHeading: 'What changes',
        groups: draftGroups,
        compareLabels: draftLabels,
        publishedLabels: false,
        showFixes: true,
        panel: {
            title: PREVIEW_PANEL_TITLE,
            link: previewHref ? { label: 'Open full preview', href: previewHref } : null,
            marker: 'Preview · not public',
            frameTitle: 'Visitor preview of the draft catalog',
            // No "can't be previewed" state: the page and the frame compile the same candidate, so the page can't render while the frame fails to.
            frameSrc: view.panel.draftSrc,
            ...(view.panel.scrollToId ? { scrollToId: view.panel.scrollToId } : {}),
            count: view.panel.count,
            copyLine: view.panel.copyLine,
            ...rollbackLine(true, view.active, null, view.rollbackReady),
        },
        bar: { validate: 'available', publish: validated ? 'available' : 'unavailable', ...(reason ? { reason } : {}), loadUpdated: false },
        ledger,
        blockers,
        warnings,
        validated,
    };
}

/** The result's heading and text for an answer (the approved lines where the spec keeps them). */
export function resultCopy(answer: Answer, view: ScreenView, timeZone = 'UTC'): { tone: 'done' | 'change' | 'alert'; heading: string; body: string[] } | null {
    const n = view.draftNumber;
    switch (answer.kind) {
        case 'blocked':
            return { tone: 'alert', heading: 'Publication blocked', body: [answer.lead, ...warningsLine(answer.warnings)] };
        case 'blocked-at-publish':
            return { tone: 'alert', heading: 'Nothing was published', body: [answer.lead, ...warningsLine(answer.warnings)] };
        case 'valid':
            return { tone: 'done', heading: 'Ready to publish', body: ['Every check passed. Checking made nothing public.', answer.stakes, ...warningsLine(answer.warnings)] };
        case 'published':
            // The owner's words (v1.2.1), in place of the mockup's "published atomically" and its ETag line.
            return { tone: 'done', heading: `Revision ${answer.live.number} is live`, body: ['Visitors get it on their next page load.'] };
        case 'already-live':
            return { tone: 'done', heading: `Revision ${answer.live.number} is already live`, body: [`${publisherLine(answer.by, timeZone, false)} Nothing more to publish, and nothing new was written.`] };
        case 'changed':
            return { tone: 'change', heading: 'The working catalog changed', body: [answer.body] };
        case 'someone-published':
            return { tone: 'change', heading: someoneHeading(answer.live, answer.by), body: [`${publisherLine(answer.by, timeZone, true)} Nothing was published from here.`] };
        case 'busy': {
            const since = answer.since ? `It started at ${timeOf(answer.since, timeZone)}. ` : '';
            const again = answer.retry === 'validate' ? 'Check it again when it finishes.' : 'Publish again when it finishes.';
            const heading = answer.lock === 'catalog' ? 'Another publish or restore is running' : 'Another change to the working catalog is being saved';
            return { tone: 'change', heading, body: [`${since}Nothing changed here. ${again}`] };
        }
        case 'failed':
            return { tone: 'alert', heading: answer.heading, body: [answer.body] };
        case 'not-validated':
            return { tone: 'change', heading: `Revision ${n} isn't checked yet`, body: ['Nothing was published. Check it first; Publish unlocks after the check.'] };
        default:
            return null;
    }
}

/** The heading for a revision another process or page made live: a rollback, this screen elsewhere, or the command line. */
function someoneHeading(live: RevisionFacts, by: Publisher | null): string {
    if (by?.kind === 'rollback') return `Revision ${live.number} is live again`;
    if (by?.actor === WEB_ACTOR) return `Revision ${live.number} went live from another page`;
    return `Revision ${live.number} went live from the command line`;
}
