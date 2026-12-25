import fs from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { publish } from '../lib/catalog/publish';
import { createTestCatalog, type TestCatalog } from '../lib/catalog/testing';
import { assetDir } from '../lib/media/path';
import { startCatalogServer, READY_TIMEOUT, type CatalogServer } from './support/catalogServer';
import { expectHoverRulesGated } from './support/hover';
import { waitForHydration } from './support/hydration';
import { checkSurface } from './support/surface';
import { expect, test } from './support/test';
import { expectSingleTapActivates } from './support/touch';

// A series page (#5) on a published catalog, on both #1 projects: the 200,
// the 308 from a former slug and a letter-case variant, with the query kept,
// one not-found for every case, canonical and share metadata on SITE_URL,
// the revision marker, the page with JavaScript off, the title,
// statement, facts, cover, chapters, and authored sequence, the cover's box,
// focal point, and crop at desktop and mobile sizes, nothing unpublished in
// the HTML or the RSC payload, the #1 surface checks, Enter and a single tap
// on an entry, and an entry whose image /media can't serve.
// Each project's worker publishes its own fixture and serves it from a
// second `next start`, so the harness server publishes nothing.

test.describe.configure({ mode: 'serial' });

/** Above the catalog, the publish, and a server start, so a slow start fails in startCatalogServer, which stops its child. */
const HOOK_TIMEOUT = READY_TIMEOUT + 60_000;
const SITE_URL = 'https://photos.example.test';
const SITE_NAME = 'Keyur Golani Photography';

const id = (n: number) => `ph_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P = Array.from({ length: 9 }, (_, n) => id(n + 1));

/** Harbor's authored order, which neither spec order nor ID order gives. Its cover is P[1], third. A chapter starts there. */
const HARBOR = [P[2], P[0], P[1], P[3], P[4]];
/** Its files are removed after the publish, so /media can't serve this entry's image. */
const BROKEN = P[3];
/** Harbor's cover focal point, off center so the CSS has to carry it. */
const HARBOR_FOCAL = { x: 0.2, y: 0.8 };
/** A capture day on a harbor photograph. The page shows years only. */
const CAPTURE_DAY = '2019-05-06';
/** The two covers' shapes: harbor's 3:2 cover crops at its focal point, the tall series' portrait cover is authored `contain`. */
const COVERS = [
    { slug: 'harbor', width: 900, height: 600, fit: 'cover', position: `${HARBOR_FOCAL.x * 100}% ${HARBOR_FOCAL.y * 100}%` },
    { slug: 'tall', width: 600, height: 900, fit: 'contain', position: '50% 50%' },
] as const;
/** Desktop sizes where the cover's 82svh cap applies. The first is the desktop project's own. */
const DESKTOP_SIZES = [
    { width: 1280, height: 800 },
    { width: 1440, height: 900 },
];

/** Strings only unpublished series and fields outside the page's allowlist carry. */
const SENTINELS = [
    'SENTINEL draft title',
    'sentinel-draft',
    'sentinel-old-draft',
    'SENTINEL hidden title',
    'sentinel-hidden',
    'sentinel-old-hidden',
    'old-harbor',
    'SENTINEL credit',
    'private/SENTINEL-source.jpg',
    '#5e7173',
    // The draft and hidden series' photos, and their IDs, which would reach the RSC payload as React keys.
    P[6],
    P[7],
    'ser_e2e-draft',
    'ser_e2e-hidden',
    CAPTURE_DAY,
];

/** Every path that must answer exactly like an unknown slug on the catalog server. */
const NOT_FOUND_PATHS = ['/work/no-such-series', '/work/sentinel-draft', '/work/sentinel-old-draft', '/work/sentinel-hidden', '/work/sentinel-old-hidden', '/work/Sentinel-Draft', '/work/ser_e2e-harbor'];

let catalog: TestCatalog | undefined;
let server: CatalogServer | undefined;
/** The revision the fixture's publish activated, which the page's markers name. */
let revisionId: string | null = null;

test.beforeAll(async () => {
    test.setTimeout(HOOK_TIMEOUT);
    // Small photos: the variants are never enlarged, so the fixture encodes fast.
    const photo = (n: number) => ({ id: P[n], width: 900, height: 600 });
    catalog = await createTestCatalog({
        seed: 51,
        withAssets: true,
        photos: [
            { ...photo(0), title: 'Fixture harbor title', location: 'Fixture quay', caption: 'Fixture harbor note', credit: 'SENTINEL credit', sourcePath: 'private/SENTINEL-source.jpg', capturedAt: CAPTURE_DAY },
            photo(1),
            { ...photo(2), alt: { kind: 'decorative' } },
            photo(3),
            photo(4),
            photo(5),
            photo(6),
            photo(7),
            { id: P[8], width: 600, height: 900, crop: 'contain' },
        ],
        series: [
            {
                id: 'ser_e2e-harbor',
                slug: 'harbor',
                slugAliases: ['old-harbor'],
                title: 'Fixture harbor',
                shortStatement: 'Fixture harbor short statement.',
                statement: 'The first paragraph of the harbor.\n\nA second <b>paragraph</b>.',
                accent: '#5e7173',
                photoIds: HARBOR,
                cover: { photoId: P[1], focalPoint: HARBOR_FOCAL },
                chapters: [{ id: 'ch-tide', title: 'Fixture tide', startPhotoId: P[1] }],
            },
            { id: 'ser_e2e-single', slug: 'single', title: 'Fixture single', photoIds: [P[5]] },
            { id: 'ser_e2e-tall', slug: 'tall', title: 'Fixture tall', photoIds: [P[8]] },
            { id: 'ser_e2e-draft', slug: 'sentinel-draft', slugAliases: ['sentinel-old-draft'], title: 'SENTINEL draft title', photoIds: [P[6]], visibility: 'draft' },
            { id: 'ser_e2e-hidden', slug: 'sentinel-hidden', slugAliases: ['sentinel-old-hidden'], title: 'SENTINEL hidden title', photoIds: [P[7]], visibility: 'hidden' },
        ],
    });
    const outcome = await publish({ dataRoot: catalog.root, actor: 'e2e', confirmLaunch: true, logger: { log: () => undefined } });
    expect(outcome.outcome, outcome.message).toBe('PUBLISHED');
    revisionId = outcome.revisionId;
    // One entry's derivative set goes missing, as after a partial derivative failure.
    const broken = catalog.content.photos.find((record) => record.id === BROKEN);
    if (!broken) throw new Error('The broken entry is not in the published content');
    fs.rmSync(assetDir({ photoId: broken.id, assetRevision: broken.assetRevision, profileId: catalog.profileId }, catalog.root), { recursive: true, force: true });
    // E2E_CATALOG_PORT pins a port per worker, for a machine that hands out ranges. The config's
    // catalog Home server listens on E2E_CATALOG_PORT itself, so the workers start one above it.
    const base = Number(process.env.E2E_CATALOG_PORT);
    server = await startCatalogServer(catalog.root, Number.isInteger(base) && base > 0 ? base + 1 + test.info().parallelIndex : undefined, { siteUrl: SITE_URL });
});

test.afterAll(async () => {
    test.setTimeout(HOOK_TIMEOUT);
    await server?.stop();
    await catalog?.cleanup();
});

const origin = () => {
    if (!server) throw new Error('The catalog server did not start');
    return server.origin;
};
const primary = (page: Page) => page.getByRole('navigation', { name: 'Primary' });
const entries = (page: Page) => page.getByRole('main').locator('ol > li > a');
const entry = (page: Page, photoId: string) => page.locator(`#photo-${photoId}`);
const viewerPath = (photoId: string) => `/work/harbor/photo/${photoId}`;

/** The content of the first `<meta>` with `property` or `name`. */
const meta = (html: string, key: string) => new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`).exec(html)?.[1];

async function openHarbor(page: Page): Promise<void> {
    await page.goto(`${origin()}/work/harbor`);
    await waitForHydration(page);
    await expect(entries(page)).toHaveCount(HARBOR.length);
}

test('the canonical slug answers 200 and a former slug 308 to it, neither cacheable', async ({ request }) => {
    const ok = await request.get(`${origin()}/work/harbor`, { maxRedirects: 0 });
    expect(ok.status()).toBe(200);
    expect(ok.headers()['cache-control']).toContain('no-store');
    const moved = await request.get(`${origin()}/work/old-harbor`, { maxRedirects: 0 });
    expect(moved.status()).toBe(308);
    expect(moved.headers()['location']).toBe('/work/harbor');
    expect(moved.headers()['cache-control']).toContain('no-store');
});

test('a letter-case variant answers 308 to the canonical slug, and every redirect keeps the query (#5, decided)', async ({ request }) => {
    for (const [path, location] of [
        ['/work/Harbor', '/work/harbor'],
        ['/work/HARBOR', '/work/harbor'],
        ['/work/Old-Harbor', '/work/harbor'],
        ['/work/old-harbor?utm_source=mail', '/work/harbor?utm_source=mail'],
        ['/work/Harbor?tag=one&tag=two', '/work/harbor?tag=one&tag=two'],
        ['/work/Single?x=a%20b', '/work/single?x=a+b'],
    ]) {
        const response = await request.get(`${origin()}${path}`, { maxRedirects: 0 });
        expect(response.status(), path).toBe(308);
        expect(response.headers()['location'], path).toBe(location);
        expect(response.headers()['cache-control'], path).toContain('no-store');
    }
});

test('a redirect never leaves the site or loops: the Location is the canonical path, and following it renders the series', async ({ request }) => {
    const response = await request.get(`${origin()}/work/Old-Harbor?next=//evil.example/x&%23=https://evil.example`, { maxRedirects: 0 });
    expect(response.status()).toBe(308);
    const location = response.headers()['location'] ?? '';
    expect(location).toBe('/work/harbor?next=%2F%2Fevil.example%2Fx&%23=https%3A%2F%2Fevil.example');
    const target = new URL(location, origin());
    expect([target.origin, target.pathname]).toEqual([origin(), '/work/harbor']);
    // One hop, then the page.
    const followed = await request.get(target.toString(), { maxRedirects: 0 });
    expect(followed.status()).toBe(200);
    expect(await followed.text()).toContain('Fixture harbor');
});

test('every not-found case answers the same status, title, and page', async ({ page, request }) => {
    const answers: { url: string; status: number; headers: Record<string, string | undefined>; title: string | undefined; robots: string | undefined; body: string }[] = [];
    // The harness server has published nothing, so its series pages are #21's error page, not a not-found (e2e/cutover.spec.ts).
    const urls = NOT_FOUND_PATHS.map((path) => `${origin()}${path}`);
    for (const url of urls) {
        const response = await request.get(url, { maxRedirects: 0 });
        const html = await response.text();
        await page.goto(url);
        await waitForHydration(page);
        answers.push({
            url,
            status: response.status(),
            headers: Object.fromEntries(['cache-control', 'content-type', 'vary'].map((name) => [name, response.headers()[name]])),
            title: /<title>([^<]*)<\/title>/.exec(html)?.[1],
            robots: meta(html, 'robots'),
            body: await page.locator('body').innerText(),
        });
    }
    const first = answers[0];
    expect(first.status).toBe(404);
    expect(first.headers['cache-control']).toContain('no-store');
    expect(first.title).toBe(`Page not found · ${SITE_NAME}`);
    expect(first.robots).toContain('noindex');
    expect(first.body).toContain('Page not found');
    for (const answer of answers) expect({ ...answer, url: first.url }, answer.url).toEqual(first);
});

test('the series has its title, statement, canonical link, and share metadata on SITE_URL', async ({ request }) => {
    const html = await (await request.get(`${origin()}/work/harbor`)).text();
    expect(html).toContain(`<title>Fixture harbor · ${SITE_NAME}</title>`);
    expect(meta(html, 'description')).toBe('Fixture harbor short statement.');
    expect(html).toContain(`<link rel="canonical" href="${SITE_URL}/work/harbor"/>`);
    expect(meta(html, 'og:url')).toBe(`${SITE_URL}/work/harbor`);
    expect(meta(html, 'og:site_name')).toBe(SITE_NAME);
    expect(meta(html, 'og:type')).toBe('website');
    const image = meta(html, 'og:image') ?? '';
    expect(image).toMatch(new RegExp(`^${SITE_URL.replaceAll('.', '\\.')}/media/${P[1]}/sha256-[0-9a-f]{64}/p_[0-9a-f]+/share1-(?:whole|\\d+-\\d+)\\.jpg$`));
    expect([meta(html, 'og:image:width'), meta(html, 'og:image:height')]).toEqual(['1200', '630']);
    expect(meta(html, 'og:image:alt')).toBeTruthy();
    expect(meta(html, 'twitter:card')).toBe('summary_large_image');
    expect(meta(html, 'twitter:image')).toBe(image);
    // The revision the page came from, the same one main carries (#5).
    expect(meta(html, 'catalog-revision')).toBe(revisionId);
    // The share image is a real file /media serves.
    const share = await request.get(`${origin()}${new URL(image).pathname}`);
    expect(share.status()).toBe(200);
    expect(share.headers()['content-type']).toBe('image/jpeg');
});

test('the page opens with the title, the cover, the statement as text, and the derived facts apart', async ({ page }) => {
    await openHarbor(page);
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { level: 1 })).toHaveText('Fixture harbor');
    await expect(main.getByText('The first paragraph of the harbor.')).toBeVisible();
    await expect(main.getByText('A second <b>paragraph</b>.')).toBeVisible();
    await expect(main.locator('b')).toHaveCount(0);
    const facts = main.getByRole('region', { name: 'In this series' });
    await expect(facts.locator('dt')).toHaveText(['Captured', 'Location']);
    await expect(facts.locator('dd[data-source="photograph-records"]')).toContainText('Fixture quay');
    const cover = main.locator('figure img');
    await expect.poll(() => cover.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
    expect(await cover.getAttribute('src')).toMatch(new RegExp(`^/media/${P[1]}/`));
    await expect(main.locator('figure figcaption')).toHaveText('Photograph 3 of 5');
    await expect(main).toHaveAttribute('data-catalog-revision', revisionId ?? '');
});

test('an All bodies of work link sits above the title, and another after the sequence', async ({ page }) => {
    await openHarbor(page);
    const links = page.getByRole('main').getByRole('link', { name: /^All bodies of work/ });
    await expect(links).toHaveCount(2);
    // Both go to this series' entry on /work, so the top one's name says where, to keep every name unique (the contract's rule 2).
    await expect(links.first()).toHaveAccessibleName('All bodies of work, back to the series list');
    await expect(links.last()).toHaveAccessibleName('All bodies of work');
    for (const index of [0, 1]) await expect(links.nth(index)).toHaveAttribute('href', '/work#series-harbor');
    const top = await links.first().boundingBox();
    const title = await page.getByRole('main').getByRole('heading', { level: 1 }).boundingBox();
    expect(top && title && top.y + top.height).toBeLessThanOrEqual(title?.y ?? 0);
    const end = await links.last().boundingBox();
    const last = await entry(page, HARBOR.at(-1) ?? '').boundingBox();
    expect(end && last && end.y).toBeGreaterThan(last?.y ?? 0);
    // Back at its own entry on Work.
    await links.first().click();
    await expect(page).toHaveURL(`${origin()}/work#series-harbor`);
    await expect(page.locator('#series-harbor')).toBeInViewport();
});

test("the four end links keep to one row, down to a 320 px phone, each with its 44 px target", async ({ page }) => {
    for (const width of [320, 344, 360, 390, 430]) {
        await page.setViewportSize({ width, height: 780 });
        await openHarbor(page);
        const links = page.getByRole('main').getByRole('list').last().getByRole('link');
        await expect(links).toHaveText(['Top', 'All bodies of work', 'Home', 'About']);
        const boxes = await links.evaluateAll((all) => all.map((link) => link.getBoundingClientRect().toJSON() as DOMRect));
        expect(new Set(boxes.map((box) => Math.round(box.top))).size, `rows at ${width}`).toBe(1);
        for (const box of boxes) expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    }
});

test.describe('with JavaScript disabled', () => {
    test.use({ javaScriptEnabled: false });

    test('the server HTML holds the h1, the statement, the cover, every entry, and both All bodies of work links', async ({ page }) => {
        await page.goto(`${origin()}/work/harbor`);
        const main = page.getByRole('main');
        await expect(main.getByRole('heading', { level: 1 })).toHaveText('Fixture harbor');
        await expect(main.getByText('The first paragraph of the harbor.')).toBeVisible();
        const cover = main.locator('figure img');
        await expect.poll(() => cover.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
        expect(await cover.getAttribute('src')).toMatch(new RegExp(`^/media/${P[1]}/`));
        await expect(entries(page)).toHaveCount(HARBOR.length);
        for (const [index, photoId] of HARBOR.entries()) await expect(entries(page).nth(index)).toHaveAttribute('href', viewerPath(photoId));
        await expect(main.getByRole('link', { name: /^All bodies of work/ })).toHaveCount(2);
        await expect(main).toHaveAttribute('data-catalog-revision', revisionId ?? '');
    });
});

type Box = { x: number; y: number; width: number; height: number } | null;

/** The image fills its own frame, within 1 px on each edge, so it never paints past the frame onto the text beside it. */
function expectFillsFrame(image: Box, frame: Box, label: string) {
    expect(image, `${label} image box`).not.toBeNull();
    expect(frame, `${label} frame box`).not.toBeNull();
    if (!image || !frame) return;
    for (const key of ['x', 'y', 'width', 'height'] as const) {
        expect(Math.abs(image[key] - frame[key]), `${label} image ${key} ${image[key]} vs frame ${frame[key]}`).toBeLessThanOrEqual(1);
    }
}

/** The cover's frame box, its image's box, and the image's computed fit and position. */
async function coverOf(page: Page) {
    const frame = page.getByRole('main').locator('figure [data-photo]');
    const box = await frame.boundingBox();
    const imageBox = await frame.locator('img').boundingBox();
    const image = await frame.locator('img').evaluate((element) => ({ fit: getComputedStyle(element).objectFit, position: getComputedStyle(element).objectPosition }));
    return { box, imageBox, ...image };
}

test('each cover keeps its own aspect ratio under the height cap, around its focal point or whole when authored contain', async ({ page }, testInfo) => {
    // The desktop project checks both desktop sizes (its own is the first), and a mobile project its own viewport.
    const sizes = testInfo.project.use.isMobile ? [page.viewportSize()] : DESKTOP_SIZES;
    for (const size of sizes) {
        if (!size) throw new Error('The project has no viewport');
        await page.setViewportSize(size);
        for (const cover of COVERS) {
            const label = `${cover.slug} at ${size.width}x${size.height}`;
            await page.goto(`${origin()}/work/${cover.slug}`);
            await waitForHydration(page);
            const { box, imageBox, fit, position } = await coverOf(page);
            expect(box, label).not.toBeNull();
            expectFillsFrame(imageBox, box, label);
            const height = box?.height ?? 0;
            expect(height, `${label} has a height`).toBeGreaterThan(0);
            // Within 1% of the photograph's ratio, so the box crops nothing away from its shape.
            const ratio = (box?.width ?? 0) / height;
            expect(Math.abs(ratio / (cover.width / cover.height) - 1), `${label} ratio ${ratio}`).toBeLessThan(0.01);
            expect(height, `${label} stays under 82svh`).toBeLessThanOrEqual(size.height * 0.82 + 1);
            expect({ fit, position }, label).toEqual({ fit: cover.fit, position: cover.position });
        }
    }
});

/** Where the title, the cover and the statement stand, once the cover has its size. */
async function openingOf(page: Page, slug: string, size: { width: number; height: number }) {
    await page.setViewportSize(size);
    await page.goto(`${origin()}/work/${slug}`);
    await waitForHydration(page);
    const { box: cover } = await coverOf(page);
    const title = await page.getByRole('main').getByRole('heading', { level: 1 }).boundingBox();
    const statement = await page.locator('main article > figure + div').boundingBox();
    if (!cover || !title || !statement) throw new Error(`No cover, title or statement at ${size.width}x${size.height}`);
    return { cover, title, statement };
}

test('every series opens on its whole cover: beside the words on a wide screen and a phone held sideways, between them elsewhere', async ({ page }, testInfo) => {
    test.skip(testInfo.project.use.isMobile === true, 'It sets its own window sizes, on the desktop project.');
    for (const { slug } of COVERS) {
        for (const size of [{ width: 568, height: 320 }, { width: 844, height: 390 }, { width: 1024, height: 768 }, { width: 1366, height: 650 }, { width: 1440, height: 900 }, { width: 1920, height: 1080 }]) {
            const { cover, title, statement } = await openingOf(page, slug, size);
            const label = `${slug} at ${size.width}x${size.height}`;
            expect(cover.x, `${label}: the cover starts right of the title`).toBeGreaterThanOrEqual(title.x + title.width);
            expect(cover.y + cover.height, `${label}: the whole cover is on the first screen`).toBeLessThanOrEqual(size.height);
            // The page says title, cover, statement, and so does the eye, row by row (the contract's rule 6).
            expect(Math.abs(cover.y - title.y), `${label}: the title and the cover start level`).toBeLessThanOrEqual(8);
            expect(statement.y, `${label}: the statement is under the title`).toBeGreaterThanOrEqual(title.y + title.height);
            expect(statement.x + statement.width, `${label}: the statement is beside the cover`).toBeLessThanOrEqual(cover.x);
        }
        for (const size of [{ width: 390, height: 844 }, { width: 768, height: 1024 }]) {
            const { cover, title, statement } = await openingOf(page, slug, size);
            const label = `${slug} at ${size.width}x${size.height}`;
            expect(cover.y, label).toBeGreaterThan(title.y + title.height);
            expect(cover.y + cover.height, `${label}: the whole cover is on the first screen`).toBeLessThanOrEqual(size.height);
            expect(statement.y, label).toBeGreaterThan(cover.y + cover.height);
        }
    }
});

test('each sequence thumbnail is its photograph\'s own shape, whole, and on a wide screen each row fills the page at one height', async ({ page }, testInfo) => {
    // At rest, where the layout puts it: scroll-grow scales a card by where it sits on the screen.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openHarbor(page);
    const lists = new Map<string, NonNullable<Box>[]>();
    for (const photoId of HARBOR) {
        const link = entry(page, photoId);
        await link.scrollIntoViewIfNeeded();
        const box = await link.locator('[data-photo]').boundingBox();
        expect(box?.height ?? 0, `${photoId} has a height`).toBeGreaterThan(0);
        // The missing photograph's box keeps its photograph's shape too, so its row stays level.
        const shape = photoId === BROKEN ? 3 / 2 : await link.locator('img').evaluate((image) => Number(image.getAttribute('width')) / Number(image.getAttribute('height')));
        // To under a hundredth, so whether it's authored cover or contain, the whole photograph shows.
        expect((box?.width ?? 0) / (box?.height ?? 1), `${photoId} keeps its shape`).toBeCloseTo(shape, 2);
        const list = (await link.locator('xpath=ancestor::ol').getAttribute('start')) ?? '';
        const top = await page.evaluate(() => window.scrollY);
        if (box) lists.set(list, [...(lists.get(list) ?? []), { ...box, y: box.y + top }]);
        if (photoId === BROKEN) continue;
        expectFillsFrame(await link.locator('img').boundingBox(), box, photoId);
    }
    if (testInfo.project.use.isMobile) return;
    // Two before the chapter, three in it: each a row of its own.
    expect([...lists.values()].map((row) => row.length)).toEqual([2, 3]);
    for (const [list, row] of lists) {
        const ol = await page.locator(`main ol[start="${list}"]`).boundingBox();
        for (const box of row) {
            expect(Math.abs(box.y - row[0].y), 'a row starts level').toBeLessThan(1);
            expect(Math.abs(box.height - row[0].height), 'and ends level').toBeLessThan(1);
        }
        const last = row[row.length - 1];
        expect(Math.abs((ol?.x ?? 0) + (ol?.width ?? 0) - last.x - last.width), 'and fills the page').toBeLessThan(1);
    }
});

test('the sequence keeps the authored order across its chapter, each entry a link to its canonical Viewer URL', async ({ page }) => {
    await openHarbor(page);
    for (const [index, photoId] of HARBOR.entries()) {
        const link = entries(page).nth(index);
        await expect(link).toHaveAttribute('href', viewerPath(photoId));
        await expect(link).toHaveAttribute('id', `photo-${photoId}`);
        await expect(link).toHaveAccessibleName(new RegExp(`photograph ${index + 1} of ${HARBOR.length}$`, 'i'));
        await expect(link.locator('xpath=..').locator('[data-position]')).toHaveText(String(index + 1));
    }
    const chapter = page.getByRole('main').getByRole('region', { name: 'Fixture tide' });
    await expect(chapter.getByRole('heading', { level: 3 })).toHaveText('Fixture tide');
    await expect(chapter.locator('ol')).toHaveAttribute('start', '3');
    await expect(chapter.locator('ol > li > a')).toHaveCount(3);
    await expect(entry(page, P[0]).locator('xpath=..').locator('p')).toContainText('Fixture harbor title');
    // The owner's note is what shows, so the link's name keeps the description (rule 2).
    await expect(entry(page, P[0]).locator('xpath=..').locator('p')).toContainText('Fixture harbor note');
    await expect(entry(page, P[0])).toHaveAccessibleName(/^Fixture harbor title, .+, photograph 2 of 5$/);
    const end = page.getByRole('main').getByRole('link', { name: 'All bodies of work', exact: true }).last();
    await expect(end).toHaveAttribute('href', '/work#series-harbor');
});

test('an entry whose image /media can\'t serve keeps its place, text, and link, with the missing-image state', async ({ page }) => {
    await openHarbor(page);
    const broken = entry(page, BROKEN);
    await broken.scrollIntoViewIfNeeded();
    await expect(broken.locator('[data-photo="unavailable"]')).toBeVisible();
    await expect(broken.locator('img')).toHaveCount(0);
    await expect(broken).toHaveAttribute('href', viewerPath(BROKEN));
    await expect(broken).toHaveAccessibleName(/photograph 4 of 5$/i);
    for (const photoId of HARBOR.filter((item) => item !== BROKEN)) {
        const link = entry(page, photoId);
        await link.scrollIntoViewIfNeeded();
        await expect.poll(() => link.locator('img').evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
    }
});

test('nothing unpublished reaches the served HTML or the RSC payload', async ({ request }) => {
    // The capture day is a real published fact the page shows only as its year.
    expect(catalog?.content.photos.map((photo) => photo.capturedAt)).toContain(CAPTURE_DAY);
    const html = await (await request.get(`${origin()}/work/harbor`)).text();
    expect(html, 'the check reads a rendered series page').toContain('Fixture harbor');
    for (const sentinel of SENTINELS) expect(html, sentinel).not.toContain(sentinel);
    const rsc = await request.get(`${origin()}/work/harbor`, { headers: { RSC: '1' } });
    expect(rsc.headers()['content-type']).toContain('text/x-component');
    const payload = await rsc.text();
    expect(payload, 'the payload holds the series').toContain('Fixture harbor');
    for (const sentinel of SENTINELS) expect(payload, sentinel).not.toContain(sentinel);
});

test('the page passes the #1 checks, with SiteNav outside main, Work current, and no data-surface', async ({ page }) => {
    await openHarbor(page);
    await checkSurface(page, {
        entries: entries(page),
        controls: [primary(page).locator('a, button'), page.locator('#series-cover'), page.getByRole('main').getByRole('link', { name: /^(All bodies of work|Next series|Top of the page)/ })],
    });
    await expectHoverRulesGated(page);
    await expect(page.locator('main nav')).toHaveCount(0);
    await expect(primary(page).locator('[aria-current="page"]')).toHaveText(['Work']);
    await expect(page.locator('[data-surface]')).toHaveCount(0);
});

test('Tab reaches All bodies of work right after SiteNav, then the cover, Skip the photographs, the entries in order, the next series, then the end links, and Enter opens the focused photograph\'s Viewer URL', async ({ page }) => {
    await openHarbor(page);
    // The skip link, the wordmark, Home, Work, About, and the theme toggle come first.
    for (let press = 0; press < 6; press++) await page.keyboard.press('Tab');
    const hrefs: (string | null)[] = [];
    for (let press = 0; press <= HARBOR.length + 7; press++) {
        await page.keyboard.press('Tab');
        hrefs.push(await page.evaluate(() => document.activeElement?.getAttribute('href') ?? null));
    }
    expect(hrefs).toEqual(['/work#series-harbor', viewerPath(P[1]), '#series-after', ...HARBOR.map(viewerPath), '/work/single', '#series-title', '/work#series-harbor', '/', '/about']);
    await entry(page, P[0]).focus();
    await page.keyboard.press('Enter');
    // e2e/series-return.spec.ts covers the Viewer this opens and the return from it.
    await expect(page).toHaveURL(`${origin()}${viewerPath(P[0])}`);
});

/** Whether `link` sits in the viewport. */
const inView = (link: Locator) => link.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return box.top >= 0 && box.bottom <= window.innerHeight;
});

test('one tap on an entry opens its Viewer URL', async ({ page }, testInfo) => {
    test.skip(!testInfo.project.use.hasTouch, 'Touch runs on the mobile project.');
    await openHarbor(page);
    const target = entry(page, P[4]);
    await target.scrollIntoViewIfNeeded();
    expect(await inView(target)).toBe(true);
    await expectSingleTapActivates(target, () => expect(page).toHaveURL(`${origin()}${viewerPath(P[4])}`));
});
