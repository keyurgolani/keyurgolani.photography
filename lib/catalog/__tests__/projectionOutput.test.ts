// @vitest-environment node
import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { homeRouteOf, homeSeriesPhotosFrom, type HomeActiveCatalog } from '../projections/home';
import { createCatalogReader, createRouteBuilder, type CatalogContent, type CatalogReader, type RouteBuilder } from '../reader';
import { buildTestCatalog, type TestCatalogContent } from '../testing';
import type { RevisionContent } from '../types';

// The bytes every screen projection serializes, pinned. Visitors get these
// objects as JSON (props and API bodies), so key order and every value
// count, not only what toEqual() compares. The fixture walks each guard:
// canonical and former slugs, a continuation page, chapters, covers, a
// pending description, and hand-written revisions with a broken set, a bad
// LQIP or focal point, a repeated series ID, a zero count, and a slug the
// route refuses. A pure refactor of lib/catalog/projections keeps every hash.
// A change that means to move a screen's output updates the hash here, and
// its PR says which screen moved and why.

const id = (n: number) => `ph_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const LONG = Array.from({ length: 103 }, (_, n) => id(n + 1));
const SHORT = Array.from({ length: 4 }, (_, n) => id(n + 201));
const DRAFT = [id(301)];
const REVISION = `rev_${'c'.repeat(64)}`;
const PROFILE = 'p_00000000000000a1';
const publicRoutes = createRouteBuilder();
const previewRoutes = createRouteBuilder({ basePath: '/preview/fixture' });

let fixture: TestCatalogContent;

beforeAll(async () => {
    fixture = await buildTestCatalog({
        seed: 91,
        profileId: PROFILE,
        photos: [
            {
                id: LONG[0],
                title: 'Pinned title one',
                caption: 'Pinned caption one.',
                accent: '#c08040',
                location: 'Pinned location one',
                capturedAt: '2022-05-06',
                focalPoint: { x: 0.25, y: 0.75 },
                crop: 'contain',
                technical: { ISO: '200', Model: 'Pinned Model', FNumber: '2.8', Make: 'Pinned Make' },
            },
            { id: LONG[1], alt: { kind: 'decorative' }, location: '  Pinned location two  ' },
            { id: LONG[2], alt: null },
            { id: LONG[3], capturedDate: null, technical: {} },
            ...LONG.slice(4).map((photoId) => ({ id: photoId })),
            ...SHORT.map((photoId, n) => ({ id: photoId, title: `Pinned short ${n + 1}` })),
            { id: DRAFT[0] },
        ],
        series: [
            {
                id: 'ser_pinned-long',
                slug: 'pinned-long',
                slugAliases: ['old-pinned-long'],
                title: 'Pinned long series',
                shortStatement: 'Pinned short statement.',
                statement: 'Pinned statement, first.\n\n  Second <b>paragraph</b>.  ',
                accent: '#a0b0c0',
                photoIds: [LONG[3], LONG[0], LONG[2], LONG[1], ...LONG.slice(4)],
                openingPhotoId: LONG[2],
                cover: { photoId: LONG[0], focalPoint: { x: 0.4, y: 0.6 } },
                chapters: [
                    { id: 'ch-one', title: 'Pinned chapter one', startPhotoId: LONG[2] },
                    { id: 'ch-two', title: 'Pinned chapter two', startPhotoId: LONG[101] },
                ],
            },
            { id: 'ser_pinned-short', slug: 'pinned-short', title: 'Pinned short series', photoIds: SHORT, cover: { photoId: SHORT[1] } },
            { id: 'ser_pinned-draft', slug: 'pinned-draft', photoIds: DRAFT, visibility: 'draft' },
        ],
        featuredSeriesIds: ['ser_pinned-long', 'ser_pinned-short'],
    });
}, 60_000);

/** The candidate as a published revision holds it: the pending photo described. */
function revisionContent(): RevisionContent {
    const content = structuredClone(fixture.content);
    for (const photo of content.photos) if (photo.alt.kind === 'pending') photo.alt = { kind: 'described', text: 'Pinned description, reviewed.' };
    return content as RevisionContent;
}

function photoIn(content: CatalogContent, photoId: string) {
    const photo = content.photos.find((entry) => entry.id === photoId);
    if (!photo) throw new Error(`No ${photoId}`);
    return photo;
}

/** Hand-written revisions, each reaching a guard compile never trips. */
const HAND_WRITTEN: Record<string, (content: CatalogContent) => void> = {
    'broken sets and bad fields': (content) => {
        photoIn(content, LONG[0]).lqip = 'data:image/png;base64,AAAA';
        photoIn(content, LONG[2]).variants.w800.webp.url = '/assets/photos/elsewhere.webp';
        photoIn(content, LONG[3]).width = 0;
        (photoIn(content, LONG[1]) as { focalPoint: unknown }).focalPoint = { x: 2, y: 0.5 };
        (photoIn(content, SHORT[0]).variants.w1200.avif as { bytes: unknown }).bytes = 1.5;
        content.series[1].cover = { photoId: LONG[5] };
    },
    'a repeated series ID': (content) => {
        content.series.push({ ...structuredClone(content.series[0]), slug: 'pinned-long-again', slugAliases: [] });
    },
    'a zero count': (content) => {
        content.series[0].derived.photoCount = 0;
    },
    'a slug the route refuses': (content) => {
        content.series[0].slug = 'Pinned-Long';
    },
    'no member that resolves': (content) => {
        content.series[1].photoIds = [DRAFT[0]];
    },
};

function contents(): [string, CatalogContent][] {
    const cases: [string, CatalogContent][] = [['revision', revisionContent()], ['candidate', structuredClone(fixture.content)]];
    for (const [name, edit] of Object.entries(HAND_WRITTEN)) {
        const content = revisionContent();
        edit(content);
        cases.push([name, content]);
    }
    return cases;
}

function slugsOf(content: CatalogContent): string[] {
    return [...content.series.flatMap((series) => [series.slug, ...series.slugAliases]), 'pinned-unknown', 'Pinned-Long', 'pinned-long-again'];
}

function photoIdsOf(content: CatalogContent): string[] {
    return [...content.photos.map((photo) => photo.id), DRAFT[0], id(999)];
}

const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function served(reader: CatalogReader): HomeActiveCatalog {
    return { state: 'ok', reader };
}

/** Every series ID a Home loop request could name: each the content holds, the draft's, and an unknown one. */
function seriesIdsOf(content: CatalogContent): string[] {
    return [...new Set([...content.series.map((series) => series.id), 'ser_pinned-draft', 'ser_pinned-unknown'])];
}

async function screens(routes: RouteBuilder): Promise<Record<string, unknown[]>> {
    const out: Record<string, unknown[]> = { home: [], homeLoop: [], work: [], series: [], continuation: [], viewer: [] };
    for (const [name, content] of contents()) {
        const reader = createCatalogReader(content, { revisionId: REVISION, revisionNumber: 4 });
        // Home starting on each featured series in turn: a pick past the loop's end opens on its first.
        for (const start of [0, 1]) out.home.push([name, start, homeRouteOf(served(reader), routes, () => start)]);
        for (const seriesId of seriesIdsOf(content)) {
            for (const photoId of photoIdsOf(content)) out.homeLoop.push([name, seriesId, photoId, await homeSeriesPhotosFrom(async () => served(reader), seriesId, photoId, REVISION)]);
        }
        out.work.push([name, reader.getWorkSummaries(routes)]);
        for (const slug of slugsOf(content)) {
            const page = reader.getSeriesPage(slug, routes);
            out.series.push([name, slug, page]);
            let next = page.kind === 'ok' ? page.page.nextHref : null;
            while (next !== null) {
                const cursor = next.slice(next.lastIndexOf('/') + 1);
                const continued = reader.getSeriesContinuation(slug, cursor, routes);
                out.continuation.push([name, slug, cursor, continued]);
                next = continued.kind === 'ok' ? continued.page.nextHref : null;
            }
            for (const photoId of photoIdsOf(content)) out.viewer.push([name, slug, photoId, reader.getViewerPhoto(slug, photoId)]);
            // #6's deep entry: ?photo= of the last photograph (the second page), of the first, of another series', and of an
            // unknown one, then Show earlier's walk back through each page's prevHref.
            for (const photoId of [LONG[102], LONG[0], SHORT[0], id(999)]) {
                const deep = reader.getSeriesPage(slug, routes, { photoId });
                out.series.push([name, slug, photoId, deep]);
                let prev = deep.kind === 'ok' ? deep.page.prevHref : null;
                while (prev !== null) {
                    const cursor = prev.slice(prev.lastIndexOf('/') + 1);
                    const earlier = reader.getSeriesContinuation(slug, cursor, routes);
                    out.continuation.push([name, slug, cursor, earlier]);
                    prev = earlier.kind === 'ok' ? earlier.page.prevHref : null;
                }
            }
        }
    }
    // Home's empty state: no featured series resolves. Only Home reads the site record's featured list.
    const empty = revisionContent();
    empty.site.featuredSeriesIds = ['ser_pinned-draft', 'ser_pinned-unknown'];
    out.home.push(['nothing featured resolves', 0, homeRouteOf(served(createCatalogReader(empty, { revisionId: REVISION, revisionNumber: 4 })), routes, () => 0)]);
    return out;
}

describe('every screen projection serializes byte for byte as pinned', () => {
    it('on the public routes', async () => {
        const out = await screens(publicRoutes);
        expect(Object.fromEntries(Object.entries(out).map(([screen, values]) => [screen, sha256(values)]))).toEqual({
            // v1.5.0: Home plays every featured series as a loop from the one it picks, so a refused first one is skipped.
            // v2.0.0: each record carries its photograph's crop (#4), here and in the loop's windows.
            // Each featured series names its cover, so Home knows when the photograph on screen is it.
            home: '1a395a5929da1b70918ba7e8d7998f645d573c89b8b90df28d801adcce2106fd',
            // v1.6.0 removed v1.4.0's records route, and its pin, homePhotos, with it.
            homeLoop: '5999cf58decb7068fd1c216d131a9fddb125ae81192d61dcf9477a96beb6f889',
            // A cover with no focal point of its own says so, `unfocused`; without that field the pin is what it was.
            // Round four: the first two covers carry their soft preview, `lqip`.
            work: '081de7e721bc21f0546454af99aac6167630feed2ada54fd5c05aa7dccd4bbe0',
            // v2.0.0: the cover carries its photograph's title, and 'Pinned-Long' answers a 308, not a not-found.
            // v2.0.0: each page carries prevHref (null on the first) and focusPhotoId (null without ?photo=), and the walk
            // adds ?photo= pages for the second page, the first, another series' photograph and an unknown one.
            // Each entry carries its photograph's `caption`, the owner's note, here and in the continuation.
            // The page names the next series, `next`, with its slug and its cover's public image; without those two the pin is what it was.
            // The share image is the cover's 1200 by 630 picture, no longer its 1200 px WebP.
            // Round four: the series' places carry how many photographs name one (placedCount).
            series: '788757d9043a64bede601a9601a36f623f47a765c53b91452b0a20aca918293e',
            // v2.0.0: each continuation page carries prevHref for Show earlier, and the walk follows it back from each ?photo= page.
            continuation: 'a3be1f664237093278957ccc9b463140302fdc9da8fcae996f56c465458885fd',
            // v2.0.0: a letter-case variant, and a published photo under any other slug in shape, answer a 308 to its one home.
            // #178: each redirect says why, `case`, `alias` or `moved`, for the Viewer's intercepted route.
            // The share image is the photograph's 1200 by 630 picture, as on the series page.
            // The last photograph names the next series.
            // Each photograph names the series' first and last, which Home and End go to.
            viewer: '597518d491e968a1c153f226ade1d7ef196e567276e4cefcd75d61927387b55d',
        });
    });

    it('on a preview route builder', async () => {
        const out = await screens(previewRoutes);
        expect(Object.fromEntries(Object.entries(out).map(([screen, values]) => [screen, sha256(values)]))).toEqual({
            // v2.0.0: as on the public routes.
            home: 'bd9bcb0783ba723bb73fc41a6cdab0398e83a88ff80089fecf815b851d8db544',
            homeLoop: '5999cf58decb7068fd1c216d131a9fddb125ae81192d61dcf9477a96beb6f889',
            work: '39b282f1b5027d4899edc6a636d744e5b495b896e906e3704e86dc7964ce014e',
            // 16-2: a series page's continuation path comes from the route builder, so a preview's points at its own mirror.
            // v2.0.0: as on the public routes.
            series: 'de3799001e9b8a24224d3ac5f64e09d1a89be267234716b6e9b44b2ea0e7fd0a',
            continuation: 'f703e4d9a93da81c077cb1ef639c8ce1f49e7e243a029bdd64444493dffa0f26',
            // #178: as on the public routes.
            viewer: '597518d491e968a1c153f226ade1d7ef196e567276e4cefcd75d61927387b55d',
        });
    });

    // 16-2: a public page's continuation names the public endpoint, a preview's names the preview's mirror of it.
    it("points a series page's continuation at the builder's own catalog endpoint", async () => {
        const nextOf = (out: Record<string, unknown[]>) =>
            out.series.map((entry) => ((entry as unknown[]).at(-1) as { kind: string; page?: { nextHref: string | null } }).page?.nextHref ?? null).filter((href): href is string => href !== null);
        const [pub, pre] = [nextOf(await screens(publicRoutes)), nextOf(await screens(previewRoutes))];
        expect(pub.length).toBeGreaterThan(0);
        expect(pub.every((href) => href.startsWith('/api/catalog/series/'))).toBe(true);
        expect(pre).toEqual(pub.map((href) => `/preview/fixture${href}`));
    });

    it('walks every kind of answer, so the pins cover each guard', async () => {
        const out = await screens(publicRoutes);
        const kinds = (values: unknown[]) => new Set(values.map((entry) => ((entry as unknown[]).at(-1) as { kind: string }).kind));
        expect(kinds(out.home)).toEqual(new Set(['home']));
        expect(out.home.some((entry) => ((entry as unknown[]).at(-1) as { home: { featuredSeries: unknown } }).home.featuredSeries === null)).toBe(true);
        expect(kinds(out.homeLoop)).toEqual(new Set(['ok', 'not-found']));
        expect(kinds(out.series)).toEqual(new Set(['ok', 'redirect', 'not-found']));
        expect(kinds(out.continuation)).toEqual(new Set(['ok']));
        expect(kinds(out.viewer)).toEqual(new Set(['ok', 'redirect', 'not-found']));
        const json = JSON.stringify(out);
        // A deep page names its photograph and the page before it, and the walk back reaches the first page.
        expect(out.series.some((entry) => ((entry as unknown[]).at(-1) as { page?: { focusPhotoId: string | null; prevHref: string | null } }).page?.focusPhotoId === LONG[102])).toBe(true);
        expect(out.series.some((entry) => typeof ((entry as unknown[]).at(-1) as { page?: { prevHref: string | null } }).page?.prevHref === 'string')).toBe(true);
        expect(out.continuation.some((entry) => ((entry as unknown[]).at(-1) as { page?: { entries: { position: number }[] } }).page?.entries[0].position === 1)).toBe(true);
        for (const fragment of ['"image":null', '"cover":null', '"lqip":"data:image/webp', '"descriptionPending":true', '"startPosition":102', '"featuredSeries":null', '"followingSeries":[']) {
            expect(json, fragment).toContain(fragment);
        }
    });
});
