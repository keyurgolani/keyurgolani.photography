// @vitest-environment node
import { once } from 'node:events';
import http, { type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { installContentLength, sizeHeaders } from '../contentLength';

const servers: http.Server[] = [];
afterEach(() => {
    for (const server of servers.splice(0)) server.close();
});

/** One answer from a server that writes as Next does: the headers one by one, `Content-Length` left out, then a stream. */
async function ask(listener: RequestListener, method = 'GET') {
    installContentLength();
    installContentLength();
    const server = http.createServer(listener);
    servers.push(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, { method, headers: { 'Accept-Encoding': 'identity' } });
}

/** What Next lets through of them. */
const kept = Object.fromEntries(Object.entries(sizeHeaders(11)).filter(([name]) => name !== 'Content-Length'));

describe('installContentLength()', () => {
    it('sends the size a handler named, whole, and never our own header', async () => {
        const response = await ask((_, res) => {
            for (const [name, value] of Object.entries(kept)) res.appendHeader(name, value);
            res.write('hello ');
            res.end('there');
        });
        expect(response.headers.get('content-length')).toBe('11');
        expect(response.headers.has('transfer-encoding')).toBe(false);
        expect([...response.headers.keys()].filter((name) => name.startsWith('x-'))).toEqual([]);
        expect(await response.text()).toBe('hello there');
    });

    it('sends it for HEAD too', async () => {
        const response = await ask((_, res) => {
            for (const [name, value] of Object.entries(kept)) res.appendHeader(name, value);
            res.end();
        }, 'HEAD');
        expect(response.headers.get('content-length')).toBe('11');
    });

    it.each([
        ['an encoded body', 200, { 'Content-Encoding': 'x-test' }],
        ['anything but a 200', 404, {}],
    ])('names no size for %s', async (_, status, headers) => {
        const response = await ask((_request, res) => {
            res.statusCode = status;
            for (const [name, value] of Object.entries({ ...kept, ...headers })) res.setHeader(name, value as string);
            res.write('a body of another length');
            res.end();
        }, 'GET');
        expect(response.headers.has('content-length')).toBe(false);
        expect(response.headers.has('x-body-bytes')).toBe(false);
    });

    it('leaves every other answer as it was', async () => {
        const response = await ask((_, res) => {
            res.write('one ');
            res.end('two');
        });
        expect(response.headers.has('content-length')).toBe(false);
        expect(await response.text()).toBe('one two');
    });
});
