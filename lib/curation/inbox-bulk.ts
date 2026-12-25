import { REVISION_ID_RE, SERIES_ID_RE } from '../catalog/schema';
import { readAuthoredRecord } from '../catalog/working-layer';
import { readRegistry } from '../identity/registry';
import { dataRootStatus } from '../storage/config';
import { byCapture } from './capture-order';
import { printable } from './commands';
import { EVENT_ID_RE, type CurationEvent } from './events';
import { runInboxAction } from './inbox-form';
import { BULK_KINDS, DONE_ANSWER, type BulkKind, type BulkResult, type InboxBulkState } from './inbox-view';
import { BULK_DEFER_TYPES, INBOX_PAGE_SIZE } from './inbox-list';
import { readEvent } from './repository';

/**
 * #14 (A8): the Inbox list's bulk actions, Decide later (the mockup's "Leave
 * in draft"), Leave unassigned and Put in series, on the rows the curator checked. Each row
 * sends its own item and the version the page showed (`items`, as
 * `evt_…:<version>`), and the form the active revision, so each item is
 * checked under the lock against what the curator saw, as a single action is.
 * The server is the gate: each item runs through runInboxAction(), one after
 * another, and one that moved, or that its writer refuses, is left as it is
 * while the rest go through. app/curation/inbox/actions.ts calls this only
 * after requireCurator() lets the request in.
 *
 * - Decide later is the page's own defer: #17's leaveInDraft(), and only for
 *   a new photograph or a file the watcher couldn't process (A8 review S1).
 *   Any other type is refused here, item by item: what Decide later does to
 *   a replacement's draft or the library is decided on that item alone.
 * - Leave unassigned approves a new photograph into the draft with no series
 *   (14-1's approve, with `keepPlaced`, so a photograph a series holds is
 *   refused), keeping any description saved on the item. An item with a
 *   series saved on it is refused under the lock (`keepSavedSeries`, S2).
 * - Put in series approves each one into the one series the form names, as its
 *   own form does with no position picked: where its capture date puts it when
 *   that series was suggested, else at the end, one after another in the order
 *   they were taken (lib/curation/capture-order.ts). An item
 *   with another series saved on it, or that another series holds, is refused.
 * - Leave out on purpose, and List again, mark an approved photograph in no
 *   series and take the mark off (leave-out.ts). Any other is refused.
 *
 * An item that went through with an answer of its own, such as an approval
 * that says publishing waits for a description, is marked `note`, so the page
 * lists it.
 */

/** What bulk Decide later answers for a type it doesn't take (A8 review S1). */
export const DEFER_TYPE_REFUSAL = "Decide later on selected takes new photographs and files the watcher couldn't process. Open this item to decide it on its own. Nothing was saved.";

/** As many as one page of the list shows, which is all a curator can check at once. */
export const MAX_BULK_ITEMS = INBOX_PAGE_SIZE;

const ENTRY_RE = /^(evt_[0-9a-f]{24}):([1-9]\d{0,9})$/;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

let serial = 0;

/**
 * What the whole action says, by how many went through. What was left alone is the error summary's alone (N1), and
 * each item's own answer is in `results`.
 */
function headline(kind: BulkKind, done: number, total: number, into: string): string {
    if (kind === 'defer') {
        if (done === 0) return 'Nothing was left for later.';
        return `Left ${done === total ? plural(done, 'item', 'items') : `${done} of ${plural(total, 'item', 'items')}`} for later.`;
    }
    if (kind === 'leaveOut' || kind === 'listAgain') {
        if (done === 0) return 'Nothing changed.';
        const count = done === total ? plural(done, 'photograph', 'photographs') : `${done} of ${plural(total, 'photograph', 'photographs')}`;
        return kind === 'leaveOut' ? `Left ${count} out on purpose. The Status filter lists ${done === 1 ? 'it' : 'them'} under Left out on purpose.` : `Put ${count} back in Approved, in no series.`;
    }
    if (done === 0) return 'Nothing was approved.';
    const count = done === total ? plural(done, 'new photograph', 'new photographs') : `${done} of ${plural(total, 'new photograph', 'new photographs')}`;
    return `Approved ${count} ${into}. Nothing is published until you publish.`;
}

/** The answer an item gets when nothing more needs saying; any other done answer is a note (S1). */
const PLAIN: Record<BulkKind, string> = { defer: DONE_ANSWER.defer, unassigned: DONE_ANSWER.approve, series: DONE_ANSWER.approve, leaveOut: DONE_ANSWER.leaveOut, listAgain: DONE_ANSWER.listAgain };

/** The items in the order they were taken, which is the order they go into the series. One that can't be read goes last, for its writer to refuse. */
async function asTaken<T extends { eventId: string }>(root: string, items: readonly T[]): Promise<T[]> {
    const registry = await readRegistry(root).catch(() => null);
    const events = new Map(await Promise.all(items.map(async ({ eventId }) => [eventId, await readEvent(root, eventId).catch(() => null)] as const)));
    const capture = byCapture(registry);
    return [...items].sort((a, b) => {
        const [first, second]: (CurationEvent | null | undefined)[] = [events.get(a.eventId), events.get(b.eventId)];
        return first && second ? capture(first, second) : Number(!first) - Number(!second);
    });
}

/** Run one bulk action from its form. Never throws for anything the form or the data holds. */
export async function runInboxBulk(kind: BulkKind, form: unknown, options: Parameters<typeof runInboxAction>[2] = {}): Promise<InboxBulkState> {
    serial += 1;
    const safeKind: BulkKind = BULK_KINDS.find((one) => one === kind) ?? 'defer';
    const approves = kind === 'unassigned' || kind === 'series';
    const refuse = (message: string, field: 'items' | 'series' = 'items'): InboxBulkState => ({ status: 'invalid', kind: safeKind, message, field, results: [], serial });
    if (kind !== safeKind) return refuse('That bulk action is not one the inbox offers. Refresh the inbox. Nothing was saved.');
    if (!(form instanceof FormData)) return refuse('The form was empty. Refresh the inbox. Nothing was saved.');
    const base = form.get('base');
    if (typeof base !== 'string' || (base !== 'none' && !REVISION_ID_RE.test(base))) return refuse("The form carries no active revision. Refresh the inbox. Nothing was saved.");
    const entries = form.getAll('items');
    if (entries.length === 0) return refuse('Select at least one item first. Nothing was saved.');
    if (entries.length > MAX_BULK_ITEMS) return refuse(`A bulk action takes at most ${MAX_BULK_ITEMS} items, one page of the list. Nothing was saved.`);
    const items: { eventId: string; version: string }[] = [];
    for (const entry of entries) {
        const match = typeof entry === 'string' ? ENTRY_RE.exec(entry) : null;
        if (match === null || !EVENT_ID_RE.test(match[1])) return refuse('A selected item carries no item or version the inbox can read. Refresh the inbox. Nothing was saved.');
        if (items.some((item) => item.eventId === match[1])) return refuse('An item is selected more than once. Refresh the inbox. Nothing was saved.');
        items.push({ eventId: match[1], version: match[2] });
    }
    const results: BulkResult[] = [];
    const root = dataRootStatus().root;
    let into = 'with no series, in the draft';
    let series = 'unassigned';
    if (kind === 'series') {
        // The series is the whole selection's choice, so one that isn't there refuses it whole, once.
        const wanted = form.get('series');
        if (typeof wanted !== 'string' || !SERIES_ID_RE.test(wanted)) return refuse('Choose a series first. Nothing was saved.', 'series');
        const record = root === null ? null : await readAuthoredRecord(root, 'series', wanted).catch(() => null);
        if (record === null) return refuse("That series isn't in the draft any more, or can't be read. Refresh the inbox. Nothing was saved.", 'series');
        series = wanted;
        into = `into ${printable(record.title.trim()) || 'the series'}, in the draft`;
    }
    /** Rows that are no new photograph, which an approval leaves as they are and its headline doesn't count (gc-10). */
    let others = 0;
    for (const { eventId, version } of kind === 'series' && root !== null ? await asTaken(root, items) : items) {
        // A type never changes, so this read needs no lock: a moved item is still the writer's to call stale.
        const type = root === null ? null : await readEvent(root, eventId).then((event) => event?.type ?? null, () => null);
        if (kind === 'defer' && type !== null && !BULK_DEFER_TYPES.has(type)) {
            results.push({ eventId, status: 'refused', message: DEFER_TYPE_REFUSAL });
            continue;
        }
        if (approves && type !== null && type !== 'new') others += 1;
        const single = new FormData();
        single.set('eventId', eventId);
        single.set('version', version);
        single.set('base', base);
        if (approves) {
            // As the item's own form sends an approval, with nothing typed and no position picked: what's saved stays.
            single.set('series', series);
            single.set('decorative', 'off');
        }
        const answer = await runInboxAction(approves ? 'approve' : kind, single, { ...options, ...(approves ? { keepSavedSeries: true } : {}) });
        if (answer.status === 'idle') results.push({ eventId, status: 'failed', message: "The inbox couldn't finish that. Nothing was saved." });
        else results.push({ eventId, status: answer.status, message: answer.message, ...(answer.status === 'done' && answer.message !== PLAIN[kind] ? { note: true } : {}) });
    }
    const done = results.filter((result) => result.status === 'done').length;
    return { status: done === results.length ? 'done' : done === 0 ? 'refused' : 'partial', kind, message: headline(kind, done, results.length - others, into), results, serial };
}
