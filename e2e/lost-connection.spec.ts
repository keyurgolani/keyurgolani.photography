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

test('a move between photographs cut off on its way keeps the one on screen, and goes on', async ({ page, context }) => {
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
