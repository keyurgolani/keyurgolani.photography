/**
 * What the Inbox keeps across its own page loads, in this tab's
 * sessionStorage, so moving between items stays where the curator is
 * (owner, 2026-10-25):
 * - the row a phone left the list from, and how far down the list was, so
 *   "Back to inbox" and the browser's Back return there with that row focused;
 * - how far down a wide screen's list was, which scrolls on its own there
 *   (#145), so opening another item leaves the list where it was;
 * - the answer to an approval or Decide later, carried to the next item it
 *   opens, so the page can say what happened once it's there;
 * - the series the last approval put a photograph in, so the next one can go
 *   there too on one press;
 * - the rows ticked for a bulk action, each at the version it was ticked at,
 *   until that action is done with them;
 * - what was typed on an item or a series and not saved yet, so opening
 *   another page loses none of it. It goes once it's saved or approved, and at
 *   sign-out; Decide later, Dismiss, Retry and Reopen keep it.
 * Nothing in it is sent anywhere. What's read back is checked before use,
 * since anything in the tab could have written it.
 */

const RETURN_KEY = 'curation-inbox:return';
const ARRIVAL_KEY = 'curation-inbox:arrival';
const LIST_PLACE_KEY = 'curation-inbox:list-place';
const SERIES_KEY = 'curation-inbox:last-series';
const PICKS_KEY = 'curation-inbox:picks';
const DRAFT_PREFIX = 'curation-draft:';
/** An arrival older than this is left over from an earlier visit, not the page that set it. */
const ARRIVAL_MS = 30_000;
const EVENT_ID = /^evt_[0-9a-f]{24}$/;
/** Longer than any field takes, so nothing typed is cut, and what's read back still has a bound. */
const DRAFT_MAX = 50_000;

export interface ListReturn {
    /** The row's event ID. */
    id: string;
    scrollY: number;
}

export interface Arrival {
    /** The item it opens, or null for the empty state. */
    to: string | null;
    /** The item just decided, and its file name, for "Open … again". */
    from: string;
    fromName: string;
    /** The action's own answer. */
    message: string;
    /** It approved the photograph into no series, so the way back to it is to put it in one. */
    noSeries?: boolean;
    at: number;
}

/** Where the page goes next. A seam, so the tests can see where without leaving the page. */
export const navigation = {
    replace(url: string): void {
        window.location.replace(url);
    },
    /** The same without loading a page, while the Inbox's page is there to do it (InPage.tsx): the item on screen stays until the next one is ready. */
    within: null as ((url: string) => void) | null,
};

function read(key: string): unknown {
    try {
        const raw = window.sessionStorage.getItem(key);
        return raw === null ? null : JSON.parse(raw);
    } catch {
        return null;
    }
}

function write(key: string, value: unknown): boolean {
    try {
        window.sessionStorage.setItem(key, JSON.stringify(value));
        return true;
    } catch {
        // Storage can be full or off. The page still works; it just doesn't return to the row.
        return false;
    }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

export function rememberRow(id: string, scrollY: number): void {
    if (EVENT_ID.test(id)) write(RETURN_KEY, { id, scrollY: Math.max(0, Math.round(scrollY)) });
}

export function rememberedRow(): ListReturn | null {
    const value = read(RETURN_KEY);
    if (!isObject(value) || typeof value.id !== 'string' || !EVENT_ID.test(value.id) || typeof value.scrollY !== 'number' || !Number.isFinite(value.scrollY)) return null;
    return { id: value.id, scrollY: Math.max(0, value.scrollY) };
}

export function rememberListPlace(scrollTop: number): void {
    write(LIST_PLACE_KEY, Math.max(0, Math.round(scrollTop)));
}

export function listPlace(): number | null {
    const value = read(LIST_PLACE_KEY);
    return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : null;
}

export function rememberSeries(id: string): void {
    write(SERIES_KEY, id);
}

/** The series the last approval in this tab named. The page offers it only while it's one of its own. */
export function lastSeries(): string | null {
    const value = read(SERIES_KEY);
    return typeof value === 'string' ? value : null;
}

/** The rows ticked, each as its checkbox's value, `<item>:<version>`, so an item that changed since isn't ticked any more. */
export function rememberedPicks(): string[] {
    const value = read(PICKS_KEY);
    return Array.isArray(value) ? value.filter((pick): pick is string => typeof pick === 'string') : [];
}

export function rememberPick(pick: string, ticked: boolean): void {
    // An item is ticked at one version, so a tick at an older one goes too.
    const id = pick.split(':')[0];
    write(PICKS_KEY, [...rememberedPicks().filter((entry) => entry.split(':')[0] !== id), ...(ticked ? [pick] : [])]);
}

export function forgetPicks(picks: readonly string[]): void {
    const left = rememberedPicks().filter((entry) => !picks.includes(entry));
    if (left.length > 0) {
        write(PICKS_KEY, left);
        return;
    }
    try {
        window.sessionStorage.removeItem(PICKS_KEY);
    } catch {
        // As write().
    }
}

/** The list's filters and page in this tab's URL (#14, A8), so moving on keeps the list as the curator left it. */
function listQuery(): string {
    if (typeof window === 'undefined') return '';
    const from = new URLSearchParams(window.location.search);
    const kept = new URLSearchParams();
    for (const [name, pattern] of [['status', /^[a-z-]{1,40}$/], ['type', /^[a-z-]{1,40}$/], ['page', /^[1-9]\d{0,3}$/]] as const) {
        const value = from.get(name);
        if (value !== null && pattern.test(value)) kept.set(name, value);
    }
    const text = kept.toString();
    return text ? `${text}&` : '';
}

/** The URL that opens an item, the same one every row links to, with the list's filters kept. */
export const itemUrl = (id: string) => `/curation/inbox?${listQuery()}item=${id}#item`;

/**
 * Open the item an approval or Decide later leads to, or the empty inbox,
 * carrying the answer along. It replaces the history entry, so Back from the
 * next item goes to the list, not to the item just decided. The row the
 * list returns to becomes the one opened.
 */
export function moveOn(arrival: Omit<Arrival, 'at'>): void {
    write(ARRIVAL_KEY, { ...arrival, at: Date.now() });
    if (arrival.to !== null) {
        const row = rememberedRow();
        rememberRow(arrival.to, row?.scrollY ?? 0);
    }
    // The empty inbox is the list again, which starts as a page of its own does.
    if (arrival.to === null) navigation.replace(`/curation/inbox${listQuery() ? `?${listQuery().slice(0, -1)}` : ''}`);
    else (navigation.within ?? navigation.replace)(itemUrl(arrival.to));
}

/** The arrival meant for this page (`to`, the item it shows, or null for none), once: reading it clears it. */
export function takeArrival(to: string | null): Arrival | null {
    const value = read(ARRIVAL_KEY);
    if (!isObject(value)) return null;
    const ok =
        (value.to === null || (typeof value.to === 'string' && EVENT_ID.test(value.to))) &&
        typeof value.from === 'string' &&
        EVENT_ID.test(value.from) &&
        typeof value.fromName === 'string' &&
        typeof value.message === 'string' &&
        typeof value.at === 'number';
    if (!ok || value.to !== to) return null;
    try {
        window.sessionStorage.removeItem(ARRIVAL_KEY);
    } catch {
        // As write().
    }
    const at = value.at as number;
    if (Date.now() - at > ARRIVAL_MS || at > Date.now() + 1_000) return null;
    return { to, from: value.from as string, fromName: (value.fromName as string).slice(0, 300), message: (value.message as string).slice(0, 1_000), ...(value.noSeries === true ? { noSeries: true } : {}), at };
}

/**
 * What was typed on the record `id` and not saved yet. `basis` is what the form opened on, an item's version or a
 * series' stored text: a draft is only ever put back over the same, so old typing never covers something newer.
 * False when the browser wouldn't keep it.
 */
export function rememberDraft(id: string, basis: string, fields: Record<string, string>): boolean {
    return write(DRAFT_PREFIX + id, { basis, fields });
}

export function forgetDraft(id: string): void {
    try {
        window.sessionStorage.removeItem(DRAFT_PREFIX + id);
    } catch {
        // As write().
    }
}

/** The draft kept for `id` on this `basis`, or null. One kept on another basis is out of date, so it's never put back. */
export function rememberedDraft(id: string, basis: string): Record<string, string> | null {
    const value = read(DRAFT_PREFIX + id);
    if (!isObject(value) || value.basis !== basis || !isObject(value.fields)) return null;
    return Object.values(value.fields).every((field) => typeof field === 'string' && field.length <= DRAFT_MAX) ? (value.fields as Record<string, string>) : null;
}

/** The key starts as a draft's does, so sign-out clears it with them. */
const olderKey = (id: string, name: string) => `${DRAFT_PREFIX}older:${name}:${id}`;

/**
 * Words typed in the field `name` of the record `id` before it changed, and never saved, oldest first: for the form to
 * offer above the field, and never to put back by itself. setAside() puts them here.
 */
export function olderWords(id: string, name: string): string[] {
    const value = read(olderKey(id, name));
    return Array.isArray(value) ? value.filter((text): text is string => typeof text === 'string' && text !== '' && text.length <= DRAFT_MAX) : [];
}

/** False when the browser wouldn't keep them. */
export function keepOlderWords(id: string, name: string, text: string): boolean {
    const list = olderWords(id, name);
    return list.includes(text) || write(olderKey(id, name), [...list, text]);
}

export function dropOlderWords(id: string, name: string, text: string): void {
    const left = olderWords(id, name).filter((entry) => entry !== text);
    if (left.length > 0) write(olderKey(id, name), left);
    else forgetDraft(`older:${name}:${id}`);
}

const discardedKey = (id: string, name: string) => `${DRAFT_PREFIX}discarded:${name}:${id}`;

/** Words saved on the item that this tab was told to discard: only an approval takes them off the item, so they'd be offered on each visit. */
export const discardSaved = (id: string, name: string, text: string): boolean => write(discardedKey(id, name), text);
export const isDiscarded = (id: string, name: string, text: string): boolean => read(discardedKey(id, name)) === text;

/**
 * A draft kept on another basis than the form opens on, moved to a list of its own for each of its text fields `names`,
 * so typing something new there, or saving, takes none of it away.
 */
export function setAside(id: string, basis: string, names: readonly string[]): void {
    const value = read(DRAFT_PREFIX + id);
    if (!isObject(value) || typeof value.basis !== 'string' || value.basis === basis) return;
    const fields = rememberedDraft(id, value.basis) ?? {};
    const texts = names.map((name) => [name, fields[name]?.trim() ?? ''] as const).filter(([, text]) => text !== '');
    // Forgotten only once the browser has all of them in their lists.
    if (texts.every(([name, text]) => keepOlderWords(id, name, text))) forgetDraft(id);
}

/** Whether this tab holds something typed or chosen on an item and not saved, on whichever version. */
export const holdsDraft = (id: string): boolean => read(DRAFT_PREFIX + id) !== null || olderWords(id, 'description').length > 0 || olderWords(id, 'title').length > 0;

/** What this tab's draft of an item holds, on whichever version: its words, by field, and whether a series or a position was picked. Null for none. */
export function draftOf(id: string): { title: string; description: string; picked: boolean } | null {
    const value = read(DRAFT_PREFIX + id);
    if (!isObject(value) || typeof value.basis !== 'string') return null;
    const fields = rememberedDraft(id, value.basis);
    return fields && { title: fields.title ?? '', description: fields.description ?? '', picked: fields.series !== undefined || fields.placement !== undefined };
}

/** Whether this tab holds words typed on an item and not saved, other than the ones it has now (`stored`). */
export function holdsWords(id: string, stored: { title: string; description: string }): boolean {
    const draft = draftOf(id);
    return (['title', 'description'] as const).some((name) => [draft?.[name].trim() ?? '', ...olderWords(id, name)].some((text) => text !== '' && text !== stored[name]));
}

const decorativeKey = (id: string) => `${DRAFT_PREFIX}decorative:${id}`;

/** The description a photograph saved as decorative had, which nothing stores, or null to let it go: unticking the box puts it back. */
export function keepUnderDecorative(id: string, text: string | null): void {
    if (text === null) forgetDraft(`decorative:${id}`);
    else if (text.trim() !== '') write(decorativeKey(id), text);
}

export function underDecorative(id: string): string {
    const value = read(decorativeKey(id));
    return typeof value === 'string' && value.length <= DRAFT_MAX ? value : '';
}

/** What an item's form opened on: its version, and the description and the title stored for it, which can change on their own. */
export const itemBasis = (version: number, saved: unknown, title: unknown = ''): string => JSON.stringify([version, saved ?? null, ...(title === '' ? [] : [title])]);

/** An action that saves none of the item's fields, as Decide later or Reopen, moves its draft on to the version it made. */
export function carryDraft(id: string, from: number, to: number): void {
    const value = read(DRAFT_PREFIX + id);
    if (!isObject(value) || typeof value.basis !== 'string') return;
    try {
        const [version, saved, title] = JSON.parse(value.basis) as unknown[];
        if (version !== from) return;
        const basis = itemBasis(to, saved, title);
        const fields = rememberedDraft(id, value.basis);
        if (fields) rememberDraft(id, basis, fields);
    } catch {
        // Not an item's draft.
    }
}

/** Where New series keeps what its last press was sent as: nothing the curator typed. */
export const NEW_SERIES_KEY = 'new-series:key';

/** The same for New series… in the Inbox's lists (newSeries.ts), whose press is another form's. */
export const INBOX_SERIES_KEY = 'new-series:inbox-key';

/** Whether this tab holds anything typed or chosen and not saved, which signing out would clear. */
export function holdsDrafts(): boolean {
    try {
        return Object.keys(window.sessionStorage).some((key) => key.startsWith(DRAFT_PREFIX) && key !== DRAFT_PREFIX + NEW_SERIES_KEY && key !== DRAFT_PREFIX + INBOX_SERIES_KEY);
    } catch {
        return false;
    }
}

/** At sign-out, every draft this tab holds, and the rows ticked. */
export function forgetDrafts(): void {
    forgetPicks(rememberedPicks());
    try {
        for (const key of Object.keys(window.sessionStorage)) if (key.startsWith(DRAFT_PREFIX)) window.sessionStorage.removeItem(key);
    } catch {
        // As write().
    }
}
