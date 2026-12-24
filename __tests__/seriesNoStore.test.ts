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

// A phone's keyboard starts an address with a capital, and Next's own paths take the case as it's typed.
describe('an address typed with capitals', () => {
    it.each([
        ['/About', '/about'],
        ['/ABOUT?utm_source=mail', '/about?utm_source=mail'],
        ['/Work', '/work'],
        ['/Gallery', '/work'],
    ])('sends %s on to %s for good, and keeps nothing', async (typed, page) => {
        for (const method of ['GET', 'HEAD']) {
            const response = await respond(typed, method);
            expect(response.status, method).toBe(308);
            expect(response.headers.get('location'), method).toBe(`http://localhost:3000${page}`);
            expect(response.headers.get('cache-control'), method).toBe('no-store');
        }
    });

    it.each(['/About/x', '/Nothing-here', '/Aboutx', '/%41bout', '/Work/harbor/extra', '/Api/ready', '/About%0d%0aX'])('leaves %s, which is no page in lower case, alone', async (typed) => {
        const response = await respond(typed);
        expect(response.headers.get('location')).toBeNull();
        expect(response.headers.get('x-middleware-rewrite')).toBeNull();
    });

    it.each(['/About?to=//evil.example', '/About?url=https://evil.example', '/Work?@evil.example'])('never leaves the site: %s', async (typed) => {
        expect(new URL((await respond(typed)).headers.get('location')!).origin).toBe('http://localhost:3000');
    });

    it('refuses anything but a read there, as everywhere', async () => {
        expect((await respond('/About', 'POST')).status).toBe(404);
    });

    // The page knows what's published: it sends a slug in capitals to its own address, and any other to the not-found page.
    it.each([
        ['/Work/harbor?x=1', '/work/HARBOR?x=1'],
        ['/WORK/Harbor', '/work/HARBOR'],
        ['/Work/harbor/Photo/ph_1', '/work/HARBOR/photo/ph_1'],
        ['/work/harbor/Photo/ph_1', '/work/HARBOR/photo/ph_1'],
    ])('asks the series page about %s', async (typed, asked) => {
        const response = await respond(typed);
        expect(response.status).toBe(200);
        expect(response.headers.get('x-middleware-rewrite')).toBe(`http://localhost:3000${asked}`);
        expect(response.headers.get('cache-control')).toBe(SERIES_CACHE_CONTROL);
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
