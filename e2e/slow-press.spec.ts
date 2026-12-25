import type { Page } from '@playwright/test';
import { waitForHydration } from './support/hydration';
import { LONG, photo, serveLongSeries } from './support/longSeries';
import { expect, test } from './support/test';

// On a slow connection a press shows at once: the link pressed says so until its page comes.

test.describe.configure({ mode: 'serial' });
const origin = serveLongSeries();

/** Holds every page asked for by a press until the returned function lets them go. */
async function holdPages(page: Page): Promise<() => void> {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/*_rsc=*', async (route) => {
        if (route.request().headers()['next-router-prefetch'] === undefined) await held;
        await route.continue().catch(() => undefined);
    });
    return release;
}

for (const [name, from, link, to] of [
    ['a series on Work', '/work', '#series-long a', LONG],
    ['a photograph in a series', LONG, `[id="photo-${photo(5)}"]`, `${LONG}/photo/${photo(5)}`],
    ['the name under a shared photograph', `${LONG}/photo/${photo(5)}`, 'a[data-copyright]', '/about'],
] as const) {
    test(`${name} stays marked from the press until its page is here`, async ({ page }) => {
        await page.goto(`${origin()}${from}`);
        await waitForHydration(page);
        const release = await holdPages(page);
        const pressed = page.locator(link).first();
        await pressed.click();
        await expect(pressed.locator('[data-pending]')).toHaveCount(1);
        await expect(page).toHaveURL(`${origin()}${from}`);
        release();
        await expect(page).toHaveURL(`${origin()}${to}`);
    });
}
