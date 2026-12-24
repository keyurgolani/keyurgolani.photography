import { publish } from '../../lib/catalog/publish';
import { createTestCatalog, type TestCatalog } from '../../lib/catalog/testing';
import { READY_TIMEOUT, startCatalogServer, type CatalogServer } from './catalogServer';
import { expect, test } from './test';

/** A published series long enough to scroll, for the specs about presses, lost connections and turning the phone. */
export const LONG = '/work/long';
export const COUNT = 18;
export const photo = (n: number) => `ph_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Publishes it and serves it for the file's tests. Returns the server's origin, once it's up. */
export function serveLongSeries(): () => string {
    let catalog: TestCatalog | undefined;
    let server: CatalogServer | undefined;
    const photoIds = Array.from({ length: COUNT }, (_, n) => photo(n + 1));

    test.beforeAll(async () => {
        test.setTimeout(READY_TIMEOUT + 60_000);
        catalog = await createTestCatalog({
            seed: 53,
            withAssets: true,
            // The fifth has files wider than any screen shows it, for Zoom to ask for.
            photos: photoIds.map((id, n) => (n === 4 ? { id, width: 2400, height: 1600 } : { id, width: 900, height: 600 })),
            series: [{ id: 'ser_e2e-long', slug: 'long', title: 'Fixture long', statement: 'A series long enough to scroll.', photoIds, cover: { photoId: photo(1) } }],
        });
        const outcome = await publish({ dataRoot: catalog.root, actor: 'e2e', confirmLaunch: true, logger: { log: () => undefined } });
        expect(outcome.outcome, outcome.message).toBe('PUBLISHED');
        const base = Number(process.env.E2E_CATALOG_PORT);
        server = await startCatalogServer(catalog.root, Number.isInteger(base) && base > 0 ? base + 1 + test.info().parallelIndex : undefined);
    });
    test.afterAll(async () => {
        test.setTimeout(READY_TIMEOUT + 60_000);
        await server?.stop();
        await catalog?.cleanup();
    });
    return () => {
        if (!server) throw new Error('The catalog server did not start');
        return server.origin;
    };
}
