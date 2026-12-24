import type { Page } from '@playwright/test';
import { publish } from '../lib/catalog/publish';
import { createTestCatalog, type TestCatalog } from '../lib/catalog/testing';
import { readAuthoredRecord } from '../lib/catalog/working-layer';
import { writeAuthoredRecord } from '../lib/catalog/working-layer-writer';
import { READY_TIMEOUT, startCatalogServer, type CatalogServer } from './support/catalogServer';
import { waitForHydration } from './support/hydration';
import { expect, test } from './support/test';

// What a visitor meets when a page isn't there: a dead series or photograph link, with scripts and without, by its own
// address and by a move inside the site; and a series taken down while one of its photographs is open. Its own catalog and
// server, since the last test publishes. The tests run in order.

test.describe.configure({ mode: 'serial' });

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

test('an address typed with capitals goes to its page for good, and one that is no page stays missing', async ({ request }) => {
    const answer = async (path: string) => {
        const response = await request.get(`${origin()}${path}`, { maxRedirects: 0 });
        return [response.status(), response.headers()['location'] ?? null];
    };
    expect(await answer('/About?utm_source=card')).toEqual([308, '/about?utm_source=card']);
    expect(await answer('/WORK')).toEqual([308, '/work']);
    for (const path of ['/Work/shore', '/work/Shore', '/WORK/SHORE']) expect(await answer(path), path).toEqual([308, '/work/shore']);
    expect(await answer('/Work/shore?photo=x')).toEqual([308, '/work/shore?photo=x']);
    for (const path of ['/Work/unknown', '/Nothing', '/About/x', '/Work/shore/photo/nope']) expect(await answer(path), path).toEqual([404, null]);
});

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
    await expect(heading(page)).toBeFocused();
    await expect(page).toHaveTitle(TITLE);
    // Said once, by the heading; then the next page is announced as ever.
    const announcer = page.locator('next-route-announcer');
    await expect(announcer).toHaveAttribute('aria-hidden', 'true');
    await actions(page).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Bodies of work' })).toBeVisible();
    await expect(announcer).not.toHaveAttribute('aria-hidden');
    await expect.poll(() => announcer.evaluate((host) => host.shadowRoot?.textContent)).toBe('Work · Keyur Golani Photography');
});

test("a dead link shows the theme's ground, the words and the ways on before any script is in, and nothing moves when they are", async ({ page }) => {
    for (const [theme, ground] of [['dark', 'rgb(8, 10, 9)'], ['black', 'rgb(0, 0, 0)'], ['light', 'rgb(235, 229, 217)'], ['bright', 'rgb(255, 255, 255)']] as const) {
        await page.addInitScript((choice) => localStorage.setItem('theme', choice), theme);
        let letGo = () => {};
        const held = new Promise<void>((resolve) => (letGo = resolve));
        await page.route('**/_next/static/**/*.js', async (route) => {
            await held;
            await route.continue();
        });
        const response = await page.goto(`${origin()}/work/shore/photo/${NOWHERE}`, { waitUntil: 'commit' });
        expect(response?.status()).toBe(404);
        const places = () => page.evaluate(() => [...document.querySelectorAll('nav li a, main h1, main p, main a')].map((e) => [e.textContent, Math.round(e.getBoundingClientRect().top), Math.round(e.getBoundingClientRect().height)]));
        await expect(actions(page), theme).toHaveText(['Go to Fixture <shore>', 'All bodies of work']);
        await expect(page.locator('body'), theme).toHaveCSS('background-color', ground);
        const before = await places();
        expect(before).toHaveLength(7);
        await expect(page.locator('html[data-hydrated]')).toHaveCount(0);
        letGo();
        await waitForHydration(page);
        await expect(page.locator('body'), theme).toHaveCSS('background-color', ground);
        await expect(heading(page), theme).toHaveCount(1);
        expect(await places(), theme).toEqual(before);
        await page.unrouteAll({ behavior: 'wait' });
    }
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
            await expect(page.locator('[lang="en"]').getByRole('heading'), path).toHaveCount(1);
            await expect(actions(page), path).toHaveText([...links]);
            await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Work' })).toHaveAttribute('href', '/work');
            await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(8, 10, 9)');
        }
        await actions(page).first().click();
        await expect(page.getByRole('heading', { level: 1, name: 'Fixture <shore>' })).toBeVisible();
    });
});

test('a series taken down under an open photograph says so: focus on the heading, and the tab', async ({ page }) => {
    await page.clock.install();
    // Not the first series, which Home features and so can't be hidden.
    await page.goto(`${origin()}/work/pier`);
    await waitForHydration(page);
    await page.locator(`[id="photo-${id(2)}"]`).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    if (!catalog) throw new Error('No catalog');
    const record = await readAuthoredRecord(catalog.root, 'series', 'ser_e2e-pier');
    if (record === null) throw new Error('No series record');
    await writeAuthoredRecord({ ...record, visibility: 'hidden' }, { expectedVersion: record.version, root: catalog.root });
    const outcome = await publish({ dataRoot: catalog.root, actor: 'e2e', confirmLaunch: true, logger: { log: () => undefined } });
    expect(outcome.outcome, outcome.message).toBe('PUBLISHED');
    await page.clock.fastForward(30_000);
    await expect(heading(page)).toBeFocused();
    await expect(page).toHaveTitle(TITLE);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // Nothing the photograph held is left on the page: it scrolls, and the menu answers.
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Work' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Bodies of work' })).toBeVisible();
});
