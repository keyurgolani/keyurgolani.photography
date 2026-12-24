import { CATALOG_ORIGIN, HOME_OPENING, HOME_SERIES } from './support/catalog-home';
import { expect, test } from './support/test';

// Home with scripts off: the opening can't play, so its cover isn't there, and the photograph, the menu, the title and
// both links are (components/home/noScriptStyle.ts).

test.use({ baseURL: CATALOG_ORIGIN, javaScriptEnabled: false });

test('without JavaScript Home shows its photograph, menu, title and links, and the links work', async ({ page }) => {
    await page.goto('/');
    const photograph = page.locator(`[data-photo-id="${HOME_OPENING}"] img`);
    await expect(photograph).toBeVisible();
    // Neither the cover nor the portrait is over it.
    await expect(page.locator('[class*="grainOverlay"]')).toBeHidden();
    await expect(page.locator('[class*="portrait"]')).toBeHidden();
    await expect(page.locator('[data-home-chrome]')).toHaveCSS('opacity', '1');
    await expect(page.getByRole('heading', { level: 1, name: HOME_SERIES.title })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Work', exact: true })).toBeVisible();
    // The slideshow's buttons need a script.
    await expect(page.getByRole('button', { name: 'Next photograph' })).toBeHidden();
    await page.getByRole('link', { name: 'Enter the series' }).click();
    await expect(page).toHaveURL(`/work/${HOME_SERIES.slug}`);
});
