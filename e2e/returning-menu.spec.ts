import type { Page } from '@playwright/test';
import { waitForHydration } from './support/hydration';
import { LONG, serveLongSeries } from './support/longSeries';
import { expect, test } from './support/test';
import { realTouches, twoFingerSpread } from './support/touch';

// On a phone the menu comes back over the page as the visitor scrolls up (components/site/returningMenu.ts): in a
// series, on Work and on About, without the page moving, off a pinched page, and never over what the keyboard has.

test.describe.configure({ mode: 'serial' });
const origin = serveLongSeries();

const menu = (page: Page) => page.getByRole('navigation', { name: 'Primary' });
const boxOf = (page: Page) => menu(page).evaluate((nav: HTMLElement) => ({ top: Math.round(nav.getBoundingClientRect().top), height: nav.offsetHeight }));

async function open(page: Page, path: string) {
    await page.goto(`${origin()}${path}`);
    await waitForHydration(page);
    // Work and About are short here, and the page must have somewhere to scroll.
    await page.evaluate(() => document.querySelector('main')!.style.setProperty('min-height', '3000px'));
}

/** Scrolls by `dy` as a finger does, a little each frame. */
const scrollBy = (page: Page, dy: number) =>
    page.evaluate(async (total) => {
        for (let left = Math.abs(total); left > 0; left -= 20) {
            window.scrollBy({ top: Math.sign(total) * Math.min(20, left), behavior: 'instant' });
            await new Promise((done) => requestAnimationFrame(done));
        }
    }, dy);

for (const path of [LONG, '/work', '/about']) {
    test(`${path} brings the menu back on scrolling up, and nothing on the page moves for it`, async ({ page, isMobile }) => {
        await open(page, path);
        const { height } = await boxOf(page);
        const main = () => page.locator('main').evaluate((el) => Math.round(el.getBoundingClientRect().top + window.scrollY));
        const start = await main();
        await scrollBy(page, 900);
        expect((await boxOf(page)).top).toBeLessThanOrEqual(-height);
        await scrollBy(page, -100);
        if (!isMobile) {
            // A window with room keeps the menu at the page's top.
            await expect(menu(page)).toHaveCSS('position', 'static');
            return;
        }
        await expect.poll(async () => (await boxOf(page)).top).toBe(0);
        expect(await main()).toBe(start);
        // Glass, since photographs pass under it.
        expect(await menu(page).evaluate((nav) => getComputedStyle(nav).backdropFilter || getComputedStyle(nav).getPropertyValue('-webkit-backdrop-filter'))).toContain('blur');
        // It takes a press where it stands.
        expect(await menu(page).getByRole('link', { name: 'Work', exact: true }).evaluate((link) => {
            const box = link.getBoundingClientRect();
            return link.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
        })).toBe(true);
        await scrollBy(page, 100);
        await expect.poll(async () => (await boxOf(page)).top).toBe(-height);
        await scrollBy(page, -900);
        await expect(menu(page)).toHaveCSS('position', 'static');
        expect([(await boxOf(page)).top, await main()]).toEqual([0, start]);
    });
}

test('under reduced motion it still comes back, at once', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'On a phone alone.');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page, LONG);
    await scrollBy(page, 900);
    await scrollBy(page, -60);
    await expect(menu(page)).toHaveAttribute('data-menu', 'back');
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    expect((await boxOf(page)).top).toBe(0);
});

test("it never covers what holds the keyboard's focus", async ({ page, isMobile }) => {
    test.skip(!isMobile, 'On a phone alone.');
    await open(page, LONG);
    const photographs = page.locator('main a[href*="/photo/"]');
    await photographs.nth(8).focus();
    // Back up the page by keyboard, link by link.
    for (let press = 0; press < 5; press++) {
        await page.keyboard.press('Shift+Tab');
        await page.waitForTimeout(400);
        const { held, foot } = await page.evaluate(() => ({ held: document.activeElement!.getBoundingClientRect().top, foot: document.querySelector('nav[aria-label="Primary"]')!.getBoundingClientRect().bottom }));
        expect(held, 'the focused link stands clear of the menu').toBeGreaterThanOrEqual(foot);
    }
});

test('the keyboard finds it whole at once, and holds it', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'On a phone alone.');
    await open(page, LONG);
    await scrollBy(page, 900);
    await page.keyboard.press('Shift');
    await menu(page).getByRole('link', { name: 'Work', exact: true }).focus();
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    expect((await boxOf(page)).top).toBe(0);
    await scrollBy(page, 200);
    await expect(menu(page)).toHaveAttribute('data-menu', 'back');
});

test('with text so large that it takes two rows it stays at the top, and everything in it is still reached', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'On a phone alone.');
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, LONG);
    await page.evaluate(() => document.documentElement.style.setProperty('font-size', '200%'));
    await scrollBy(page, 900);
    await scrollBy(page, -100);
    await expect(menu(page)).toHaveCSS('position', 'static');
    await expect(menu(page)).not.toBeInViewport();
    await scrollBy(page, -800);
    for (const control of await menu(page).locator('a, button').all()) await expect(control).toBeInViewport({ ratio: 1 });
});

test('moving back through it by keyboard leaves the page where it is', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'On a phone alone.');
    await open(page, LONG);
    await scrollBy(page, 900);
    await scrollBy(page, -100);
    await expect(menu(page)).toHaveAttribute('data-menu', 'back');
    const y = await page.evaluate(() => window.scrollY);
    await menu(page).getByRole('link', { name: 'About', exact: true }).focus();
    const at: string[] = [];
    for (let press = 0; press < 4; press++) {
        await page.keyboard.press('Shift+Tab');
        await page.waitForTimeout(200);
        at.push(await page.evaluate(() => `${document.activeElement!.getAttribute('href')} ${window.scrollY}`));
        // Every one of them in sight, the skip link before the menu too.
        expect(await page.evaluate(() => document.activeElement!.getBoundingClientRect().top)).toBeGreaterThanOrEqual(0);
    }
    expect(at).toEqual([`/work ${y}`, `/ ${y}`, `/ ${y}`, `#content ${y}`]);
});

test('it stays off a pinched page', async ({ page, isMobile }) => {
    test.skip(!isMobile || !realTouches(page), 'Only Chromium takes two real fingers here.');
    await open(page, LONG);
    await scrollBy(page, 900);
    await scrollBy(page, -100);
    await expect(menu(page)).toHaveAttribute('data-menu', 'back');
    await twoFingerSpread(page, { from: { x: 200, y: 400 } });
    await expect.poll(() => page.evaluate(() => window.visualViewport!.scale)).toBeGreaterThan(1.1);
    await expect(menu(page)).toHaveAttribute('data-menu', 'away');
    await scrollBy(page, -100);
    await expect(menu(page)).toHaveAttribute('data-menu', 'away');
});
