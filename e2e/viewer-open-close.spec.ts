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

test('Close on a reloaded photograph goes back to its series, at the photograph moved on to, and adds nothing to Back', async ({ page }) => {
    await open(page, 5);
    const length = await page.evaluate(() => history.length);
    await page.reload();
    await waitForHydration(page);
    await page.getByRole('button', { name: 'Next photograph' }).click();
    await expect(page).toHaveURL(new RegExp(`${photo(6)}$`));
    await page.getByRole('link', { name: 'Close' }).click();
    // The browser's Navigation API says the series is right before it. Without one, the link takes the photograph's place.
    const told = await page.evaluate(() => 'navigation' in window);
    await expect(page).toHaveURL(`${origin()}${LONG}${told ? '' : `?photo=${photo(6)}`}`);
    await expect(entry(page, 6)).toBeFocused();
    await expect(entry(page, 6)).toBeInViewport();
    expect(await page.evaluate(() => history.length)).toBe(length);
});

test('Close on a photograph opened by its link takes its place in the history', async ({ page }) => {
    await page.goto(`${origin()}/about`);
    await page.goto(`${origin()}${LONG}/photo/${photo(5)}`);
    await waitForHydration(page);
    await page.getByRole('link', { name: 'Close' }).click();
    await expect(page).toHaveURL(`${origin()}${LONG}?photo=${photo(5)}`);
    await expect(entry(page, 5)).toBeFocused();
    await page.goBack();
    await expect(page).toHaveURL(`${origin()}/about`);
});

test('closing a photograph, over its series or on its own page, is never logged as the page shifting', async ({ page }) => {
    await page.addInitScript(() => {
        const seen: number[] = [];
        Object.assign(window, { shifts: seen });
        new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) seen.push((entry as PerformanceEntry & { value: number }).value);
        }).observe({ type: 'layout-shift', buffered: true });
    });
    const shifts = () => page.evaluate(() => (window as unknown as { shifts: number[] }).shifts);
    const settle = async () => {
        await expect(entry(page, 5)).toBeFocused();
        // The copy that flies back has landed.
        await expect(page.locator('body > [aria-hidden="true"] img')).toHaveCount(0);
        await page.waitForTimeout(300);
    };
    await open(page, 5);
    await page.waitForTimeout(600);
    await page.evaluate(() => void ((window as unknown as { shifts: number[] }).shifts.length = 0));
    await page.getByRole('button', { name: 'Close' }).click();
    await settle();
    expect(await shifts()).toEqual([]);
    await page.goto(`${origin()}${LONG}/photo/${photo(5)}`);
    await waitForHydration(page);
    await page.waitForTimeout(300);
    await page.evaluate(() => void ((window as unknown as { shifts: number[] }).shifts.length = 0));
    await page.getByRole('link', { name: 'Close' }).click();
    await settle();
    expect(await shifts()).toEqual([]);
});
