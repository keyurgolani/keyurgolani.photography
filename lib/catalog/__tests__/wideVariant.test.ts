// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { createMediaHandler } from '../../media/handler';
import { parseAssetManifest, resolveAsset } from '../../media/manifest';
import { parseVariantFile } from '../../media/path';
import { mediaUrl } from '../../media/url';
import { setDataDir } from '../../../test/helpers/tempDataRoot';
import { publish } from '../publish';
import { createTestCatalog, type TestCatalogOptions } from '../testing';
import { imageOf } from '../projections/ladder';
import { runRules } from '../ruleset';

/**
 * The fifth width, w2560: a set has it or not, so a library published before
 * it reads, serves and publishes as it did, and a mixed one does too.
 */

const quiet = { log: () => undefined, warn: () => undefined, error: () => undefined };
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function published(options: TestCatalogOptions) {
    const catalog = await createTestCatalog({ series: 1, withAssets: true, ...options });
    cleanups.push(() => catalog.cleanup(), setDataDir(catalog.root));
    const result = await publish({ dataRoot: catalog.root, actor: 'test', confirmLaunch: true, logger: quiet });
    expect(result.outcome).toBe('PUBLISHED');
    return catalog;
}

const refOf = (photo: { id: string; assetRevision: string; profileId: string }) => ({ photoId: photo.id, assetRevision: photo.assetRevision, profileId: photo.profileId });
const media = createMediaHandler({ access: () => 'public', logger: quiet });
const ask = async (photo: Parameters<typeof refOf>[0], variant: string) => {
    const ref = refOf(photo);
    return (await media(new Request('http://localhost/media'), { params: Promise.resolve({ ...ref, variant }) })).status;
};

describe('the fifth width', { timeout: 60_000 }, () => {
    it('is published and served for a photograph wide enough, beside one that is not, and reaches only the screens that ask', async () => {
        const catalog = await published({ seed: 771, wide: true, photos: [{ width: 3000, height: 2000 }, { width: 1600, height: 2400 }] });
        const [large, small] = catalog.photos.map(({ id }) => catalog.content.photos.find((photo) => photo.id === id)!);
        expect(large.variants.w2560?.avif).toMatchObject({ url: mediaUrl(refOf(large), 'w2560', 'avif'), width: 2560 });
        expect(small.variants.w2560).toBeUndefined();
        expect(await resolveAsset(refOf(large))).toMatchObject({ state: 'ready' });
        expect([await ask(large, 'w2560.avif'), await ask(large, 'w1920.avif'), await ask(small, 'w2560.avif'), await ask(small, 'w1920.avif')]).toEqual([200, 200, 404, 200]);

        type Shown = Parameters<typeof imageOf>[0];
        expect(Object.keys(imageOf(large as Shown, false, true)!.variants)).toEqual(['w400', 'w800', 'w1200', 'w1920', 'w2560']);
        expect(Object.keys(imageOf(large as Shown, false)!.variants)).toEqual(['w400', 'w800', 'w1200', 'w1920']);
        expect(imageOf(small as Shown, false, true)).toEqual(imageOf(small as Shown, false));
        expect(runRules(await catalog.context()).filter((issue) => issue.code.startsWith('assets.'))).toEqual([]);
    });

    it('is refused at another photograph’s address, as the other widths are', async () => {
        const catalog = await published({ seed: 772, wide: true, photos: [{ width: 3000, height: 2000 }] });
        const [photo] = structuredClone(catalog.content.photos);
        photo.variants.w2560!.webp.url = '/assets/photos/original.jpg';
        expect(imageOf(photo as Parameters<typeof imageOf>[0], false, true)).toBeNull();
        const issues = runRules(await catalog.context({ candidate: { ...catalog.content, photos: [photo] } }));
        expect(issues.map((issue) => [issue.code, issue.field])).toContainEqual(['assets.url', 'variants.w2560.webp.url']);
    });

    it('takes a manifest with it or without, and never half of it or any other width', async () => {
        const catalog = await published({ seed: 773, wide: true, photos: [{ width: 3000, height: 2000 }] });
        const [photo] = catalog.content.photos;
        const found = await resolveAsset(refOf(photo));
        if (found.state !== 'ready') throw new Error('not ready');
        const { w2560, ...four } = found.manifest.variants;
        const read = (variants: unknown) => parseAssetManifest({ ...found.manifest, variants }, refOf(photo));
        expect(read(found.manifest.variants)).not.toBeNull();
        expect(read(four)).not.toBeNull();
        expect(read({ ...four, w2560: { avif: w2560!.avif } })).toBeNull();
        expect(read({ ...four, w3840: w2560 })).toBeNull();
        const { w1920, ...without } = found.manifest.variants;
        expect(read(without)).toBeNull();
        expect(w1920.avif.width).toBe(1920);
        expect(parseVariantFile('w2560.webp')).toEqual({ variant: 'w2560', format: 'webp' });
        expect([parseVariantFile('w3840.webp'), parseVariantFile('w2560.jpg')]).toEqual([null, null]);
    });

    it('leaves a library without it as it was: the same content, no fifth file anywhere', async () => {
        const catalog = await published({ seed: 774, photos: [{ width: 3000, height: 2000 }] });
        const [photo] = catalog.content.photos;
        expect(Object.keys(photo.variants)).toEqual(['w400', 'w800', 'w1200', 'w1920']);
        expect(await ask(photo, 'w2560.webp')).toBe(404);
    });
});
