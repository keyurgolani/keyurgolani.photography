import type { Page } from '@playwright/test';
import { publish } from '../lib/catalog/publish';
import { createTestCatalog, type TestCatalog } from '../lib/catalog/testing';
import { READY_TIMEOUT, startCatalogServer, type CatalogServer } from './support/catalogServer';
import { waitForHydration } from './support/hydration';
import { expect, test } from './support/test';

// What a visitor meets when a page isn't there: a dead series or photograph link, with scripts and without, by its own
// address and by a move inside the site. Its own catalog and server.

const HOOK_TIMEOUT = READY_TIMEOUT + 60_000;
const id = (n: number) => `ph_00000000-0000-4000-8000-${String(n + 70).padStart(12, '0')}`;
const NOWHERE = id(99);
const TITLE = 'Page not found · Keyur Golani Photography';

let catalog: TestCatalog | undefined;
let server: CatalogServer | undefined;

test.beforeAll(async () => {
    test.setTimeout(HOOK_TIMEOUT);
    const photo = (n: number) => ({ id: id(n), width: 900, height: 600, title: `Fixture shore ${n + 1}` });
    catalog = await createTestCatalog({
        seed: 213,
        withAssets: true,
        photos: [0, 1, 2, 3, 4].map(photo),
        series: [
            { id: 'ser_e2e-shore', slug: 'shore', title: 'Fixture <shore>', slugAliases: ['old-shore'], photoIds: [id(0), id(1)] },
            { id: 'ser_e2e-pier', slug: 'pier', title: 'Fixture pier', photoIds: [id(2)] },
            { id: 'ser_e2e-draft', slug: 'draft', title: 'Fixture draft', photoIds: [id(3)], visibility: 'draft' },
            { id: 'ser_e2e-hidden', slug: 'hidden', title: 'Fixture hidden', photoIds: [id(4)], visibility: 'hidden' },
        ],
    });
    const outcome = await publish({ dataRoot: catalog.root, actor: 'e2e', confirmLaunch: true, logger: { log: () => undefined } });
    expect(outcome.outcome, outcome.message).toBe('PUBLISHED');
    const base = Number(process.env.E2E_CATALOG_PORT);
    server = await startCatalogServer(catalog.root, Number.isInteger(base) && base > 0 ? base + 1 + test.info().parallelIndex : undefined);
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
const heading = (page: Page) => page.getByRole('heading', { level: 1, name: 'Page not found' });
const actions = (page: Page) => page.getByRole('main').getByRole('link');

/** Moves with the site's own router, as a link to `path` would: a real link's prefetch would have found it out first. */
async function moveTo(page: Page, path: string): Promise<void> {
    await page.evaluate((href) => (window as unknown as { next: { router: { push: (href: string) => void } } }).next.router.push(href), path);
}

test('a dead photograph link offers its series, and one of a draft, hidden or unknown series only Work', async ({ page }) => {
    for (const slug of ['shore', 'old-shore', 'Shore']) {
        expect((await page.goto(`${origin()}/work/${slug}/photo/${NOWHERE}`))?.status(), slug).toBe(404);
        await waitForHydration(page);
        await expect(heading(page)).toBeVisible();
        await expect(actions(page)).toHaveText(['Go to Fixture <shore>', 'All bodies of work']);
        await expect(actions(page).first()).toHaveAttribute('href', '/work/shore');
        // Not inside the Viewer.
        await expect(page.locator('[data-surface="viewer"]')).toHaveCount(0);
    }
    for (const path of [`/work/draft/photo/${id(3)}`, `/work/hidden/photo/${id(4)}`, `/work/none/photo/${NOWHERE}`, '/work/none']) {
        expect((await page.goto(`${origin()}${path}`))?.status(), path).toBe(404);
        await waitForHydration(page);
        await expect(actions(page), path).toHaveText(['All bodies of work']);
    }
    await page.goto(`${origin()}/work/shore/photo/${NOWHERE}`);
    await actions(page).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Fixture <shore>' })).toBeVisible();
});

test('the tab says so by any way in, and a page opened directly leaves focus where the browser put it', async ({ page }) => {
    for (const path of ['/work/none', `/work/shore/photo/${NOWHERE}`, '/none']) {
        await page.goto(`${origin()}${path}`);
        await waitForHydration(page);
        await expect(heading(page)).toBeVisible();
        // The browser puts the route's own title in once the page wakes.
        await page.waitForTimeout(500);
        await expect(page, path).toHaveTitle(TITLE);
        await expect(page.locator('body'), path).toBeFocused();
    }
    await page.goto(`${origin()}/work`);
    await waitForHydration(page);
    await moveTo(page, '/work/none');
    await expect(heading(page)).toBeVisible();
    await expect(page).toHaveTitle(TITLE);
});

test.describe('with scripts off', () => {
    test.use({ javaScriptEnabled: false });

    test('a dead series or photograph link shows the page, on the dark ground, with a way on', async ({ page }) => {
        for (const [path, links] of [
            ['/work/none', ['All bodies of work']],
            ['/work/draft', ['All bodies of work']],
            [`/work/draft/photo/${id(3)}`, ['All bodies of work']],
            [`/work/shore/photo/${NOWHERE}`, ['Go to Fixture <shore>', 'All bodies of work']],
        ] as const) {
            expect((await page.goto(`${origin()}${path}`))?.status(), path).toBe(404);
            await expect(heading(page), path).toHaveCount(1);
            await expect(heading(page), path).toBeVisible();
            await expect(actions(page), path).toHaveText([...links]);
            await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Work' })).toHaveAttribute('href', '/work');
            await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(8, 10, 9)');
        }
        await actions(page).first().click();
        await expect(page.getByRole('heading', { level: 1, name: 'Fixture <shore>' })).toBeVisible();
    });
});
