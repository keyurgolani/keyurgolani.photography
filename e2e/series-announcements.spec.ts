import type { Page } from '@playwright/test';
import { publish } from '../lib/catalog/publish';
import { createTestCatalog, type TestCatalog } from '../lib/catalog/testing';
import { readAuthoredRecord } from '../lib/catalog/working-layer';
import { writeAuthoredRecord } from '../lib/catalog/working-layer-writer';
import { READY_TIMEOUT, startCatalogServer, type CatalogServer } from './support/catalogServer';
import { waitForHydration } from './support/hydration';
import { recordLiveFromLoad } from './support/liveRecord';
import { expectSaid, PAGE_ANNOUNCER, recordPages } from './support/pageAnnouncer';
import { expect, test } from './support/test';

// #266: the site says each page change itself, once, whatever the document's title does (#258). A return to the series
// page that lands with focus on its heading, `h1#series-title`, says the page's name there (#255), so nothing else may.
// Its own catalog and server, as viewer-revision.spec.ts has for #178, since each test republishes the series without the
// photograph it opened. The tests run in order in one worker, and none needs another's revision, so a failure doesn't
// skip the rest: the worker that takes over starts from the first revision.
//
// - The modal's Back to the series, when a publish dropped the photograph that opened it (ViewerHost).
// - Back after a reload on the Viewer to a deep link's page whose ?photo= named the dropped photograph: the page is
//   already the server's answer for it (SeriesReturn's missing photograph's return).
// - Back after a reload on the Viewer to the series page, whose return asks the server for the dropped photograph's
//   page with ?photo= and lands on the heading when the answer doesn't hold it (SeriesReturn's landReturn).

test.describe.configure({ mode: 'default' });

const HOOK_TIMEOUT = READY_TIMEOUT + 60_000;
const id = (n: number) => `ph_00000000-0000-4000-8000-${String(n + 60).padStart(12, '0')}`;
const R = Array.from({ length: 6 }, (_, n) => id(n));
const SERIES_ID = 'ser_e2e-swell';
const SLUG = 'swell';
const NAME = 'Fixture swell';
const SERIES = `/work/${SLUG}`;
const href = (photoId: string) => `${SERIES}/photo/${photoId}`;

let catalog: TestCatalog | undefined;
let server: CatalogServer | undefined;

test.beforeAll(async () => {
    test.setTimeout(HOOK_TIMEOUT);
    catalog = await createTestCatalog({
        seed: 255,
        withAssets: true,
        photos: R.map((photoId, n) => ({ id: photoId, width: 900, height: 600, title: `Fixture swell ${n + 1}` })),
        series: [{ id: SERIES_ID, slug: SLUG, title: NAME, photoIds: R }],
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

/** Publishes the next revision: the series without `photoId`. */
async function publishWithout(photoId: string): Promise<void> {
    if (!catalog) throw new Error('No catalog');
    const record = await readAuthoredRecord(catalog.root, 'series', SERIES_ID);
    if (record === null) throw new Error('No series record');
    await writeAuthoredRecord({ ...record, photoIds: record.photoIds.filter((member) => member !== photoId) }, { expectedVersion: record.version, root: catalog.root });
    const outcome = await publish({ dataRoot: catalog.root, actor: 'e2e', confirmLaunch: true, logger: { log: () => undefined } });
    expect(outcome.outcome, outcome.message).toBe('PUBLISHED');
}

/** Publishes the whole series again when a test before this one, or a try of this one, left it short. */
test.beforeEach(async () => {
    if (!catalog) throw new Error('No catalog');
    const record = await readAuthoredRecord(catalog.root, 'series', SERIES_ID);
    if (record === null) throw new Error('No series record');
    if (record.photoIds.length === R.length) return;
    await writeAuthoredRecord({ ...record, photoIds: R }, { expectedVersion: record.version, root: catalog.root });
    const outcome = await publish({ dataRoot: catalog.root, actor: 'e2e', confirmLaunch: true, logger: { log: () => undefined } });
    expect(outcome.outcome, outcome.message).toBe('PUBLISHED');
});

const viewer = (page: Page) => page.locator('[data-surface="viewer"]');
const entry = (page: Page, photoId: string) => page.locator(`[id="photo-${photoId}"]`);
const heading = (page: Page) => page.locator('h1#series-title');
const WORK = 'Bodies of work';

/** Landed on the heading: it has focus, and it alone says the name. */
async function expectHeadingAlone(page: Page, heard: () => Promise<string[]>): Promise<void> {
    await expect(heading(page)).toBeFocused();
    await expectSaid(page, heard, []);
    await expect(heading(page)).toBeFocused();
}

/** A page change that focuses nothing: All bodies of work, from the series page. */
async function expectNextChangeSaid(page: Page): Promise<void> {
    const heard = await recordPages(page);
    await page.getByRole('link', { name: 'All bodies of work, back to the series list' }).click();
    await expect(page).toHaveURL(`${origin()}/work#series-${SLUG}`);
    await expectSaid(page, heard, [WORK]);
}

test('every page change is said once, by its page\'s name, and the first load and the Viewer\'s opening are not', async ({ page }) => {
    const first = await recordLiveFromLoad(page, PAGE_ANNOUNCER);
    await page.goto(`${origin()}/work`);
    await waitForHydration(page);
    await expectSaid(page, first, [], 'the first load');
    // By key, since the menu can be scrolled off the page.
    const follow = (name: string) => page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name, exact: true }).press('Enter');
    const said: string[] = [];
    const expectNext = async (name: string) => {
        said.push(name);
        await expectSaid(page, first, said, name);
    };
    await page.locator(`main a[href="${SERIES}"]`).first().click();
    await expectNext(NAME);
    await entry(page, R[1]).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    await expectSaid(page, first, said, 'the Viewer opens');
    await page.goBack();
    await expect(entry(page, R[1])).toBeFocused();
    await expectNext(NAME);
    await page.goBack();
    await expectNext(WORK);
    await follow('About');
    await expectNext('About');
    await page.goBack();
    await expectNext(WORK);
    await follow('Home');
    await expectNext('Home');
});

test('the modal\'s Back to the series onto the heading, when a publish dropped its photograph: the heading alone says the name', async ({ page }) => {
    await page.clock.install();
    await page.goto(`${origin()}${SERIES}`);
    await waitForHydration(page);
    await entry(page, R[1]).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${origin()}${href(R[1])}`);
    await expect(page.getByRole('dialog')).toBeVisible();
    await publishWithout(R[1]);
    // The Viewer's revision check, at 30 s, finds the photograph gone.
    await page.clock.fastForward(30_000);
    await expect(viewer(page).getByRole('heading', { level: 1, name: 'This photograph is no longer here' })).toBeFocused();
    const heard = await recordPages(page);
    await viewer(page).getByRole('button', { name: 'Back to the series' }).click();
    await expect(page).toHaveURL(`${origin()}${SERIES}`);
    await expect(entry(page, R[1])).toHaveCount(0);
    await expectHeadingAlone(page, heard);
    // #258: Next's announcer could say nothing here.
    await expectNextChangeSaid(page);
});

test('Back after a reload on the Viewer to a deep link\'s page for a dropped photograph: the heading alone says the name', async ({ page }) => {
    await page.goto(`${origin()}${SERIES}?photo=${R[2]}`);
    await waitForHydration(page);
    // The deep link's own focus (#195), then Enter on it.
    await expect(entry(page, R[2])).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${origin()}${href(R[2])}`);
    await page.reload();
    await waitForHydration(page);
    await expect(viewer(page)).toHaveAttribute('data-viewer-mode', 'page');
    await publishWithout(R[2]);
    const heard = await recordPages(page);
    await page.goBack();
    await expect(page).toHaveURL(`${origin()}${SERIES}?photo=${R[2]}`);
    await expect(entry(page, R[2])).toHaveCount(0);
    await expectHeadingAlone(page, heard);
    await expectNextChangeSaid(page);
});

test('Back after a reload on the Viewer, whose return asks the server for the dropped photograph\'s page: the heading alone says the name', async ({ page }) => {
    await page.goto(`${origin()}${SERIES}`);
    await waitForHydration(page);
    await entry(page, R[3]).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${origin()}${href(R[3])}`);
    await page.reload();
    await waitForHydration(page);
    await expect(viewer(page)).toHaveAttribute('data-viewer-mode', 'page');
    await publishWithout(R[3]);
    const heard = await recordPages(page);
    await page.goBack();
    // The return asks the server once for the page that holds the photograph, which no longer does.
    await expect(page).toHaveURL(`${origin()}${SERIES}?photo=${R[3]}`);
    await expect(entry(page, R[3])).toHaveCount(0);
    await expectHeadingAlone(page, heard);
    await expectNextChangeSaid(page);
});

// The page change after a modal Close onto an entry, with and without the Viewer's revision check having refreshed the
// page under the modal (#258).

test('the modal\'s Close onto its entry, after the revision check refreshed the page under it, then All bodies of work: said once', async ({ page }) => {
    await page.clock.install();
    await page.goto(`${origin()}${SERIES}`);
    await waitForHydration(page);
    await entry(page, R[5]).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    // A publish that keeps the open photograph: the 30 s check refreshes the page under the modal, as for the dropped one.
    await publishWithout(R[4]);
    await page.clock.fastForward(30_000);
    await expect(entry(page, R[4])).toHaveCount(0);
    await viewer(page).getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page).toHaveURL(`${origin()}${SERIES}`);
    await expect(entry(page, R[5])).toBeFocused();
    await expectNextChangeSaid(page);
});

test('the modal\'s Close onto its entry, with no refresh, then All bodies of work: said once', async ({ page }) => {
    await page.goto(`${origin()}${SERIES}`);
    await waitForHydration(page);
    await entry(page, R[5]).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    await viewer(page).getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page).toHaveURL(`${origin()}${SERIES}`);
    await expect(entry(page, R[5])).toBeFocused();
    await expectNextChangeSaid(page);
});

test('the modal\'s Back to the series onto the opener\'s entry, after a publish dropped the photograph a move reached, then All bodies of work: said once', async ({ page }) => {
    await page.clock.install();
    await page.goto(`${origin()}${SERIES}`);
    await waitForHydration(page);
    await entry(page, R[0]).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    // A move to the next photograph, which the publish then drops: ViewerUnavailable, as in the heading's case.
    await viewer(page).getByRole('button', { name: 'Next photograph', exact: true }).click();
    await expect(page).not.toHaveURL(`${origin()}${href(R[0])}`);
    const moved = new URL(page.url()).pathname.split('/').pop() ?? '';
    expect(R).toContain(moved);
    await publishWithout(moved);
    await page.clock.fastForward(30_000);
    await expect(viewer(page).getByRole('heading', { level: 1, name: 'This photograph is no longer here' })).toBeFocused();
    await viewer(page).getByRole('button', { name: 'Back to the series' }).click();
    await expect(page).toHaveURL(`${origin()}${SERIES}`);
    // The opener's entry is still there, so focus goes back to it.
    await expect(entry(page, R[0])).toBeFocused();
    await expectNextChangeSaid(page);
});

// #256: a photograph's own page (the Viewer loaded directly) closes with a link to the series, `?photo=<id>`. The series
// page reached from it puts focus where the modal's Close does: on the photograph's entry, and the page is said, or on the
// heading when the entry isn't there, which says it.

test('a photograph\'s own page: a move, then Close lands on its entry, and the page\'s name is said once', async ({ page }) => {
    await page.goto(`${origin()}${href(R[0])}`);
    await waitForHydration(page);
    await expect(viewer(page)).toHaveAttribute('data-viewer-mode', 'page');
    await viewer(page).getByRole('button', { name: 'Next photograph', exact: true }).click();
    await expect(page).not.toHaveURL(`${origin()}${href(R[0])}`);
    const photoId = new URL(page.url()).pathname.split('/').pop() ?? '';
    expect(R).toContain(photoId);
    const heard = await recordPages(page);
    await viewer(page).getByRole('link', { name: 'Close' }).click();
    await expect(page).toHaveURL(`${origin()}${SERIES}?photo=${photoId}`);
    await expect(viewer(page)).toHaveCount(0);
    await expect(entry(page, photoId)).toBeFocused();
    await expectSaid(page, heard, [NAME]);
    await expect(entry(page, photoId)).toBeFocused();
});

test('a photograph\'s own page whose photograph a publish dropped: Close lands on the heading, which alone says the name', async ({ page }) => {
    await page.goto(`${origin()}${href(R[4])}`);
    await waitForHydration(page);
    await expect(viewer(page)).toHaveAttribute('data-viewer-mode', 'page');
    await publishWithout(R[4]);
    const heard = await recordPages(page);
    await viewer(page).getByRole('link', { name: 'Close' }).click();
    await expect(page).toHaveURL(`${origin()}${SERIES}?photo=${R[4]}`);
    await expect(entry(page, R[4])).toHaveCount(0);
    await expectHeadingAlone(page, heard);
    await expectNextChangeSaid(page);
});

test('the modal\'s Close puts focus on the photograph\'s entry, and the series page is said once', async ({ page }) => {
    await page.goto(`${origin()}${SERIES}`);
    await waitForHydration(page);
    await entry(page, R[5]).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    const heard = await recordPages(page);
    await viewer(page).getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page).toHaveURL(`${origin()}${SERIES}`);
    await expect(entry(page, R[5])).toBeFocused();
    await expectSaid(page, heard, [NAME]);
});

test('a series page reached any other way moves no focus: a plain visit, a link from Work, and a ?photo= the server doesn\'t find', async ({ page }) => {
    await page.goto(`${origin()}${SERIES}`);
    await waitForHydration(page);
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
    await page.goto(`${origin()}/work`);
    await waitForHydration(page);
    await page.locator(`main a[href="${SERIES}"]`).first().click();
    await expect(page).toHaveURL(`${origin()}${SERIES}`);
    await expect(heading(page)).toBeVisible();
    await expect(heading(page)).not.toBeFocused();
    expect(await page.evaluate(() => document.activeElement === document.body || document.activeElement?.closest('main') === null)).toBe(true);
    await page.goto(`${origin()}${SERIES}?photo=${id(99)}`);
    await waitForHydration(page);
    await expect(heading(page)).not.toBeFocused();
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
});
