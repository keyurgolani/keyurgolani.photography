import { render, screen } from '@testing-library/react';
import type { ResolvingMetadata } from 'next';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { VARIANT_BYTES } from '@/lib/catalog/__tests__/catalogFixtures';
import { publishedHomeOf, type PublishedHome } from '@/lib/catalog/projections/home';
import type { ActiveCatalog } from '@/lib/catalog/public-reader';
import { createCatalogReader, createRouteBuilder } from '@/lib/catalog/reader';
import { createTestCatalog, type TestCatalog } from '@/lib/catalog/testing';
import type { RevisionContent } from '@/lib/catalog/types';

const active = vi.hoisted(() => ({ catalog: null as unknown, reads: 0 }));
const portraitSource = vi.hoisted(() => ({ view: null as unknown, names: [] as string[] }));

// About's portrait as the site config folder gives it, read once a request.
vi.mock('@/lib/siteConfig/portraitVariants', () => ({
    aboutPortraitView: async (name: string) => {
        portraitSource.names.push(name);
        return portraitSource.view;
    },
}));

vi.mock('@/lib/catalog/public-reader', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/lib/catalog/public-reader')>();
    return {
        ...actual,
        getActiveCatalog: async () => {
            active.reads += 1;
            return active.catalog;
        },
    };
});

// A stand-in that shows what Home rendered with.
vi.mock('@/components/home/CatalogHome', () => ({
    default: ({ home, portrait }: { home: PublishedHome; portrait: unknown }) => (
        <div data-testid="catalog-home" data-home={JSON.stringify(home)} data-portrait={JSON.stringify(portrait)} />
    ),
}));

const { default: HomePage, dynamic, generateMetadata } = await import('../page');
const { resetHomeStartPickForTests } = await import('@/lib/catalog/homePick');
const { CatalogUnavailableError } = await import('@/lib/catalog/public-reader');

let catalog: TestCatalog;

beforeAll(async () => {
    catalog = await createTestCatalog({ variantBytes: VARIANT_BYTES, seed: 4, photos: 4, series: [{ slug: 'fixture-a', photos: 3 }, { slug: 'fixture-b' }] });
});

afterAll(async () => {
    await catalog.cleanup();
});

beforeEach(() => {
    active.reads = 0;
    portraitSource.view = null;
    portraitSource.names.length = 0;
});

/** What `aboutPortraitView` returns for a usable portrait. The page passes it on as is. */
const PORTRAIT_VIEW = {
    asset: { width: 1600, height: 2000, variants: { w400: { avif: { url: '/about/portrait/t/w400.avif', width: 400 }, webp: { url: '/about/portrait/t/w400.webp', width: 400 } } } },
    alt: 'A stand-in portrait',
    focalPoint: { x: 50, y: 32 },
};

const REVISION = `rev_${'c'.repeat(64)}`;

const ACTIVATION = { revisionId: REVISION, revisionNumber: 2, activationId: 'act_fixture', activatedAt: null };

function served(state: 'ok' | 'degraded', content = structuredClone(catalog.content) as RevisionContent) {
    const reader = createCatalogReader(content, { revisionId: REVISION, revisionNumber: 2 });
    return { state, reader, active: ACTIVATION } satisfies ActiveCatalog;
}

const renderedHome = () => JSON.parse(screen.getByTestId('catalog-home').getAttribute('data-home')!) as PublishedHome;

describe("Home's metadata", () => {
    // The layout's share image, which Next hands a page as its parent's.
    const SITE_IMAGES = [{ url: 'https://photos.example.test/opengraph-image' }];
    const metadataOf = () => generateMetadata({}, Promise.resolve({ openGraph: { images: SITE_IMAGES } }) as unknown as ResolvingMetadata);
    afterEach(() => vi.unstubAllEnvs());

    it("states its address and shares Work's first cover", async () => {
        vi.stubEnv('SITE_URL', 'https://photos.example.test');
        active.catalog = served('ok');
        expect(await metadataOf()).toEqual({
            alternates: { canonical: '/' },
            openGraph: { siteName: 'Keyur Golani Photography', type: 'website', url: '/', images: [{ url: expect.stringMatching(/^\/media\/.+\/share1-(whole|50-50)\.jpg$/), width: 1200, height: 630, alt: expect.stringMatching(/\S/) }] },
        });
    });

    it("keeps the site's share image when no cover can be shown", async () => {
        vi.stubEnv('SITE_URL', 'https://photos.example.test');
        const content = structuredClone(catalog.content) as RevisionContent;
        for (const series of content.series) series.cover = { photoId: 'ph_none' };
        active.catalog = served('ok', content);
        expect(await metadataOf()).toMatchObject({ openGraph: { images: SITE_IMAGES } });
    });

    it('is empty without a valid SITE_URL, and while the catalog is unavailable', async () => {
        vi.stubEnv('SITE_URL', '');
        active.catalog = served('ok');
        expect(await metadataOf()).toEqual({});
        vi.stubEnv('SITE_URL', 'https://photos.example.test');
        active.catalog = { state: 'unavailable', reason: 'not-published' } satisfies ActiveCatalog;
        expect(await metadataOf()).toEqual({});
    });
});

describe('app/page', () => {
    it('renders per request', () => {
        expect(dynamic).toBe('force-dynamic');
    });

    for (const state of ['ok', 'degraded'] as const) {
        it(`renders the catalog Home from the served revision when the catalog is ${state}`, async () => {
            const { reader } = (active.catalog = served(state));
            render(await HomePage());
            const home = renderedHome();
            const expected = publishedHomeOf({ revisionId: REVISION, site: reader.site, listSeries: reader.listSeries, photosOf: reader.photosOf }, createRouteBuilder());
            expect(home).toEqual(JSON.parse(JSON.stringify(expected)));
            expect(home.catalogRevision).toBe(REVISION);
            expect(home.featuredSeries?.href).toBe('/work/fixture-a');
            expect(active.reads).toBe(1);
        });
    }

    it('starts on the featured series the server render picks, here the test-only scripted pick, with the rest after it', async () => {
        const content = structuredClone(catalog.content) as RevisionContent;
        content.site.featuredSeriesIds = content.series.map((series) => series.id);
        active.catalog = served('ok', content);
        vi.stubEnv('PHOTOGRAPHY_TEST_HOME_PICK', '1,0,1');
        resetHomeStartPickForTests();
        try {
            const starts: [string | undefined, string[] | undefined][] = [];
            for (let load = 0; load < 3; load++) {
                const view = render(await HomePage());
                const home = renderedHome();
                starts.push([home.featuredSeries?.slug, home.followingSeries?.map((series) => series.slug)]);
                view.unmount();
            }
            expect(starts).toEqual([
                ['fixture-b', ['fixture-a']],
                ['fixture-a', ['fixture-b']],
                ['fixture-b', ['fixture-a']],
            ]);
        } finally {
            vi.unstubAllEnvs();
        }
    });

    it('renders the catalog Home\'s empty state when nothing is featured', async () => {
        const content = structuredClone(catalog.content) as RevisionContent;
        content.site.featuredSeriesIds = [];
        active.catalog = served('ok', content);
        render(await HomePage());
        expect(renderedHome()).toEqual({ catalogRevision: REVISION, featuredSeries: null });
    });

    it("gives Home About's portrait for the intro and the badge, read on each request, or null without one", async () => {
        const { artist } = await import('@/data/artist');
        active.catalog = served('ok');
        portraitSource.view = PORTRAIT_VIEW;
        const first = render(await HomePage());
        expect(JSON.parse(screen.getByTestId('catalog-home').getAttribute('data-portrait')!)).toEqual(PORTRAIT_VIEW);
        first.unmount();
        portraitSource.view = null;
        const second = render(await HomePage());
        expect(JSON.parse(screen.getByTestId('catalog-home').getAttribute('data-portrait')!)).toBeNull();
        second.unmount();
        expect(portraitSource.names).toEqual(Array(2).fill(artist.profile.name));
    });

    /** The error is thrown as the page renders, after the copy of the error page sent ahead of it (Failed). */
    const rendered = async () => renderToStaticMarkup(await HomePage());

    it("reads no portrait for an unavailable catalog, which throws first", async () => {
        active.catalog = { state: 'unavailable', reason: 'catalog-unreadable' } satisfies ActiveCatalog;
        await expect(rendered()).rejects.toBeInstanceOf(CatalogUnavailableError);
        expect(portraitSource.names).toEqual([]);
    });

    // not-published: no data root, or nothing published yet. #13's slice E left no legacy Home to fall back to.
    for (const reason of ['not-published', 'catalog-unreadable', 'active-unreadable', 'revision-unreadable'] as const) {
        it(`throws CatalogUnavailableError for app/error.tsx when the catalog is unavailable (${reason}), never a photo list`, async () => {
            active.catalog = { state: 'unavailable', reason } satisfies ActiveCatalog;
            const page = rendered();
            await expect(page).rejects.toBeInstanceOf(CatalogUnavailableError);
            await expect(page).rejects.toMatchObject({ reason });
        });
    }
});
