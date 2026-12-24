import type { Page } from '@playwright/test';
import { waitForHydration } from './support/hydration';
import { LONG, photo, serveLongSeries } from './support/longSeries';
import { expect, test } from './support/test';

// At another width a series is laid out again, so the same offset shows other photographs. Turning the phone keeps the
// photograph on screen, and so does turning it at an open photograph and then closing that.

test.describe.configure({ mode: 'serial' });
const origin = serveLongSeries();
const UPRIGHT = { width: 390, height: 844 };
const SIDEWAYS = { width: 844, height: 390 };
const entry = (page: Page, n: number) => page.locator(`[id="photo-${photo(n)}"]`);

test.beforeEach(async ({ page }) => {
    await page.setViewportSize(UPRIGHT);
    await page.goto(`${origin()}${LONG}`);
    await waitForHydration(page);
    await entry(page, 12).evaluate((link) => link.scrollIntoView({ block: 'center', behavior: 'instant' }));
    // Longer than a scroll has to rest to count (KeepOnTurn).
    await page.waitForTimeout(400);
});

test('the photograph on screen is still there turned, and turned back', async ({ page }) => {
    await page.setViewportSize(SIDEWAYS);
    await expect(entry(page, 12)).toBeInViewport({ ratio: 0.4 });
    await page.waitForTimeout(800);
    await page.setViewportSize(UPRIGHT);
    await expect(entry(page, 12)).toBeInViewport({ ratio: 0.4 });
});

test('a photograph closed after a turn is in view in its series', async ({ page }) => {
    await entry(page, 12).click();
    await expect(page.locator('dialog[open]')).toBeVisible();
    await page.setViewportSize(SIDEWAYS);
    await page.getByRole('button', { name: 'Close' }).click();
    await expect(page.locator('dialog')).toHaveCount(0);
    await expect(entry(page, 12)).toBeFocused();
    await expect(entry(page, 12)).toBeInViewport({ ratio: 0.4 });
});
