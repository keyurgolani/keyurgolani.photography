// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VARIANT_BYTES } from '@/lib/catalog/__tests__/catalogFixtures';
import { publish } from '@/lib/catalog/publish';
import { createTestCatalog } from '@/lib/catalog/testing';
import { catalogPaths, readActivePointer } from '@/lib/catalog/working-layer';
import { versionFile } from '@/lib/storage/document';

// GET /api/ready (#13): which revision the site serves, or why it serves
// none. Since slice E there is no legacy mode behind it: a data root that has
// published nothing answers the same 503 as one that can't be read, with its
// own reason, and never lists the library.

vi.mock('next/server', async (importOriginal) => ({
    ...await importOriginal<Record<string, unknown>>(),
    // Outside Next there is no request scope, and the route only needs it to wait.
    connection: vi.fn(async () => undefined),
}));
// forRequest() keeps each request's read by its headers object: a new one per call, so every call is a request of its own.
vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Headers()) }));

const { GET: ready } = await import('../api/ready/route');

const NO_REVISION = { revisionId: null, revisionNumber: null, activatedAt: null };
const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
    vi.unstubAllEnvs();
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function tempRoot(): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ready-'));
    cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
    return root;
}

/** A test catalog as PHOTOGRAPHY_DATA_DIR, published unless `launch` is false. */
async function catalogRoot(seed: number, launch = true): Promise<{ root: string; revisionId: string | null }> {
    const catalog = await createTestCatalog({ variantBytes: VARIANT_BYTES, seed });
    cleanups.push(() => catalog.cleanup());
    vi.stubEnv('PHOTOGRAPHY_DATA_DIR', catalog.root);
    if (!launch) return { root: catalog.root, revisionId: null };
    const outcome = await publish({ dataRoot: catalog.root, actor: 'test', confirmLaunch: true, logger: { log: () => undefined } });
    if (outcome.outcome !== 'PUBLISHED') throw new Error(outcome.message);
    return { root: catalog.root, revisionId: outcome.revisionId as string };
}

/** Overwrite the newest version in the pointer's folder, the one readActivePointer() reads, with something that isn't JSON. */
async function damagePointer(root: string): Promise<void> {
    const pointer = await readActivePointer(root);
    if (!pointer) throw new Error('There is no active pointer to damage');
    fs.writeFileSync(versionFile(catalogPaths(root).active, pointer.version), 'not json');
}

async function expectNotPublished(warnings?: string[]): Promise<void> {
    const response = await ready();
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-catalog-mode')).toBe('catalog');
    expect(response.headers.has('x-catalog-revision')).toBe(false);
    expect(await response.json()).toEqual({ mode: 'catalog', state: 'unavailable', ...NO_REVISION, reason: 'not-published', ...(warnings && { warnings }) });
}

describe('GET /api/ready', { timeout: 60_000 }, () => {
    it('answers 503 not-published with no data root, as in production with PHOTOGRAPHY_DATA_DIR unset', async () => {
        vi.stubEnv('NODE_ENV', 'production');
        vi.stubEnv('PHOTOGRAPHY_DATA_DIR', '');
        vi.stubEnv('SITE_URL', 'https://example.test');
        await expectNotPublished();
        vi.stubEnv('SITE_URL', undefined);
        await expectNotPublished([expect.stringMatching(/^SITE_URL isn't set, so share links point at http:\/\/localhost:3000\./)]);
    });

    it('in production, warns of a missing or invalid SITE_URL for as long as it stands, still 200 and ok, never quoting the value', async () => {
        await catalogRoot(15);
        vi.stubEnv('NODE_ENV', 'production');
        for (const [value, reason] of [[undefined, "SITE_URL isn't set"], ['https://user:secret@example.test', 'SITE_URL has credentials']] as const) {
            vi.stubEnv('SITE_URL', value);
            for (let request = 0; request < 2; request++) {
                const response = await ready();
                expect(response.status).toBe(200);
                const text = await response.text();
                expect(JSON.parse(text)).toMatchObject({ state: 'ok', warnings: [expect.stringContaining(reason)] });
                expect(text).not.toContain('secret');
            }
        }
        vi.stubEnv('SITE_URL', 'https://example.test');
        expect(await (await ready()).json()).not.toHaveProperty('warnings');
    });

    it('answers 503 not-published on an empty data root, and while nothing is at its path', async () => {
        const root = tempRoot();
        vi.stubEnv('PHOTOGRAPHY_DATA_DIR', root);
        await expectNotPublished();
        vi.stubEnv('PHOTOGRAPHY_DATA_DIR', path.join(root, 'missing'));
        await expectNotPublished();
    });

    it('answers 503 not-published on a data root with authored records and nothing published yet', async () => {
        await catalogRoot(14, false);
        await expectNotPublished();
    });

    it('names the active revision, then answers 200 as degraded once its pointer turns unreadable, naming no path', async () => {
        const { root, revisionId } = await catalogRoot(12);
        const ok = await ready();
        expect(ok.status).toBe(200);
        expect(ok.headers.get('cache-control')).toBe('no-store');
        expect(ok.headers.get('x-catalog-revision')).toBe(revisionId);
        const body = await ok.json();
        expect(body).toEqual({ mode: 'catalog', state: 'ok', revisionId, revisionNumber: 1, activatedAt: expect.any(String) });

        await damagePointer(root);
        const degraded = await ready();
        expect(degraded.status).toBe(200);
        const text = await degraded.text();
        expect(JSON.parse(text)).toEqual({ ...body, state: 'degraded' });
        expect(text).not.toContain(root);
    });

    it('answers 503 active-unreadable when its pointer is unreadable and no revision loaded before', async () => {
        const { root } = await catalogRoot(13);
        await damagePointer(root);
        const response = await ready();
        expect(response.status).toBe(503);
        expect(await response.json()).toEqual({ mode: 'catalog', state: 'unavailable', ...NO_REVISION, reason: 'active-unreadable' });
    });
});
