import type { Page } from '@playwright/test';
import { waitForHydration } from './support/hydration';
import { LONG, photo, serveLongSeries } from './support/longSeries';
import { expect, test } from './support/test';

// With no connection a press leaves the visitor on the page they have, with a line that says why, and the page they
// pressed opens when the connection is back. It used to end on the browser's own error page.

test.describe.configure({ mode: 'serial' });
const origin = serveLongSeries();
const notice = (page: Page) => page.locator('[data-offline-notice]');

test('a press while offline waits on this page, then opens', async ({ page, context }) => {
    await page.goto(`${origin()}${LONG}`);
    await waitForHydration(page);
    await context.setOffline(true);
    await page.locator('nav a[href="/about"]').first().click();
    await expect(notice(page)).toBeVisible();
    await expect(page).toHaveURL(`${origin()}${LONG}`);
    await context.setOffline(false);
    await expect(page).toHaveURL(`${origin()}/about`);
    await expect(notice(page)).toHaveCount(0);
});

/** The photograph on screen in the Viewer, once the connection is lost there. */
const shown = (page: Page) => page.locator('dialog[open] figure[data-viewer-current] img');
const loaded = (page: Page) => shown(page).evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0);
const file = (page: Page) => shown(page).evaluate((image: HTMLImageElement) => image.currentSrc.split('/').pop()!.split('.')[0]);

test('Zoom with no connection enlarges the photograph that is here, and its larger file comes with the connection', async ({ page, context, isMobile }) => {
    test.skip(isMobile, 'A sharp phone has the largest file already.');
    await page.goto(`${origin()}${LONG}`);
    await waitForHydration(page);
    await page.locator(`[id="photo-${photo(5)}"]`).click();
    await expect.poll(() => loaded(page)).toBe(true);
    const fitted = await file(page);
    await context.setOffline(true);
    const zoom = page.locator('dialog[open]').getByRole('button', { name: 'Zoom' });
    await zoom.click();
    await expect(zoom).toHaveAttribute('aria-pressed', 'true');
    await page.waitForTimeout(800);
    await expect(page.locator('[data-photo="unavailable"]')).toHaveCount(0);
    expect([await loaded(page), await file(page)]).toEqual([true, fitted]);
    await context.setOffline(false);
    await expect.poll(() => file(page)).not.toBe(fitted);
    expect(await loaded(page)).toBe(true);
    await expect(zoom).toHaveAttribute('aria-pressed', 'true');
});

test('a photograph that failed with no connection comes when it returns', async ({ page, context }) => {
    // From the start: a phone may have the file from the series page already.
    await page.route('**/media/**', (route) => route.abort());
    await page.goto(`${origin()}${LONG}`);
    await waitForHydration(page);
    await page.locator(`[id="photo-${photo(5)}"]`).click();
    await expect(page.locator('dialog[open] [data-photo="unavailable"]')).toBeVisible();
    await context.setOffline(true);
    await page.unroute('**/media/**');
    await context.setOffline(false);
    await expect.poll(() => loaded(page)).toBe(true);
});

/** No page asked for ahead, so the move's own request is the one cut off: with the next page in already, it's just made. */
const askNothingAhead = (page: Page) => page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true } }));

test('a move between photographs cut off on its way keeps the one on screen, and goes on', async ({ page, context }) => {
    await askNothingAhead(page);
    await page.goto(`${origin()}${LONG}`);
    await waitForHydration(page);
    await page.locator(`[id="photo-${photo(5)}"]`).click();
    await expect(page.locator('dialog[open]')).toBeVisible();
    await page.route(`**/photo/${photo(6)}?*`, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 600));
        await route.continue().catch(() => undefined);
    });
    await page.keyboard.press('ArrowRight');
    await context.setOffline(true);
    await expect(page.locator('[data-viewer-offline]')).toBeVisible();
    await expect(page.locator('dialog[open]')).toBeVisible();
    await expect(page).toHaveURL(`${origin()}${LONG}/photo/${photo(5)}`);
    await context.setOffline(false);
    await expect(page).toHaveURL(`${origin()}${LONG}/photo/${photo(6)}`);
    await expect(page.locator('[data-viewer-offline]')).toHaveCount(0);
});

for (const cut of ['asked for offline', 'cut off on its way']) {
    test(`a move ${cut} waits while the visitor is zoomed in, and is made once the zoom ends`, async ({ page, context }) => {
        await askNothingAhead(page);
        await page.goto(`${origin()}${LONG}`);
        await waitForHydration(page);
        await page.locator(`[id="photo-${photo(5)}"]`).click();
        await expect.poll(() => loaded(page)).toBe(true);
        if (cut === 'asked for offline') await context.setOffline(true);
        else await page.route(`**/photo/${photo(6)}?*`, async (route) => {
            await new Promise((resolve) => setTimeout(resolve, 600));
            await route.continue().catch(() => undefined);
        });
        await page.keyboard.press('ArrowRight');
        await context.setOffline(true);
        await expect(page.locator('[data-viewer-offline]')).toBeVisible();
        const zoom = page.locator('dialog[open]').getByRole('button', { name: 'Zoom' });
        await zoom.click();
        // The cut request has failed by then, and waits.
        await page.waitForTimeout(1200);
        await context.setOffline(false);
        await expect(page.locator('[data-viewer-offline]')).toHaveCount(0);
        await page.waitForTimeout(1500);
        await expect(zoom).toHaveAttribute('aria-pressed', 'true');
        await expect(page).toHaveURL(`${origin()}${LONG}/photo/${photo(5)}`);
        await zoom.click();
        await expect(page).toHaveURL(`${origin()}${LONG}/photo/${photo(6)}`);
    });
}
