import type { InboxWatcher, ReadyInboxSummary } from './inbox-view';

/**
 * #14: the Inbox's poll. While the page is open it reads
 * /api/curation/inbox/summary every 60 s and when the tab comes back, and the
 * page's one polite region says what changed since it loaded: new items that
 * need judgment, the watcher stopping or coming back, the browser going
 * offline or coming back. The open item changing is flagged for its own
 * `role="alert"`, never the polite line. The Publish screen's watch is the
 * model; this one reads a route, not a server action, and adds the offline
 * state. Client-safe and pure apart from the timers and the fetch it's given,
 * so the bounds are tested here:
 *
 * - one check at a time: the next is scheduled only after an answer, and a
 *   wake while one is in flight does nothing;
 * - nothing while the tab is hidden or the browser says it's offline; when
 *   the tab comes back, one check, unless one ran in the last 15 s; when the
 *   browser is online again, one check at once, or 2 s after the last check
 *   started if that was more recent, and if a check is out or the tab is
 *   hidden then, once that's over, so the offline state clears as soon as one
 *   gets through; going online never restarts a watch whose session ended;
 * - errors back off, doubling up to 10 minutes, and five in a row stop it. A
 *   check that can't reach the server is the offline state; resume(), when
 *   the browser is online again, starts over;
 * - it stops for good after 120 checks (about two hours), and quietly, with
 *   nothing said, once the server says the session is gone.
 */

export const INBOX_WATCH_INTERVAL_MS = 60_000;
export const INBOX_WATCH_MIN_GAP_MS = 15_000;
/** The least time between checks when the browser comes back online, so flapping on and offline is no request storm. */
export const INBOX_WATCH_ONLINE_GAP_MS = 2_000;
export const INBOX_WATCH_MAX_CHECKS = 120;
export const INBOX_WATCH_MAX_ERRORS = 5;
const MAX_BACKOFF_MS = 10 * 60_000;

export const SUMMARY_PATH = '/api/curation/inbox/summary';

/** The window event the open item listens for (ItemActions), once the poll sees it changed since the page loaded. */
export const ITEM_CHANGED_EVENT = 'curation-inbox:item-changed';

/** `rebased`: the server refused the cursor the poll sent, so this answer counts from its own cursor instead. */
export type InboxWatchAnswer = { kind: 'summary'; summary: ReadyInboxSummary; rebased?: true } | { kind: 'signed-out' } | { kind: 'offline' } | { kind: 'unavailable' };

/** One wording for the offline state, in the notice and in the live line alike. */
export const OFFLINE_TEXT = "You're offline, or the server can't be reached, so the inbox can't check for changes, and what it shows may be out of date. An action won't go through until you're back.";

export interface InboxWatchDeps<Answer extends { kind: string } = InboxWatchAnswer> {
    check: () => Promise<Answer | { kind: 'signed-out' } | { kind: 'offline' }>;
    onAnswer: (answer: Answer | { kind: 'offline' }) => void;
    /** Another pace than INBOX_WATCH_INTERVAL_MS, and as many checks as its hours need. */
    interval?: number;
    maxChecks?: number;
    now: () => number;
    setTimer: (run: () => void, ms: number) => unknown;
    clearTimer: (timer: unknown) => void;
    hidden: () => boolean;
    /** True while the browser says it has no network. */
    offline?: () => boolean;
    /** Told "armed" once start() schedules the first check, and "stopped" once the watch stops for good. */
    onState?: (state: InboxWatchState) => void;
}

/**
 * Where the watch is, for the page to mark the updates region with (data-watch): armed once its first check is
 * scheduled, stopped once it stops for good, the session ending, the cap or stop(). A stop for errors stays armed,
 * since a refocus or the network coming back starts it again.
 */
export type InboxWatchState = 'armed' | 'stopped';

export interface InboxWatch {
    start(): void;
    stop(): void;
    /** The tab came back or took focus: check now, unless one ran moments ago or one is in flight. */
    wake(): void;
    /** The browser is online again: forget the backoff and check at once, or 2 s after the last check started, even after errors stopped it. */
    resume(): void;
}

export function createInboxWatch<Answer extends { kind: string } = InboxWatchAnswer>(deps: InboxWatchDeps<Answer>): InboxWatch {
    const interval = deps.interval ?? INBOX_WATCH_INTERVAL_MS;
    let timer: unknown = null;
    let started = false;
    /** Stopped for errors, five in a row: a refocus or the network coming back starts it again. */
    let halted = false;
    /** Stopped for good: the session ended, the cap ran out, or stop(). Nothing starts it again. */
    let ended = false;
    let inFlight = false;
    /** The browser came back online while a check was out or the tab was hidden: check once that's over. */
    let pendingOnline = false;
    let checks = 0;
    let errors = 0;
    let last = -Infinity;

    const running = () => started && !halted && !ended;
    const asleep = () => deps.hidden() || (deps.offline?.() ?? false);
    const backoff = () => Math.min(interval * 2 ** errors, MAX_BACKOFF_MS);
    const clear = () => {
        if (timer !== null) deps.clearTimer(timer);
        timer = null;
    };
    const schedule = (ms: number) => {
        clear();
        if (running()) timer = deps.setTimer(tick, ms);
    };
    const end = (forGood: boolean) => {
        clear();
        if (!forGood) {
            halted = true;
            return;
        }
        pendingOnline = false;
        if (!ended) {
            ended = true;
            deps.onState?.('stopped');
        }
    };
    /** The check the browser coming back online asks for: at once, or 2 s after the last check started. */
    const online = () => {
        pendingOnline = false;
        const since = deps.now() - last;
        if (since >= INBOX_WATCH_ONLINE_GAP_MS) void run();
        else schedule(INBOX_WATCH_ONLINE_GAP_MS - since);
    };

    async function run(): Promise<void> {
        clear();
        inFlight = true;
        last = deps.now();
        checks += 1;
        let failed = false;
        try {
            const answer = await deps.check();
            if (!running()) return;
            // The session ended: stop without a word, and never swap the page for an error.
            if (answer.kind === 'signed-out') return end(true);
            deps.onAnswer(answer as Answer | { kind: 'offline' });
            failed = answer.kind !== 'summary';
        } catch {
            failed = true;
            if (running()) deps.onAnswer({ kind: 'offline' });
        } finally {
            inFlight = false;
        }
        if (!running()) return;
        if (checks >= (deps.maxChecks ?? INBOX_WATCH_MAX_CHECKS)) return end(true);
        if (pendingOnline) {
            // The browser came back online while this check was out, so whatever this one met is over: start afresh.
            errors = 0;
            if (!asleep()) online();
            return;
        }
        errors = failed ? errors + 1 : 0;
        if (errors >= INBOX_WATCH_MAX_ERRORS) return end(false);
        schedule(failed ? backoff() : interval);
    }

    function tick(): void {
        timer = null;
        if (!running() || inFlight) return;
        // Hidden or offline: sleep with no timer; wake() or resume() picks it up.
        if (asleep()) return;
        void run();
    }

    return {
        start() {
            if (started || ended) return;
            started = true;
            // The page's own load counts as a check, so a focus straight after it sends nothing.
            last = deps.now();
            schedule(interval);
            deps.onState?.('armed');
        },
        stop: () => end(true),
        wake() {
            if (!started || ended || inFlight || asleep()) return;
            // The browser came back online while the tab was hidden: that check comes first.
            if (pendingOnline) return online();
            // Errors stopped it, but the curator is back on the tab: try again, at the backoff's cap.
            if (halted) {
                halted = false;
                schedule(MAX_BACKOFF_MS);
                return;
            }
            // After an error the backoff's timer decides; one asleep while hidden picks it up again.
            if (errors > 0) {
                if (timer === null) schedule(backoff());
                return;
            }
            const since = deps.now() - last;
            if (since >= INBOX_WATCH_MIN_GAP_MS) void run();
            else if (timer === null) schedule(Math.max(INBOX_WATCH_MIN_GAP_MS - since, 0) || interval);
        },
        resume() {
            // Online again resets the errors and the backoff, never the end of the session.
            if (!started || ended) return;
            halted = false;
            errors = 0;
            clear();
            // A check is out, or the tab is hidden: keep it, and check once that's over (run() and wake()).
            if (inFlight || asleep()) {
                pendingOnline = true;
                return;
            }
            // At once, so the offline state clears as soon as the server answers; 2 s apart at most, so flapping on and
            // offline is no request storm.
            online();
        },
    };
}

/** As lib/curation/events.ts's EVENT_ID_RE and EVENT_STATUSES, which this client-side module can't import. A test pins both. */
export const SUMMARY_EVENT_ID_RE = /^evt_[0-9a-f]{24}$/;
export const SUMMARY_STATUSES: ReadonlySet<string> = new Set(['open', 'deferred', 'dismissed', 'approved', 'failed', 'resolved']);
const EVENT_ID = SUMMARY_EVENT_ID_RE;
const STATUSES = SUMMARY_STATUSES;
const count = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 0;

function watcherOf(value: unknown): InboxWatcher | null {
    if (typeof value !== 'object' || value === null) return null;
    const watcher = value as Record<string, unknown>;
    if (watcher.state === 'running' || watcher.state === 'missing') return { state: watcher.state };
    if (watcher.state === 'stale' && typeof watcher.heartbeatAt === 'string' && typeof watcher.ageMs === 'number' && Number.isFinite(watcher.ageMs)) {
        return { state: 'stale', heartbeatAt: watcher.heartbeatAt, ageMs: watcher.ageMs };
    }
    return null;
}

/** The route's answer, if it has the shape the route answers. Anything else is unusable, never trusted. */
function summaryOf(value: unknown): ReadyInboxSummary | null {
    if (typeof value !== 'object' || value === null) return null;
    const body = value as Record<string, unknown>;
    if (body.state !== 'ready' || typeof body.readAt !== 'string') return null;
    if (![body.cursor, body.needsJudgment, body.waiting, body.placed, body.unplaced, body.total, body.unreadable].every(count)) return null;
    if (body.arrived !== null && !count(body.arrived)) return null;
    const watcher = watcherOf(body.watcher);
    if (watcher === null) return null;
    let item: ReadyInboxSummary['item'] = null;
    if (body.item !== null) {
        const raw = body.item as Record<string, unknown> | undefined;
        if (typeof raw !== 'object' || typeof raw.id !== 'string' || !EVENT_ID.test(raw.id) || !count(raw.version) || typeof raw.status !== 'string' || !STATUSES.has(raw.status)) return null;
        item = { id: raw.id, version: raw.version as number, status: raw.status as NonNullable<ReadyInboxSummary['item']>['status'] };
    }
    return {
        state: 'ready',
        readAt: body.readAt,
        cursor: body.cursor as number,
        arrived: body.arrived as number | null,
        needsJudgment: body.needsJudgment as number,
        waiting: body.waiting as number,
        placed: body.placed as number,
        unplaced: body.unplaced as number,
        total: body.total as number,
        unreadable: body.unreadable as number,
        watcher,
        item,
    };
}

/**
 * One read of the summary route, as the poll makes it: never cached, never following a redirect (a session that
 * ended is sent to the login page), and only on this origin. A 401, 403 or 404, or a redirect, is the session gone;
 * any other refusal, or an answer of another shape, unavailable; a request that never reached the server, offline.
 */
export async function fetchInboxSummary(itemId: string | null, since: number | null, fetcher: typeof fetch = fetch): Promise<InboxWatchAnswer> {
    const query = new URLSearchParams();
    if (itemId !== null && EVENT_ID.test(itemId)) query.set('item', itemId);
    if (since !== null && Number.isSafeInteger(since) && since >= 0) query.set('since', String(since));
    const at = () => (query.toString() ? `${SUMMARY_PATH}?${query.toString()}` : SUMMARY_PATH);
    const answer = await readSummary(at(), fetcher);
    // A cursor the server didn't issue, as after a restore of the data root. Read again without it.
    if (answer === 'bad-cursor') {
        query.delete('since');
        const again = await readSummary(at(), fetcher);
        return again === 'bad-cursor' ? { kind: 'unavailable' } : again.kind === 'summary' ? { ...again, rebased: true } : again;
    }
    return answer;
}

/** A session that ended: refused, or sent to the login page. */
const isSignedOut = (response: Response) => response.type === 'opaqueredirect' || response.status === 401 || response.status === 403 || response.status === 404 || (response.status >= 300 && response.status < 400);

async function readSummary(url: string, fetcher: typeof fetch): Promise<InboxWatchAnswer | 'bad-cursor'> {
    let response: Response;
    try {
        response = await fetcher(url, { cache: 'no-store', redirect: 'manual', credentials: 'same-origin', headers: { accept: 'application/json' } });
    } catch {
        return { kind: 'offline' };
    }
    if (isSignedOut(response)) return { kind: 'signed-out' };
    if (response.status === 400) {
        const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
        return body?.error === 'bad-cursor' ? 'bad-cursor' : { kind: 'unavailable' };
    }
    if (!response.ok) return { kind: 'unavailable' };
    try {
        const summary = summaryOf(await response.json());
        return summary === null ? { kind: 'unavailable' } : { kind: 'summary', summary };
    } catch {
        return { kind: 'unavailable' };
    }
}

/** What the page knows now: the count it showed, the watcher it last heard of, and the open item as it loaded. */
export interface InboxPageFacts {
    needsJudgment: number;
    watcher: InboxWatcher;
    item: { id: string; version: number } | null;
}

export interface InboxNews {
    /**
     * The new-items sentence, or '' for none. The polite region keeps it, with the "Refresh the inbox" link after it,
     * until the page refreshes, so it comes apart from the rest of the answer, which a later answer replaces.
     */
    arrival: string;
    /** What else the polite region says, every other sentence of this answer, or '' for nothing new. */
    line: string;
    /** What it said, so the next answer doesn't say it again. */
    keys: string[];
    /** What it no longer holds as said, so it can say it again later: going offline once back online, and so on. */
    forget: string[];
    /** The open item changed or left since the page loaded: the item's own alert says so. */
    itemChanged: boolean;
    /** The version the page showed when it changed, so the item raises its alert only while it still shows that one. */
    changedFrom: number | null;
    offline: boolean;
    /** The watcher as this answer says it, or null when it says nothing about it. */
    watcher: InboxWatcher | null;
}

const OFFLINE_LINE = OFFLINE_TEXT;
const BACK_LINE = 'Back online. The inbox is checking for changes again.';
/**
 * Said in place of a count when the server refused the page's cursor: what arrived since the page loaded can't be
 * counted. It starts the new-items line until the page refreshes, with any later count after it.
 */
export const REBASED_LINE = 'The inbox has changed since this page loaded.';

/**
 * The news in one answer, against what the page knows and what was said already, each said once: new items needing
 * judgment (by how many more than the page shows), the watcher stopping or coming back, the browser offline or back.
 */
export function inboxNews(page: InboxPageFacts, answer: InboxWatchAnswer, announced: ReadonlySet<string>): InboxNews {
    const news: InboxNews = { arrival: '', line: '', keys: [], forget: [], itemChanged: false, changedFrom: null, offline: false, watcher: null };
    if (answer.kind === 'signed-out' || answer.kind === 'unavailable') return news;
    if (answer.kind === 'offline') {
        news.offline = true;
        if (!announced.has('offline')) {
            news.line = OFFLINE_LINE;
            news.keys.push('offline');
        }
        return news;
    }
    const { summary } = answer;
    const lines: string[] = [];
    news.watcher = summary.watcher;
    if (announced.has('offline')) {
        lines.push(BACK_LINE);
        news.forget.push('offline');
    }
    // The link after the line is named "Refresh the inbox", so the line doesn't say it again.
    // The items that arrived after the page's cursor, by the server's own order, not the net count, which an item
    // decided elsewhere would cancel out.
    const more = summary.arrived ?? 0;
    if (answer.rebased) {
        // The server refused the page's cursor, as after a restore of the data root, and this answer counts from a new
        // one, against a history the page never saw. A count from it would undercount what the page hasn't seen, so the
        // line says the inbox changed, with the same Refresh link, and the page is stale until it refreshes. Counts from
        // the new cursor start afresh, so each one said before is forgotten. A refusal with no count said since the last
        // one has nothing new to say.
        const counted = [...announced].filter((key) => key.startsWith('arrived:'));
        news.forget.push(...counted);
        if (!announced.has('rebased') || counted.length > 0) {
            news.arrival = REBASED_LINE;
            if (!announced.has('rebased')) news.keys.push('rebased');
        }
    } else if (more > 0 && !announced.has(`arrived:${more}`)) {
        const count = more === 1 ? '1 new item needs a decision.' : `${more} new items need a decision.`;
        // After a refusal the page stays stale until it refreshes, so the count follows the sentence that says so.
        news.arrival = announced.has('rebased') ? `${REBASED_LINE} ${count}` : count;
        news.keys.push(`arrived:${more}`);
    }
    const wasRunning = page.watcher.state === 'running';
    const running = summary.watcher.state === 'running';
    if (wasRunning && !running && !announced.has('watcher:stopped')) {
        lines.push("The watcher stopped checking in, so new photographs won't appear here until it runs.");
        news.keys.push('watcher:stopped');
    } else if (!wasRunning && running) {
        lines.push('The watcher is checking in again.');
        news.forget.push('watcher:stopped');
    }
    if (page.item !== null && !announced.has(`item:${page.item.id}`) && (summary.item === null || summary.item.id !== page.item.id || summary.item.version !== page.item.version)) {
        news.itemChanged = true;
        news.changedFrom = page.item.version;
        news.keys.push(`item:${page.item.id}`);
    }
    news.line = lines.join(' ');
    return news;
}

/** While a row waits for its picture, the list asks for the ones made since, this often, for about as long as the poll above runs. */
export const PICTURES_WATCH_MS = 10_000;
export const PICTURES_MAX_CHECKS = 720;
export const PICTURES_PATH = '/api/curation/inbox/pictures';

/** Each item whose picture settled, by ID: its thumbnail's URL, or null for one that couldn't be made. One still being made isn't there. */
export type InboxPictures = Record<string, string | null>;
export type PicturesAnswer = { kind: 'summary'; pictures: InboxPictures } | { kind: 'signed-out' } | { kind: 'offline' } | { kind: 'unavailable' };

/** The curator-only w400 WebP (lib/curation/inbox.ts's curatorThumbnailUrl()), and nothing else, goes in an `<img>`. */
const THUMBNAIL = /^\/api\/curation\/media\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/w400\.webp$/;

/** One read of the pictures route, under fetchInboxSummary()'s rules. */
export async function fetchInboxPictures(ids: readonly string[], fetcher: typeof fetch = fetch): Promise<PicturesAnswer> {
    const query = new URLSearchParams(ids.filter((id) => EVENT_ID.test(id)).map((id) => ['item', id]));
    let response: Response;
    try {
        response = await fetcher(`${PICTURES_PATH}?${query}`, { cache: 'no-store', redirect: 'manual', credentials: 'same-origin', headers: { accept: 'application/json' } });
    } catch {
        return { kind: 'offline' };
    }
    if (isSignedOut(response)) return { kind: 'signed-out' };
    if (!response.ok) return { kind: 'unavailable' };
    const body = (await response.json().catch(() => null)) as { pictures?: unknown } | null;
    if (typeof body?.pictures !== 'object' || body.pictures === null) return { kind: 'unavailable' };
    const settled = Object.entries(body.pictures).filter((entry): entry is [string, string | null] => ids.includes(entry[0]) && (entry[1] === null || (typeof entry[1] === 'string' && THUMBNAIL.test(entry[1]))));
    return { kind: 'summary', pictures: Object.fromEntries(settled) };
}
