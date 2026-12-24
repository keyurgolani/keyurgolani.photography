// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readRegistry, writeRegistry } from '../../identity/registry';
import type { Registry } from '../../identity/types';
import { writeAuthoredRecord } from '../../catalog/working-layer-writer';
import { copyText } from '../inbox-view';
import { oneNew } from './itemWorld';

/** A new photograph the registry calls a copy of another it knows, which has a title, a series and a picture. */
async function copied(edit: (registry: Registry, original: string, bytes: string) => void = () => undefined) {
    const w = await oneNew();
    const [, original] = w.f.fresh;
    const bytes = w.f.revisionOf(w.photoId);
    const change = async (step: (registry: Registry) => void) => {
        const registry = await readRegistry(w.f.root);
        step(registry);
        await writeRegistry(w.f.root, registry, registry.version);
    };
    await change((registry) => {
        const revision = structuredClone(registry.photos[w.photoId].revisions[bytes]);
        registry.photos[original].revisions = { [bytes]: { ...revision, profiles: { [w.f.catalog.profileId]: { state: 'ready', attempts: 1 } as never } } };
        registry.photos[original].source.observedRevision = bytes;
        registry.photos[w.photoId].duplicateOf = original;
        edit(registry, original, bytes);
    });
    const { photos } = await readRegistry(w.f.root);
    await writeAuthoredRecord({ kind: 'photo', id: original, assetRevision: photos[original].source.observedRevision, alt: null, title: 'Two camels' }, { expectedVersion: 0, root: w.f.root });
    const harbor = w.f.catalog.content.series[0].id;
    await w.setSeries(harbor, { photoIds: [...(await w.series(harbor)).photoIds, original] });
    return { ...w, original, bytes, label: (await w.series(harbor)).title };
}

describe('a new photograph that copies one the library has (fc-18)', () => {
    it('names it, with its series and its small picture', async () => {
        const w = await copied();
        const { copyOf } = await w.detail();
        expect(copyText(copyOf!)).toBe(`The same file as Two camels, in ${w.label}.`);
        expect(copyOf!.thumbnailUrl).toContain(`/${w.original}/${w.bytes}/`);
    });

    it('says only what is the same: the picture in another file, or an earlier version', async () => {
        const newer = (digest: 'same' | 'other') => (registry: Registry, original: string, bytes: string) => {
            const other = `sha256-${'c'.repeat(64)}`;
            const photo = registry.photos[original];
            photo.revisions[other] = { ...structuredClone(photo.revisions[bytes]), assetRevision: other, ...(digest === 'other' ? { pixelDigest: `sha256-${'d'.repeat(64)}` } : {}) };
            photo.source.observedRevision = other;
        };
        const picture = await copied(newer('same'));
        expect(copyText((await picture.detail()).copyOf!)).toMatch(/^The same picture as Two camels, /);
        const earlier = await copied(newer('other'));
        expect(copyText((await earlier.detail()).copyOf!)).toMatch(/^The same as an earlier version of Two camels, /);
    });

    it("leaves an archived one to Restore, and says nothing of a photograph that copies none", async () => {
        const w = await copied((registry, original) => void Object.assign(registry.photos[original], { sourceHealth: 'archived' }));
        expect(await w.detail()).toMatchObject({ copyOf: null, restores: { name: expect.any(String) } });
        expect((await (await oneNew()).detail()).copyOf).toBeNull();
    });
});
