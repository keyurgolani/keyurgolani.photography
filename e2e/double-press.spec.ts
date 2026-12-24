import { waitForHydration } from './support/hydration';
import { LONG, photo, serveLongSeries } from './support/longSeries';
import { expect, test } from './support/test';

// The second half of a double press lands on whatever the first one uncovered. It opens nothing (OnePress).

test.describe.configure({ mode: 'serial' });
const origin = serveLongSeries();

test('a double press on Close leaves the visitor in the series', async ({ page }) => {
    await page.goto(`${origin()}${LONG}`);
    await waitForHydration(page);
    // The photograph that will be under Close, so the second half has something to open.
    await page.locator(`[id="photo-${photo(9)}"]`).evaluate((link) => link.scrollIntoView({ block: 'start', behavior: 'instant' }));
    await page.locator(`[id="photo-${photo(9)}"]`).click();
    await expect(page.locator('dialog[open]')).toBeVisible();
    const box = (await page.getByRole('button', { name: 'Close' }).boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.click(x, y);
    await page.waitForTimeout(150);
    await page.mouse.click(x, y);
    await page.waitForTimeout(1200);
    await expect(page).toHaveURL(`${origin()}${LONG}`);
    await expect(page.locator('dialog')).toHaveCount(0);
    // A photograph is there to be opened, or this would prove nothing.
    expect(await page.evaluate(([left, top]) => document.elementFromPoint(left, top)?.closest('[id^="photo-"]') != null, [x, y])).toBe(true);
});
