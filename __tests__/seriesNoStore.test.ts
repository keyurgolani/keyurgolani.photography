// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHOTO_ADDRESS_HEADER, photoAddress } from '../lib/site/photoAddress';
import { KEPT_CACHE_CONTROL, proxy, SERIES_CACHE_CONTROL } from '../proxy';

// The series page and the Viewer answer 308s that a rollback can undo (#5, #7), so the proxy sets their
// Cache-Control itself, as /gallery's does, rather than leave it to force-dynamic: a later `revalidate` or PPR would
// change Next's header without a word. Next keeps a Cache-Control the proxy set (its page handler writes one only when
// none is there), on the 200 and the redirect alike. The value is the one Next gives a dynamic page, so a 200 reads as
// it did.

function respond(pathname: string, method = 'GET') {
    return proxy(new NextRequest(new URL(pathname, 'http://localhost:3000'), { method }));
}

describe('Cache-Control on the series and Viewer paths', () => {
    it('is never stored', () => {
        expect(SERIES_CACHE_CONTROL).toBe('private, no-cache, no-store, max-age=0, must-revalidate');
    });

    it.each([
        '/work/harbor',
        '/work/Harbor',
        '/work/old-harbor?utm_source=mail',
        '/work/harbor/photo/ph_00000000-0000-4000-8000-000000000001',
        '/work/Harbor/photo/PH_00000000-0000-4000-8000-000000000001?x=1',
        '/work/no-such-series',
    ])('passes %s on with it, for a read', async (pathname) => {
        for (const method of ['GET', 'HEAD']) {
            const response = await respond(pathname, method);
            expect(response.headers.get('x-middleware-next'), `${method} ${pathname}`).toBe('1');
            expect(response.headers.get('cache-control'), `${method} ${pathname}`).toBe(SERIES_CACHE_CONTROL);
        }
    });

    it.each(['/no-such-page', '/work/harbor/photo', '/work/harbor/photo/x/more', '/work/harbor/extra'])('leaves %s to its own route', async (pathname) => {
        expect((await respond(pathname)).headers.get('cache-control'), pathname).toBeNull();
    });
});

// The not-found page offers a dead photograph link's series, and Next doesn't tell it which address it answers.
describe("a photograph's address, for the not-found page", () => {
    const forwarded = async (pathname: string, headers: Record<string, string> = {}) =>
        (await proxy(new NextRequest(new URL(pathname, 'http://localhost:3000'), { headers }))).headers.get(`x-middleware-request-${PHOTO_ADDRESS_HEADER}`);

    it('goes on with the request, whatever the visitor sent under that name', async () => {
        expect(await forwarded('/work/harbor/photo/nope?x=1')).toBe('/work/harbor/photo/nope');
        expect(await forwarded('/work/harbor/photo/nope', { [PHOTO_ADDRESS_HEADER]: '/work/other/photo/x' })).toBe('/work/harbor/photo/nope');
        expect(await forwarded('/work/harbor', { [PHOTO_ADDRESS_HEADER]: '/work/other/photo/x' })).toBeNull();
    });

    it('is read only as a photograph\'s', () => {
        expect(photoAddress('/work/harbor/photo/nope')).toEqual({ slug: 'harbor', photoId: 'nope' });
        for (const path of [null, '', '/', '/work/harbor', '/work/harbor/photo', '/work/harbor/photo/x/more', '/curation/work/harbor/photo/x']) expect(photoAddress(path), String(path)).toBeNull();
    });
});

// no-store keeps a page out of the browser's back/forward cache, so Back from another site loaded it again.
describe('Cache-Control on Home, Work and About', () => {
    afterEach(() => vi.unstubAllEnvs());

    it('lets a browser keep the page, asks the server on every visit, and lets nothing shared store it', async () => {
        expect(KEPT_CACHE_CONTROL.split(', ').sort()).toEqual(['no-cache', 'private']);
        for (const pathname of ['/', '/work', '/about', '/?utm_source=mail']) {
            for (const method of ['GET', 'HEAD']) expect((await respond(pathname, method)).headers.get('cache-control'), `${method} ${pathname}`).toBe(KEPT_CACHE_CONTROL);
        }
    });

    it('stays off the curator process', async () => {
        vi.stubEnv('CURATION_ENABLED', 'true');
        for (const pathname of ['/', '/work', '/about']) expect((await respond(pathname)).headers.get('cache-control') ?? '', pathname).not.toBe(KEPT_CACHE_CONTROL);
    });
});
