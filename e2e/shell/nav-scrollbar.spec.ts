import { expect, test } from '../support/test';

// Where a scrollbar takes room, as with a mouse on Windows, a long page is narrower than a short one. Playwright hides
// scrollbars, so this file has a browser of its own that shows them.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });
test.skip(({ isMobile }) => isMobile, "A phone's scrollbar takes no room.");

for (const width of [1440, 768, 320]) {
    test(`the menu's links stay put from a short page to a long one at ${width} px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        const measure = async (long: boolean) => {
            await page.goto('/no-such-page');
            if (long) await page.addStyleTag({ content: 'body { min-height: 300vh; }' });
            return page.evaluate(() => ({
                left: document.querySelector('nav[aria-label="Primary"] ul')!.getBoundingClientRect().left,
                scrollbar: window.innerWidth - document.documentElement.clientWidth,
                sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            }));
        };
        const [short, long] = [await measure(false), await measure(true)];
        expect(short.scrollbar, 'the short page has no scrollbar').toBe(0);
        expect(long.scrollbar, 'the long page has one that takes room').toBeGreaterThan(5);
        expect(Math.abs(long.left - short.left)).toBeLessThan(0.1);
        expect(long.sideways, 'and nothing scrolls sideways').toBe(0);
    });
}
