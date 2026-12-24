/**
 * What happens to a page's request when the connection is lost. Next answers a request that fails by loading the
 * address in full, and offline that's the browser's own error page: the visitor is out of the site, and nothing brings
 * them back. So the request waits here instead, and is sent again once the connection returns. The page on screen
 * stays, and a press elsewhere takes over, as it does while any page is on its way.
 *
 * Next has this as an experiment (`experimental.useOffline`), but it sends server actions again too, and a publish whose
 * answer was lost could then run twice. Here it's only a visitor page's own request, which changes nothing.
 */

/**
 * Next's headers: a page asked for, and the two that mark one asked for ahead, which nobody is waiting for. A whole page
 * asked for ahead, as the Viewer asks for its neighbors, has neither: only its low priority tells it from a press.
 */
const PAGE = 'rsc';
const AHEAD = ['next-router-prefetch', 'next-router-segment-prefetch'];
/** How long a failed request gets for the browser to say it's offline: the two can come in either order. */
const TELLS_MS = 300;

let waiting: readonly string[] = [];
/** Counts the pages asked for, and the arrivals, so an answer cut off knows whether the visitor still wants it. */
let asked = 0;
const listeners = new Set<() => void>();

function setWaiting(next: readonly string[]): void {
    waiting = next;
    for (const listener of listeners) listener();
}

/** The paths of the pages waiting for the connection, for useSyncExternalStore. */
export const waitingPages = () => waiting;
export function onWaitingPages(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** The page a visitor looking closely at this one isn't to be taken to yet, and what lets it go on. */
let held: { pathname: string; over: Promise<void> } | null = null;

/** Holds a page that lost its connection back once that returns, until the answer is called. One that never lost it just comes. */
export function holdPage(href: string): () => void {
    let release = () => {};
    const mine = { pathname: new URL(href, window.location.href).pathname, over: new Promise<void>((resolve) => (release = resolve)) };
    held = mine;
    return () => {
        if (held === mine) held = null;
        release();
    };
}

/** The visitor went somewhere else meanwhile, so what still waits is no longer what they're waiting for. */
export function forgetWaitingPages(): void {
    asked += 1;
    if (waiting.length > 0) setWaiting([]);
}

/** Waits for the connection when the browser says it's gone, and lists the page meanwhile. Whether it was gone. */
async function connection(pathname: string): Promise<boolean> {
    await new Promise((resolve) => setTimeout(resolve, TELLS_MS));
    if (navigator.onLine !== false) return false;
    setWaiting([...waiting, pathname]);
    await new Promise((resolve) => window.addEventListener('online', resolve, { once: true }));
    const at = waiting.indexOf(pathname);
    setWaiting(waiting.filter((_, index) => index !== at));
    if (held?.pathname === pathname) await held.over;
    return true;
}

function isPage(init: RequestInit | undefined): boolean {
    if ((init?.method !== undefined && init.method !== 'GET') || init?.priority === 'low') return false;
    const headers = new Headers(init?.headers);
    return headers.has(PAGE) && !AHEAD.some((name) => headers.has(name));
}

/**
 * The answer as it comes, so nothing waits for its end. Cut off half way, it fails only once the connection is back, when
 * Next's full load of the address works, or not at all once the visitor has gone elsewhere.
 */
function keptWhole(response: Response, pathname: string, wanted: () => boolean): Response {
    const reader = response.body?.getReader();
    if (reader === undefined) return response;
    const body = new ReadableStream<Uint8Array>({
        async pull(stream) {
            try {
                const { done, value } = await reader.read();
                if (done) stream.close();
                else stream.enqueue(value);
            } catch (error) {
                await connection(pathname);
                if (wanted()) stream.error(error);
            }
        },
        cancel: (reason) => reader.cancel(reason),
    });
    const { status, statusText, headers, url, redirected } = response;
    // The router reads both, and a response made here has neither.
    return Object.defineProperties(new Response(body, { status, statusText, headers }), { url: { value: url }, redirected: { value: redirected } });
}

/** Keeps a page's request until it's answered. Returns the stop. */
export function keepPageRequests(): () => void {
    const plain = window.fetch;
    const kept: typeof window.fetch = async (input, init) => {
        const here = window.location.pathname;
        if (!isPage(init) || here.startsWith('/curation')) return plain(input, init);
        const { pathname } = new URL(input instanceof Request ? input.url : input, window.location.href);
        // A page that refreshes itself takes no press's place.
        if (pathname !== here) asked += 1;
        const mine = asked;
        for (let failed = 0; ; failed += 1) {
            try {
                return keptWhole(await plain(input, init), pathname, () => asked === mine);
            } catch (error) {
                if (init?.signal?.aborted) throw error;
                if (await connection(pathname)) failed = -1;
                // Online, it's asked for once more, since changing from Wi-Fi to the phone's own network fails it too.
                // Then Next loads the address in full, as before.
                else if (failed > 0) throw error;
            }
        }
    };
    window.fetch = kept;
    return () => {
        if (window.fetch === kept) window.fetch = plain;
    };
}
