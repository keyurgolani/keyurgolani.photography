import { subscribe } from 'node:diagnostics_channel';
import type { ServerResponse } from 'node:http';
import { globalSlot, slotKey } from '../globalSlot';

/**
 * A photograph's size, so a browser can tell how much is left to download. Next drops the `Content-Length` a route
 * handler sets (its send-response.js lists it among the forbidden headers) and streams the body in chunks of unknown
 * total. So a handler that holds the whole file says its size in a header of ours too, and the server puts it back as
 * `Content-Length` in the moment before the headers go out.
 */
const SIZE_HEADER = 'X-Body-Bytes';

/** The size headers for a 200 that sends exactly `bytes`. */
export const sizeHeaders = (bytes: number) => ({ 'Content-Length': String(bytes), [SIZE_HEADER]: String(bytes) });

type WriteHead = (this: ServerResponse, ...args: unknown[]) => ServerResponse;

/** Makes `response` trade our header for the real one when its headers are written. Ours never leaves the server. */
export function restoreContentLength(response: ServerResponse): void {
    const writeHead = response.writeHead as WriteHead;
    response.writeHead = function (this: ServerResponse, ...args: unknown[]) {
        const bytes = this.getHeader(SIZE_HEADER);
        if (bytes !== undefined) {
            this.removeHeader(SIZE_HEADER);
            // A body encoded on the way out would no longer be that long.
            if (args[0] === 200 && !this.hasHeader('Content-Encoding')) this.setHeader('Content-Length', bytes);
        }
        return writeHead.apply(this, args);
    } as ServerResponse['writeHead'];
}

const INSTALLED = slotKey<{ done: boolean }>(Symbol.for('keyurgolani.photography.http.contentLength'));

/** Does so for every response this process serves, from now on (instrumentation.ts, once). */
export function installContentLength(): void {
    const installed = globalSlot(INSTALLED, () => ({ done: false }));
    if (installed.done) return;
    installed.done = true;
    subscribe('http.server.response.created', (message) => restoreContentLength((message as { response: ServerResponse }).response));
}
