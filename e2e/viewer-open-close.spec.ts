import type { Page } from '@playwright/test';
import { waitForHydration } from './support/hydration';
import { LONG, photo, serveLongSeries } from './support/longSeries';
import { expect, test } from './support/test';

// Opening a photograph out of its series, closing it, and reloading it meanwhile.

test.describe.configure({ mode: 'serial' });
const origin = serveLongSeries();
const entry = (page: Page, n: number) => page.locator(`[id="photo-${photo(n)}"]`);

/** Opens photograph `n` over the series, from far enough down that the series page has an offset of its own. */
async function open(page: Page, n: number): Promise<void> {
    await page.goto(`${origin()}${LONG}`);
    await waitForHydration(page);
    await entry(page, n).evaluate((link) => link.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await entry(page, n).click();
    await expect(page.locator('dialog[open]')).toBeVisible();
}

test('a photograph reloaded over its series shows its own page from the top, and keeps the place read to after that', async ({ page }) => {
    // Low enough that the photograph's own page scrolls.
    await page.setViewportSize({ width: 390, height: 560 });
    await open(page, 9);
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
    await page.reload();
    await waitForHydration(page);
    await expect(page.locator('main[data-surface="viewer"]')).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await page.evaluate(() => window.scrollTo({ top: 40, behavior: 'instant' }));
    await page.reload();
    await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(40);
    await page.goBack();
    await expect(entry(page, 9)).toBeFocused();
    await expect(entry(page, 9)).toBeInViewport();
});

test('a double-click that opens a photograph leaves nothing selected', async ({ page, hasTouch }) => {
    test.skip(hasTouch, 'A mouse selects; a finger does not.');
    await page.goto(`${origin()}${LONG}`);
    await waitForHydration(page);
    await entry(page, 5).evaluate((link) => link.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const box = (await entry(page, 5).boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator('dialog[open]')).toBeVisible();
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
    await expect(page.locator('dialog[open]')).toBeVisible();
    expect(await page.evaluate(() => window.getSelection()?.type)).not.toBe('Range');
});
