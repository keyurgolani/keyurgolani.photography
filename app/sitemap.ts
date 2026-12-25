import type { MetadataRoute } from 'next';
import { connection } from 'next/server';
import { getActiveCatalog, publicRoutes, type ActiveCatalog } from '@/lib/catalog/public-reader';
import { getMetadataBase } from '@/lib/site/config';
import { largestFile } from '@/lib/site/structuredData';

// Per request, never at build: the image builds with no data root, and SITE_URL is read when the server starts.
export const dynamic = 'force-dynamic';

/**
 * The visitor routes the site serves now, on SITE_URL's origin: Home, then
 * Work and each published series in Work order with a revision served, each
 * followed by its photographs' own pages with their pictures, then
 * About. While the catalog is unavailable, nothing published included, it
 * lists Home and About only, rather than failing.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
    await connection();
    const base = getMetadataBase();
    const catalog = await getActiveCatalog();
    const at = (path: string) => new URL(path, base).toString();
    const middle = catalog.state === 'unavailable' ? [] : [{ url: at(publicRoutes.workHref()) }, ...seriesEntries(catalog.reader, at)];
    return [{ url: at(publicRoutes.homeHref()) }, ...middle, { url: at(publicRoutes.aboutHref()) }];
}

/** Each series Work lists, then the photographs whose page answers for them, as that page's own lookup says. */
function seriesEntries(reader: Extract<ActiveCatalog, { state: 'ok' | 'degraded' }>['reader'], at: (path: string) => string): MetadataRoute.Sitemap {
    return reader.getWorkSummaries(publicRoutes).series.flatMap(({ id, slug, href }) => [
        { url: at(href) },
        ...reader.photosOf(id).flatMap((photo) => {
            const page = reader.getViewerPhoto(slug, photo.id);
            if (page.kind !== 'ok') return [];
            const { image } = page.viewer.photo;
            return [{ url: at(publicRoutes.photoHref(slug, photo.id)), ...(image && { images: [at(largestFile(image).url)] }) }];
        }),
    ]);
}
