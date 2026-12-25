import { devices, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import { publish } from '../lib/catalog/publish';
import { createTestCatalog, type TestCatalog, type TestPhotoSpec, type TestSeriesSpec } from '../lib/catalog/testing';
import { BUDGET_VARIANT_BYTES } from '../lib/perf/fixture';
import { startCatalogServer, READY_TIMEOUT, type CatalogServer } from './support/catalogServer';
import { waitForHydration } from './support/hydration';
import { expect, test } from './support/test';

// #6's size rule in the browser, for Work's covers, the series cover and Home's slide, at four widths: the width a
// photograph needs is the larger of its box's width and the box's height times the photograph's shape for
// `object-fit: cover`, and the smaller for `contain`. Times the device's pixel ratio it maps to the smallest rung at
// or above it, capped at the largest. Each image's `sizes` has to ask for that rung or one smaller, and Home's slide
// for that rung exactly. The box, the fit and the shape are read from the rendered page, so the check follows the
// stylesheet, not the module that wrote the sizes. Then layout shift through load, and through one Show more on the
// series, stays at or below 0.05 (#6's rule 8).
//
// One published fixture with decodable files: landscape, portrait and 3:1 panorama photographs, cropped to cover and
// shown whole, on a second `next start`. Each viewport opens as its own context of the desktop project, a phone's with
// a phone's user agent. Bytes are the fixture's declared AVIF and WebP sizes for the rungs asked for
// (lib/perf/fixture.ts), as first-viewport.spec.ts counts them, since the decodable files are flat colour.

// In order, but each test runs whatever failed before it, so one red screen still reports the rest. Each opens up
// to a dozen fresh contexts.
test.describe.configure({ mode: 'default', timeout: 5 * 60_000 });

const HOOK_TIMEOUT = READY_TIMEOUT + 3 * 60_000;
const KIB = 1024;
/** The fifth width's, on the growth from w1200 to w1920 carried on. */
const WIDE_BYTES = { avif: 520 * KIB, webp: 730 * KIB };
const id = (n: number) => `ph_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

type Shape = 'landscape' | 'portrait' | 'panorama';
const SHAPES: Record<Shape, { width: number; height: number }> = {
    landscape: { width: 2400, height: 1600 },
    portrait: { width: 1600, height: 2400 },
    panorama: { width: 3000, height: 1000 },
};
type Look = { shape: Shape; crop: 'cover' | 'contain' };
const looks: Look[] = [
    { shape: 'landscape', crop: 'cover' },
    { shape: 'portrait', crop: 'cover' },
    { shape: 'panorama', crop: 'cover' },
    { shape: 'landscape', crop: 'contain' },
    { shape: 'portrait', crop: 'contain' },
];
const spec = (photoId: string, look: Look): TestPhotoSpec => ({ id: photoId, ...SHAPES[look.shape], ...(look.crop === 'contain' ? { crop: 'contain' } : {}) });

/**
 * The featured series: long enough for one Show more (pages of 100). Home opens on its fifth photograph, a portrait one
 * shown whole, then the next, a landscape one cropped to cover, so its exact check covers both fits (#4, v2.0.0 B7).
 */
const LONG = Array.from({ length: 130 }, (_, n) => id(n + 1));
/** Work's other entries, by their cover: every shape and crop, on wide and narrow spans both. */
const COVERS: Look[] = [
    { shape: 'portrait', crop: 'cover' },
    { shape: 'landscape', crop: 'contain' },
    { shape: 'panorama', crop: 'cover' },
    { shape: 'portrait', crop: 'contain' },
    { shape: 'landscape', crop: 'cover' },
    { shape: 'panorama', crop: 'contain' },
    { shape: 'portrait', crop: 'cover' },
];
const others = COVERS.map((look, index) => ({ look, slug: `sizes-${index + 2}-${look.shape}-${look.crop}`, photoIds: [id(201 + 2 * index), id(202 + 2 * index)] }));
const lookOf = new Map<string, Look>([
    ...LONG.map((photoId, n) => [photoId, looks[n % looks.length]] as const),
    ...others.flatMap(({ look, photoIds }) => [[photoIds[0], look] as const, [photoIds[1], { shape: 'landscape', crop: 'cover' } as Look] as const]),
]);

/** Home's opening photograph, a portrait one shown whole, and the one after it, a landscape one cropped to cover. */
const HOME_OPENING = LONG[4];
const HOME_NEXT = LONG[5];

let catalog: TestCatalog | undefined;
let server: CatalogServer | undefined;
/** Every screen's numbers at every width, attached to the run and printed, for the PR's table. */
const report: Record<string, unknown> = {};

test.beforeAll(async () => {
    test.skip(test.info().project.name !== 'desktop', 'One fixture per run: each width opens as a context of its own.');
    test.setTimeout(HOOK_TIMEOUT);
    const series: TestSeriesSpec[] = [
        { id: 'ser_e2e-sizes-long', slug: 'sizes-long', title: 'Sizes, the featured series', photoIds: LONG, openingPhotoId: HOME_OPENING },
        ...others.map(({ slug, photoIds }) => ({ id: `ser_e2e-${slug}`, slug, title: `Sizes, ${slug}`, photoIds })),
    ];
    catalog = await createTestCatalog({
        seed: 174,
        withAssets: true,
        // The landscape and panorama photographs have the fifth width, as a set built now does.
        wide: true,
        photos: [...lookOf.entries()].map(([photoId, look]) => spec(photoId, look)),
        series,
        featuredSeriesIds: ['ser_e2e-sizes-long'],
    });
    const outcome = await publish({ dataRoot: catalog.root, actor: 'e2e', confirmLaunch: true, logger: { log: () => undefined } });
    expect(outcome.outcome, outcome.message).toBe('PUBLISHED');
    // Above the ports first-viewport.spec.ts and the other catalog specs take when E2E_CATALOG_PORT pins them.
    const base = Number(process.env.E2E_CATALOG_PORT);
    server = await startCatalogServer(catalog.root, Number.isInteger(base) && base > 0 ? base + 20 + test.info().parallelIndex : undefined);
});

test.afterAll(async () => {
    test.setTimeout(HOOK_TIMEOUT);
    if (Object.keys(report).length > 0) await test.info().attach('image-sizes.json', { body: JSON.stringify(report, null, 2), contentType: 'application/json' });
    await server?.stop();
    await catalog?.cleanup();
});

const origin = () => {
    if (!server) throw new Error('The catalog server did not start');
    return server.origin;
};

/** A phone's user agent for the phone widths: Pixel 7's, as every other phone context in the suite has. */
const PHONE_UA = devices['Pixel 7'].userAgent;

/**
 * Each width's own screen, the size of its viewport. browser.newContext() fills every option a context leaves out
 * from the project's `use`, and the desktop project's is Desktop Chrome's, whose screen is 1920x1080. A phone context
 * without a screen was a 390 px viewport on a 1920 px screen: Chromium's preload scanner resolves `width=device-width`
 * to the screen's width, so it fetched every eager image at w1920 before the page, laid out at 390, fetched the rung
 * its sizes ask for (CI runs 42014654268 and 42025281109). No phone has a screen wider than its viewport.
 */
const screenOf = (viewport: { width: number; height: number }) => ({ viewport, screen: viewport });

// Dark, as the suite's own projects paint it (playwright.config.ts), so Home's slide is the viewport.
const WIDTHS = {
    390: { ...screenOf({ width: 390, height: 844 }), deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: PHONE_UA, colorScheme: 'dark' },
    768: { ...screenOf({ width: 768, height: 1024 }), deviceScaleFactor: 2, isMobile: false, hasTouch: true, colorScheme: 'dark' },
    1280: { ...screenOf({ width: 1280, height: 800 }), deviceScaleFactor: 1, isMobile: false, hasTouch: false, colorScheme: 'dark' },
    1440: { ...screenOf({ width: 1440, height: 900 }), deviceScaleFactor: 1, isMobile: false, hasTouch: false, colorScheme: 'dark' },
} satisfies Record<number, BrowserContextOptions>;
type Width = keyof typeof WIDTHS;

type Screen = 'home' | 'work' | 'series';
const PATHS: Record<Screen, string[]> = {
    home: ['/'],
    work: ['/work'],
    // The featured series' landscape cover, and a portrait and a panorama one.
    series: ['/work/sizes-long', `/work/${others[0].slug}`, `/work/${others[2].slug}`],
};
/** The images the rule covers: Home's mounted slides, every Work cover, the series cover. */
const TARGETS: Record<Screen, string> = {
    home: '[data-photo-id] img',
    work: 'main ul > li img',
    series: '#series-cover img',
};

interface Seen {
    photoId: string;
    sizes: string;
    /** The length `sizes` picks at this viewport, and its CSS px. */
    length: string;
    sizesPx: number;
    /** The rendered box and fit, and the photograph's shape. */
    box: { width: number; height: number };
    fit: string;
    shape: number;
    /** Each candidate's nominal rung and its width descriptor. */
    candidates: { rung: number; width: number }[];
    /** The rung the browser took, from currentSrc, or null for a lazy image that hasn't started. */
    picked: number | null;
}

/** Reads each target image's sizes, box, fit and candidates, and evaluates its sizes the way the browser does. */
async function readImages(page: Page, selector: string): Promise<Seen[]> {
    return page.evaluate((target) => {
        const probe = document.createElement('div');
        probe.style.cssText = 'position: absolute; left: 0; top: 0; height: 0; visibility: hidden;';
        document.body.append(probe);
        const px = (length: string) => {
            probe.style.width = length;
            return probe.getBoundingClientRect().width;
        };
        // A source size is a media condition and a length, or a length alone. The lengths here are a vw, vh or rem
        // value, or a calc() of them; the conditions hold no commas.
        const evaluate = (sizes: string) => {
            for (const raw of sizes.split(',')) {
                const entry = raw.trim();
                const at = entry.endsWith(')') && entry.includes('calc(') ? entry.lastIndexOf('calc(') : entry.lastIndexOf(' ') + 1;
                const media = entry.slice(0, at).trim();
                const length = entry.slice(at).trim();
                if (media === '' || window.matchMedia(media).matches) return { length, sizesPx: px(length) };
            }
            return { length: '100vw', sizesPx: window.innerWidth };
        };
        const rungOf = (url: string) => Number(/\/w(\d+)\.(?:avif|webp)(?:$|\?)/.exec(new URL(url, location.href).pathname)?.[1] ?? NaN);
        const seen = [...document.querySelectorAll<HTMLImageElement>(target)].map((img) => {
            // The first AVIF source this screen matches, as the browser takes it: the fifth width's has a media condition.
            const source = [...(img.parentElement?.querySelectorAll<HTMLSourceElement>('source[type="image/avif"]') ?? [])].find((each) => each.media === '' || window.matchMedia(each.media).matches);
            const sizes = source?.getAttribute('sizes') ?? img.getAttribute('sizes') ?? '';
            const candidates = (source?.getAttribute('srcset') ?? '')
                .split(',')
                .map((part) => part.trim().split(/\s+/))
                .filter((part) => part.length === 2)
                .map(([url, descriptor]) => ({ rung: rungOf(url), width: Number.parseInt(descriptor, 10) }));
            const photo = img.closest('[data-photo-id]')?.getAttribute('data-photo-id') ?? /\/media\/(ph_[^/]+)\//.exec(source?.getAttribute('srcset') ?? '')?.[1] ?? '';
            return {
                photoId: photo,
                sizes,
                ...evaluate(sizes),
                // Layout boxes, so Home's slow zoom (a transform) doesn't count.
                box: { width: img.offsetWidth, height: img.offsetHeight },
                fit: getComputedStyle(img).objectFit,
                shape: Number(img.getAttribute('width')) / Number(img.getAttribute('height')),
                candidates,
                picked: img.currentSrc ? rungOf(img.currentSrc) : null,
            };
        });
        probe.remove();
        return seen;
    }, selector);
}

/** The smallest candidate at or above `pixels`, else the largest: the rung, by its nominal name. */
function rungFor(candidates: Seen['candidates'], pixels: number): number {
    const sorted = [...candidates].sort((a, b) => a.width - b.width);
    return (sorted.find((candidate) => candidate.width >= pixels - 0.5) ?? sorted[sorted.length - 1]).rung;
}

/** #6's rule: what the photograph needs in its box, in device px. */
function needed(image: Seen, dpr: number): number {
    const { width, height } = image.box;
    const atHeight = height * image.shape;
    return (image.fit === 'contain' ? Math.min(width, atHeight) : Math.max(width, atHeight)) * dpr;
}

interface Load {
    page: Page;
    images: Seen[];
    /** The /media files the first load asked for, with their nominal rung and format. */
    media: { photoId: string; rung: number; format: string }[];
}

async function open(browser: Browser, width: Width, path: string, selector: string): Promise<Load> {
    const context = await browser.newContext(WIDTHS[width]);
    const page = await context.newPage();
    const media: Load['media'] = [];
    page.on('request', (request) => {
        const match = /^\/media\/(ph_[^/]+)\/[^/]+\/[^/]+\/w(\d+)\.(avif|webp)$/.exec(new URL(request.url()).pathname);
        if (match) media.push({ photoId: match[1], rung: Number(match[2]), format: match[3] });
    });
    await page.goto(`${origin()}${path}`);
    await waitForHydration(page);
    await page.waitForLoadState('networkidle');
    return { page, images: await readImages(page, selector), media };
}

const short = (photoId: string) => photoId.slice(-3);
const describeLook = (photoId: string) => {
    const look = lookOf.get(photoId);
    return look ? `${look.shape} ${look.crop}` : photoId;
};

for (const screen of Object.keys(PATHS) as Screen[]) {
    test(`${screen}: each image's sizes asks for the rung #6's size rule gives its box, at 390, 768, 1280 and 1440 px`, async ({ browser }) => {
        const failures: string[] = [];
        for (const width of Object.keys(WIDTHS).map(Number) as Width[]) {
            const dpr = WIDTHS[width].deviceScaleFactor;
            for (const path of PATHS[screen]) {
                const { page, images, media } = await open(browser, width, path, TARGETS[screen]);
                try {
                    expect(images.length, `${path} at ${width} px has images to check`).toBeGreaterThan(0);
                    // Home's check covers a contain slide and a cover one, both mounted (#4, v2.0.0 B7), and an upright phone's or tablet's, whole.
                    if (screen === 'home') {
                        expect(images.map((image) => [image.photoId, image.fit]), `Home at ${width} px mounts its contain opening and the one after it`).toEqual(
                            expect.arrayContaining([[HOME_OPENING, 'contain'], [HOME_NEXT, width <= 768 ? 'contain' : 'cover']]),
                        );
                    }
                    const rows = images.map((image) => {
                        const rule = rungFor(image.candidates, needed(image, dpr));
                        const asked = rungFor(image.candidates, image.sizesPx * dpr);
                        return { image, rule, asked };
                    });
                    const bytes = media.reduce((sum, request) => sum + (BUDGET_VARIANT_BYTES[`w${request.rung}` as 'w400'] ?? WIDE_BYTES)[request.format as 'avif'], 0);
                    report[`${screen} ${path} @${width}`] = {
                        sizes: [...new Set(images.map((image) => image.sizes))],
                        images: rows.map(({ image, rule, asked }) => ({
                            photo: `${short(image.photoId)} ${describeLook(image.photoId)}`,
                            box: `${Math.round(image.box.width)}x${Math.round(image.box.height)} ${image.fit}`,
                            length: image.length,
                            rule,
                            asked,
                            picked: image.picked,
                        })),
                        requests: media.map((request) => `${short(request.photoId)} w${request.rung}.${request.format}`),
                        declaredKiB: Number((bytes / KIB).toFixed(1)),
                    };
                    console.log(`[image-sizes] ${screen} ${path} @${width} ${JSON.stringify(report[`${screen} ${path} @${width}`])}`);

                    for (const { image, rule, asked } of rows) {
                        const ladder = [...new Set(image.candidates.map((candidate) => candidate.rung))].sort((a, b) => a - b);
                        const step = ladder.indexOf(rule) - ladder.indexOf(asked);
                        const where = `${path} @${width}: ${describeLook(image.photoId)} (${short(image.photoId)}) in ${Math.round(image.box.width)}x${Math.round(image.box.height)} ${image.fit}, sizes ${image.length}`;
                        // Home's slide takes the rule's rung exactly; anything else that rung or one smaller, never larger.
                        if (screen === 'home' ? step !== 0 : step < 0 || step > 1) failures.push(`${where} asks for w${asked}, the rule's rung is w${rule}`);
                        // What this context fetched, not currentSrc: the bytes are the claim, and currentSrc can still show
                        // a larger rung an earlier pick fetched, after the image picked again. Every request counts, in
                        // the order it was made. A series thumbnail of the same photograph is smaller than its cover, so
                        // it counts too.
                        const fetched = media.filter((request) => request.photoId === image.photoId).map((request) => request.rung);
                        for (const rung of fetched) if (ladder.indexOf(rung) > ladder.indexOf(rule)) failures.push(`${where} fetched w${rung}, over the rule's w${rule} (its requests: ${fetched.map((each) => `w${each}`).join(', ')})`);
                    }
                } finally {
                    await page.context().close();
                }
            }
        }
        expect(failures, failures.join('\n')).toEqual([]);
    });
}

test('the fifth width goes to Home and the photograph page on a large screen, and never to a phone, a cover or a sequence', async ({ browser }) => {
    const LARGE = { ...screenOf({ width: 2560, height: 1440 }), deviceScaleFactor: 1, colorScheme: 'dark' } satisfies BrowserContextOptions;
    const SIDEWAYS = { ...WIDTHS[390], ...screenOf({ width: 844, height: 390 }) } satisfies BrowserContextOptions;
    const rungs = async (options: BrowserContextOptions, path: string) => {
        const context = await browser.newContext(options);
        const page = await context.newPage();
        const seen: number[] = [];
        page.on('request', (request) => seen.push(Number(/^\/media\/.*\/w(\d+)\.(?:avif|webp)$/.exec(new URL(request.url()).pathname)?.[1] ?? 0)));
        try {
            await page.goto(`${origin()}${path}`);
            await waitForHydration(page);
            await page.waitForLoadState('networkidle');
            return Math.max(...seen);
        } finally {
            await context.close();
        }
    };
    const photograph = `/work/sizes-long/photo/${HOME_NEXT}`;
    // The photograph leaves room for the bar and the words, so there it's a sharp large screen that draws that wide.
    expect([await rungs(LARGE, '/'), await rungs({ ...LARGE, deviceScaleFactor: 2 }, photograph)]).toEqual([2560, 2560]);
    for (const path of ['/work', '/work/sizes-long']) expect(await rungs(LARGE, path), path).toBeLessThanOrEqual(1920);
    for (const phone of [WIDTHS[390], SIDEWAYS]) for (const path of ['/', photograph]) expect(await rungs(phone, path), `${path} at ${phone.viewport.width}`).toBeLessThanOrEqual(1920);
});

test("a photograph's file says its size, so a browser can tell how much is left", async ({ request }) => {
    const html = await (await request.get(`${origin()}/work`)).text();
    const file = /\/media\/[^" ,]+\.avif/.exec(html)![0];
    // Next drops a handler's own Content-Length (lib/http/contentLength.ts).
    for (const answer of [await request.get(`${origin()}${file}`), await request.head(`${origin()}${file}`)]) {
        const headers = answer.headers();
        expect(Number(headers['content-length'])).toBe((await (await request.get(`${origin()}${file}`)).body()).length);
        expect([headers['transfer-encoding'], headers['x-body-bytes']]).toEqual([undefined, undefined]);
    }
});

test('Work: the first two covers load at once, only the first at high priority, the rest lazily (#3)', async ({ browser }) => {
    const { page } = await open(browser, 1280, '/work', TARGETS.work);
    try {
        const attributes = await page.locator(TARGETS.work).evaluateAll((images) => images.map((img) => [img.getAttribute('loading'), img.getAttribute('fetchpriority')]));
        // The second at low priority, so the lead has the link first (#172's LCP bar).
        expect(attributes).toEqual(attributes.map((_, index) => [index < 2 ? 'eager' : 'lazy', index === 0 ? 'high' : index === 1 ? 'low' : null]));
    } finally {
        await page.context().close();
    }
});

test('Work at 375 px and DPR 2: no landscape or portrait cover asks for more than the 800w rung (#3)', async ({ browser }) => {
    const context = await browser.newContext({ ...screenOf({ width: 375, height: 812 }), deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: PHONE_UA, colorScheme: 'dark' });
    const page = await context.newPage();
    const fetched: { photoId: string; rung: number }[] = [];
    page.on('request', (request) => {
        const match = /^\/media\/(ph_[^/]+)\/[^/]+\/[^/]+\/w(\d+)\.(?:avif|webp)$/.exec(new URL(request.url()).pathname);
        if (match) fetched.push({ photoId: match[1], rung: Number(match[2]) });
    });
    try {
        await page.goto(`${origin()}/work`);
        await waitForHydration(page);
        await page.waitForLoadState('networkidle');
        // A stated exception to #3's 800w cap: a 3:1 panorama cropped to cover is 2.25 boxes wide, so even a rung under
        // the rule's it asks for 1200w here. Panoramas are left out of this case, and only of this one.
        const images = (await readImages(page, TARGETS.work)).filter((image) => lookOf.get(image.photoId)?.shape !== 'panorama');
        expect(images.length).toBeGreaterThan(4);
        for (const image of images) {
            expect(rungFor(image.candidates, image.sizesPx * 2), `${describeLook(image.photoId)}: ${image.length}`).toBeLessThanOrEqual(800);
            const rungs = fetched.filter((other) => other.photoId === image.photoId).map((request) => request.rung);
            for (const rung of rungs) expect(rung, `${describeLook(image.photoId)} (${short(image.photoId)}), its requests: ${rungs.map((each) => `w${each}`).join(', ')}`).toBeLessThanOrEqual(800);
        }
    } finally {
        await context.close();
    }
});

// A phone applies `width=device-width` only once it has read the viewport meta, so a preload or an image before it would
// be picked at the default 980 px layout. Each preload's imagesizes matching its <picture> is first-viewport.spec.ts's
// and ResponsivePhoto.test.tsx's.
test('each server HTML puts the viewport meta before every image preload, source and img', async ({ request }) => {
    for (const path of [...PATHS.home, ...PATHS.work, ...PATHS.series]) {
        const html = await (await request.get(`${origin()}${path}`)).text();
        const viewport = html.search(/<meta\b[^>]*\bname="viewport"/i);
        expect(viewport, `${path} has a viewport meta`).toBeGreaterThan(-1);
        const first = html.search(/<link\b[^>]*\bas="image"|<source\b|<img\b/i);
        expect(first, `${path} has an image`).toBeGreaterThan(-1);
        expect(viewport, `${path}: the viewport meta at ${viewport}, the first image preload, source or img at ${first}`).toBeLessThan(first);
    }
});

test('Work at 390 px and DPR 3: a 3:2 cover asks for w1200, the rung under the rule\'s w1920 (rule 5, #172\'s LCP bar)', async ({ browser }) => {
    const { page, images } = await open(browser, 390, '/work', TARGETS.work);
    try {
        const landscape = images.filter((image) => lookOf.get(image.photoId)?.shape === 'landscape' && image.fit === 'cover');
        expect(landscape.length).toBeGreaterThan(0);
        for (const image of landscape) {
            expect(rungFor(image.candidates, needed(image, 3)), 'the rule\'s rung').toBe(1920);
            expect(rungFor(image.candidates, image.sizesPx * 3), image.length).toBe(1200);
        }
    } finally {
        await page.context().close();
    }
});

for (const width of [1280, 1440] as const) {
    // The width the photograph is drawn at in its box: the box's for a cover crop, less for a photograph shown whole.
    test(`Work at ${width} px and DPR 1: every cover asks for a file at least as wide as it's drawn (the rung-down is for phones)`, async ({ browser }) => {
        const { page, images } = await open(browser, width, '/work', TARGETS.work);
        try {
            expect(images.length).toBeGreaterThan(4);
            for (const image of images) {
                const asked = rungFor(image.candidates, image.sizesPx);
                const file = image.candidates.find((candidate) => candidate.rung === asked)?.width ?? 0;
                const drawn = Math.min(needed(image, 1), Math.max(...image.candidates.map((candidate) => candidate.width)));
                expect(file, `${describeLook(image.photoId)} drawn ${Math.round(drawn)} px wide asks for w${asked} (${image.length})`).toBeGreaterThanOrEqual(drawn);
            }
        } finally {
            await page.context().close();
        }
    });
}

test('the photograph page fetches a file as wide as the photograph is drawn, on every size of screen', async ({ browser }) => {
    test.slow();
    for (const [w, h, dpr] of [[768, 1024, 2], [1024, 768, 1], [1024, 1366, 1], [1280, 720, 2], [1280, 800, 1], [1440, 900, 1], [1920, 1080, 1], [2560, 1440, 1]]) {
        const context = await browser.newContext({ ...screenOf({ width: w, height: h }), deviceScaleFactor: dpr, colorScheme: 'dark' });
        const page = await context.newPage();
        try {
            await page.goto(`${origin()}/work/sizes-long/photo/${HOME_NEXT}`);
            await waitForHydration(page);
            const [image] = await readImages(page, '[data-viewer-current] img');
            const drawn = needed(image, dpr);
            const picked = image.candidates.find((candidate) => candidate.rung === image.picked)!.width;
            expect(picked, `${w}x${h} at ${dpr}: drawn at ${Math.round(drawn)} device px`).toBeGreaterThanOrEqual(Math.min(drawn - 0.5, Math.max(...image.candidates.map((candidate) => candidate.width))));
        } finally {
            await context.close();
        }
    }
});

/** Collects layout shifts from the first paint, each with whether input came just before it. */
async function watchShifts(page: Page): Promise<void> {
    await page.addInitScript(() => {
        const shifts: { value: number; recent: boolean }[] = [];
        (window as unknown as { __shifts: typeof shifts }).__shifts = shifts;
        new PerformanceObserver((list) => {
            for (const entry of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) shifts.push({ value: entry.value, recent: entry.hadRecentInput });
        }).observe({ type: 'layout-shift', buffered: true });
    });
}

const shiftTotal = (page: Page) =>
    page.evaluate(() => (window as unknown as { __shifts: { value: number; recent: boolean }[] }).__shifts.filter((shift) => !shift.recent).reduce((sum, shift) => sum + shift.value, 0));

/** Scrolls to the end in viewport steps, so every lazy image starts and lands, and waits for the network. */
async function scrollThrough(page: Page): Promise<void> {
    for (let i = 0; i < 40; i++) {
        const done = await page.evaluate(() => {
            window.scrollBy(0, window.innerHeight * 0.9);
            return window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1;
        });
        await page.waitForTimeout(100);
        if (done) break;
    }
    await page.waitForLoadState('networkidle');
}

for (const width of Object.keys(WIDTHS).map(Number) as Width[]) {
    test(`layout shift on Work through load, and on the series through load and one Show more, stays at or below 0.05 at ${width} px`, async ({ browser }) => {
        const context = await browser.newContext(WIDTHS[width]);
        const page = await context.newPage();
        await watchShifts(page);
        try {
            await page.goto(`${origin()}/work`);
            await waitForHydration(page);
            await scrollThrough(page);
            const work = await shiftTotal(page);

            await page.goto(`${origin()}/work/sizes-long`);
            await waitForHydration(page);
            await page.waitForLoadState('networkidle');
            const more = page.getByRole('button', { name: 'Show more photographs' });
            await more.focus();
            await page.keyboard.press('Enter');
            await expect(page.getByRole('main').locator('ol > li > a')).toHaveCount(LONG.length);
            await scrollThrough(page);
            const series = await shiftTotal(page);

            report[`layout shift @${width}`] = { work: Number(work.toFixed(4)), series: Number(series.toFixed(4)) };
            console.log(`[image-sizes] layout shift @${width} ${JSON.stringify(report[`layout shift @${width}`])}`);
            expect(work, 'Work').toBeLessThanOrEqual(0.05);
            expect(series, 'the series, through one Show more').toBeLessThanOrEqual(0.05);
        } finally {
            await context.close();
        }
    });
}
