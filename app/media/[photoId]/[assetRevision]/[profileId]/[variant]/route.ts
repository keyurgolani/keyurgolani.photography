import { namesShareImage } from '@/lib/catalog/projections/share';
import { getActiveCatalog, isAssetPublic } from '@/lib/catalog/public-reader';
import { createTombstoneIndex } from '@/lib/catalog/tombstones';
import { activeRevisionAccess, withTombstones } from '@/lib/media/access';
import { createMediaHandler, type MediaRouteContext } from '@/lib/media/handler';
import { shareResponse } from '@/lib/media/shareCard';
import { parseShareFile } from '@/lib/media/shareFrame';
import { dataRoot } from '@/lib/storage/config';

/**
 * Derivative sets from the data root, public only while the catalog revision
 * being served holds them, so nothing is public before the first activation.
 * A set a standing tombstone lists answers 410, `no-store` (#15's purge). See
 * lib/media/handler.ts.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const isTombstoned = createTombstoneIndex({ root: dataRoot });

const media = createMediaHandler({
    access: withTombstones(isTombstoned, activeRevisionAccess(async ({ photoId, assetRevision, profileId }) => isAssetPublic(photoId, assetRevision, profileId, await getActiveCatalog()))),
});

/**
 * A variant, or the set's share picture (lib/media/shareFrame.ts), drawn from
 * its published 1920 px file and nothing else. That file is asked for as a
 * visitor asks, so a set that is closed or purged gives its own 404 or 410
 * here too.
 */
export async function GET(request: Request, context: MediaRouteContext): Promise<Response> {
    const params = await context.params;
    const frame = parseShareFile(params.variant);
    if (frame === null) return media(request, context);
    const source = await media(new Request(request.url), { params: Promise.resolve({ ...params, variant: 'w1920.webp' }) });
    if (source.status !== 200) return source;
    const catalog = await getActiveCatalog();
    if (catalog.state === 'unavailable' || !namesShareImage(catalog.reader, params.photoId, params.variant)) {
        return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
    }
    return shareResponse(request, {
        key: `${source.headers.get('etag')?.replaceAll('"', '')}-${params.variant}`,
        source: Buffer.from(await source.arrayBuffer()),
        frame,
        cacheControl: source.headers.get('cache-control') ?? 'no-store',
    });
}
