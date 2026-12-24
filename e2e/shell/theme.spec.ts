import type { Page } from '@playwright/test';
import { artist } from '../../data/artist';
import { CATALOG_ORIGIN, HOME_SERIES } from '../support/catalog-home';
import { waitForHydration } from '../support/hydration';
import { expect, test } from '../support/test';

// The theme control: System is the default, and on a dark device it paints Dark, which is today's site exactly; a
// visitor without JavaScript gets their device's Light or Dark too, and no control. These pin what the server sends, what the inline script
// resolves before any Next.js script, that Dark keeps today's grounds, that today's stored `dark` stays Dark and the
// preview's `charcoal` reads as Dark, Black as its own choice, a choice in another tab, and the control under forced
// colours.

test.skip(({ isMobile }) => isMobile, 'The desktop project covers it. SiteNav runs on both in nav.spec.ts.');

// On playwright.config.ts's catalog server, since Home and Work need a published catalog (#13's slice E). Work stands
// where the legacy Gallery did.
test.use({ baseURL: CATALOG_ORIGIN });

const control = (page: Page) => page.getByRole('button', { name: /^Theme:/ });

/**
 * Presses a choice in the open menu at its place on the screen, as a visitor does. click() asks Chromium to scroll the
 * radio into view first, and about once in a hundred it scrolls the page under the fixed menu, which closes the menu.
 */
async function pick(page: Page, name: RegExp) {
    const row = page.getByRole('radio', { name });
    await expect(row).toBeVisible();
    await page.waitForFunction(() => document.querySelector('.theme-menu-popover')?.getAnimations({ subtree: true }).every((a) => a.playState === 'finished'));
    const box = (await row.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
/** The body's background, or '' while the parser hasn't reached the body yet. */
const bodyBackground = (page: Page) => page.evaluate(() => (document.body ? getComputedStyle(document.body).backgroundColor : ''));
/** Dark's ground, on every page: the shell's Gallery After Hours. */
const SHELL_GROUND = 'rgb(8, 10, 9)';
const LIGHT_SHELL = 'rgb(235, 229, 217)';

/** Page errors, and console errors about hydration or React's 418, 423, and 425. */
function watchErrors(page: Page) {
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
    page.on('console', (message) => {
        if (message.type() === 'error' && /hydrat|errors\/(418|423|425)\b|#(418|423|425)\b/i.test(message.text())) problems.push(`console: ${message.text()}`);
    });
    return problems;
}

test('the server sends System painting Dark', async ({ request }) => {
    const html = await (await request.get('/work')).text();
    expect(html).toMatch(/<html[^>]*data-theme="dark"/);
    expect(html).toMatch(/<html[^>]*data-theme-choice="system"/);
});

test('a stored Light choice is on <html> and paints, before any Next.js script runs', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('theme', 'light'));
    // Hold the scripts, not the stylesheets: a pending stylesheet at the top of <head> blocks the inline script.
    let release = () => {};
    const held = new Promise<void>((resolve) => {
        release = resolve;
        setTimeout(resolve, 3_000);
    });
    await page.route('**/_next/static/**/*.js', async (route) => {
        await held;
        await route.continue();
    });
    const problems = watchErrors(page);
    await page.goto('/work', { waitUntil: 'commit' });

    await expect.poll(() => bodyBackground(page)).toBe(LIGHT_SHELL);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    expect(await page.evaluate(() => document.documentElement.hasAttribute('data-hydrated')), 'React has not hydrated yet').toBe(false);

    release();
    await waitForHydration(page);
    await expect(control(page)).toHaveAccessibleName('Theme: Light');
    expect(problems).toEqual([]);
});

for (const [scheme, theme, name] of [
    ['dark', 'dark', 'Theme: System (Dark now)'],
    ['light', 'light', 'Theme: System (Light now)'],
] as const) {
    test(`with nothing stored on a ${scheme} device, System paints ${theme} and the control says so before React runs`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        // No Next.js script ever loads, so nothing hydrates. The inline theme script still runs.
        await page.route('**/_next/static/**/*.js', (route) => route.abort());
        await page.goto('/work', { waitUntil: 'domcontentloaded' });
        await expect(page.locator('html')).toHaveAttribute('data-theme-choice', 'system');
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        expect(await page.evaluate(() => document.documentElement.hasAttribute('data-hydrated')), 'React never hydrated').toBe(false);
        await expect(control(page)).toHaveAccessibleName(name);
    });
}

test('a stored value that is no choice is System, and on a dark device keeps today\'s grounds', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.addInitScript(() => localStorage.setItem('theme', 'blue'));
    await page.goto('/work');
    await waitForHydration(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    expect(await bodyBackground(page)).toBe(SHELL_GROUND);
});

for (const theme of ['dark', 'black', 'light'] as const) {
    for (const path of ['/', '/work', '/about', '/does-not-exist']) {
        test(`${path} logs no page or hydration error in the ${theme} theme`, async ({ page }) => {
            await page.addInitScript((value) => localStorage.setItem('theme', value), theme);
            const problems = watchErrors(page);
            await page.goto(path);
            await waitForHydration(page);
            await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
            await expect(page.getByRole('navigation', { name: 'Primary' })).toBeAttached();
            expect(problems).toEqual([]);
        });
    }
}

// A series or photograph that doesn't exist: React renders the not-found page on the client, where the inline script
// never runs (useStoredChoice, in ThemeProvider).
for (const [theme, name] of [['light', 'Light'], ['bright', 'Bright'], ['black', 'Black']] as const) {
    for (const path of ['/work/does-not-exist', `/work/${HOME_SERIES.slug}/photo/does-not-exist`]) {
        test(`${path} keeps the stored ${theme} theme`, async ({ page }) => {
            await page.emulateMedia({ colorScheme: 'dark' });
            await page.addInitScript((value) => localStorage.setItem('theme', value), theme);
            await page.goto(path);
            await waitForHydration(page);
            await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
            await expect(control(page)).toHaveAccessibleName(`Theme: ${name}`);
        });
    }
}

test("today's stored dark stays Dark, the preview's charcoal reads as Dark, and Black is its own choice", async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.addInitScript(() => {
        if (!sessionStorage.getItem('seeded')) {
            localStorage.setItem('theme', 'dark');
            sessionStorage.setItem('seeded', '1');
        }
    });
    await page.goto('/work');
    await waitForHydration(page);
    const html = page.locator('html');
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect(html).toHaveAttribute('data-theme-choice', 'dark');
    expect(await bodyBackground(page)).toBe(SHELL_GROUND);
    await expect(control(page)).toHaveAccessibleName('Theme: Dark');

    await control(page).click();
    // A pointer's choice applies in the view transition's callback, a frame later.
    await pick(page, /^Black/);
    await expect(page.getByRole('radio', { name: /^Black/ })).toBeChecked();
    await expect(html).toHaveAttribute('data-theme', 'black');
    await expect(html).toHaveAttribute('data-theme-choice', 'black');
    expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe('black');
    await page.keyboard.press('Escape');
    await expect(control(page)).toHaveAccessibleName('Theme: Black');
    // The menu, opened again in Black, keeps its sheet and its checked ring (the remap's review, M1).
    await control(page).click();
    await expect(page.getByRole('radio', { name: /^Black/ })).toBeChecked();
    const sheet = await page.locator('.theme-menu-popover').evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(sheet, "the menu's sheet in Black").not.toBe('rgba(0, 0, 0, 0)');
    const ring = await page.locator('.theme-menu-option:has(.theme-menu-radio:checked) .theme-menu-preview').evaluate((el) => getComputedStyle(el).boxShadow);
    expect(ring, "the checked preview's ring in Black").not.toBe('none');
    await page.keyboard.press('Escape');
    await page.reload();
    await expect(html).toHaveAttribute('data-theme', 'black');

    // The preview's stored Dark, `charcoal`, reads as Dark with no write.
    await page.evaluate(() => localStorage.setItem('theme', 'charcoal'));
    await page.reload();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect(html).toHaveAttribute('data-theme-choice', 'dark');
    expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe('charcoal');
});

test("Arrow Down on the open menu's button goes to the checked choice, and the page stays where it is", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 640 });
    await page.goto('/work');
    await waitForHydration(page);
    await control(page).focus();
    await expect(control(page)).toHaveAttribute('popovertarget', /.+/);
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('radio', { name: /^System/ })).toBeFocused();
    await expect(page.locator('html')).toHaveAttribute('data-theme-choice', 'system');
    // From there the arrows choose.
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('html')).toHaveAttribute('data-theme-choice', 'light');
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.locator('.theme-menu-popover')).toBeVisible();
});

test('a choice made in another tab applies here too', async ({ context, page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/work');
    await waitForHydration(page);
    const other = await context.newPage();
    await other.goto('/work');
    await waitForHydration(other);
    await other.evaluate(() => localStorage.setItem('theme', 'bright'));
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'bright');
    await expect(control(page)).toHaveAccessibleName('Theme: Bright');
    await other.close();
});

test('under forced colours the swatch keeps an edge, and only the chosen row shows a check', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark', forcedColors: 'active' });
    await page.goto('/work');
    await waitForHydration(page);
    expect(await page.locator('.theme-menu-swatch').evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
    await control(page).click();
    await expect(page.getByRole('radio', { name: /^System/ })).toBeChecked();
    const checks = await page.locator('.theme-menu-check').evaluateAll((marks) => marks.map((mark) => getComputedStyle(mark).visibility));
    expect(checks).toEqual(['visible', 'hidden', 'hidden', 'hidden', 'hidden']);
});

test('a choice in the control applies at once, is stored, and a reload keeps it from first paint', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/work');
    await waitForHydration(page);
    const html = page.locator('html');
    await expect(control(page)).toHaveAccessibleName('Theme: System (Dark now)');

    await control(page).click();
    // A pointer's choice applies in the view transition's callback, a frame later.
    await pick(page, /^Light/);
    await expect(page.getByRole('radio', { name: /^Light/ })).toBeChecked();
    await expect(html).toHaveAttribute('data-theme', 'light');
    expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe('light');
    await page.keyboard.press('Escape');
    await expect(control(page)).toHaveAccessibleName('Theme: Light');

    await page.route('**/_next/static/**/*.js', (route) => route.abort());
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(html).toHaveAttribute('data-theme', 'light');
    await expect(control(page)).toHaveAccessibleName('Theme: Light');
});

test("a press before the menu's styles land waits, marked busy, and opens the menu once they're in (R2-P3-3)", async ({ page, request }) => {
    // The page's own stylesheets are the ones its HTML links; the popover's come later, with its chunk. Hold only those.
    const html = await (await request.get('/work')).text();
    const firstLoad = new Set(
        [...html.matchAll(/<link\b[^>]*>/g)]
            .map((match) => match[0])
            .filter((tag) => /\brel="stylesheet"/.test(tag))
            .map((tag) => new URL(/\bhref="([^"]+)"/.exec(tag)![1], 'http://x').pathname),
    );
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let asked = 0;
    await page.route('**/*.css', async (route) => {
        if (!firstLoad.has(new URL(route.request().url()).pathname)) {
            asked++;
            await held;
        }
        await route.continue();
    });
    await page.goto('/work');
    await waitForHydration(page);
    // The button has no popovertarget until the styles are in, so this press can only wait.
    await expect(control(page)).not.toHaveAttribute('popovertarget');
    await control(page).click();
    await expect(control(page)).toHaveAttribute('aria-busy', 'true');
    await expect.poll(() => asked).toBeGreaterThan(0);
    const open = () => page.locator('[popover]').evaluate((el) => el.matches(':popover-open'));
    expect(await open()).toBe(false);
    release();
    await expect.poll(open).toBe(true);
    await expect(control(page)).not.toHaveAttribute('aria-busy');
    await expect(control(page)).toHaveAttribute('popovertarget');
});

test.describe('with JavaScript disabled', () => {
    test.use({ javaScriptEnabled: false });

    for (const [scheme, shell] of [['dark', SHELL_GROUND], ['light', LIGHT_SHELL]] as const) {
        for (const [path, heading] of [
            ['/work', 'Bodies of work'],
            ['/about', artist.profile.statementHeading],
        ] as const) {
            test(`${path} shows its heading and SiteNav in ${scheme} on a ${scheme} device, with no theme control`, async ({ page }) => {
                await page.emulateMedia({ colorScheme: scheme });
                await page.goto(path);
                // The attribute is the server's either way: Light comes from its own stylesheet (scripts/noScriptLight.mjs).
                await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
                await expect(page.locator('html')).toHaveCSS('color-scheme', scheme);
                await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
                await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
                // Nothing in the menu could work without JavaScript, so it isn't offered (R2-P2-6).
                await expect(page.getByRole('button', { name: /^Theme:/ })).toHaveCount(0);
                expect(await bodyBackground(page)).toBe(shell);
            });
        }
    }

    test('a page that does not exist is Light on a light device too', async ({ page }) => {
        await page.emulateMedia({ colorScheme: 'light' });
        for (const path of ['/does-not-exist', '/work/does-not-exist']) {
            await page.goto(path);
            await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
            expect(await bodyBackground(page), path).toBe(LIGHT_SHELL);
        }
    });

    // The sheet is gathered from the stylesheets at build time, so this holds it to what a visitor with scripts gets.
    for (const width of [390, 1280]) {
        test(`Light without scripts is Light with them, at ${width} px`, async ({ page, browser }) => {
            const scripted = await browser.newContext({ javaScriptEnabled: true, baseURL: CATALOG_ORIGIN, colorScheme: 'light', reducedMotion: 'reduce', viewport: { width, height: 800 } });
            await page.setViewportSize({ width, height: 800 });
            await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
            const other = await scripted.newPage();
            const looks = (target: Page) =>
                target.locator('body, nav[aria-label="Primary"], main, main :is(h1, h2, p, a, figure, figcaption, img, picture, li, span)').evaluateAll((els) =>
                    els
                        .filter((el) => el.getClientRects().length > 0)
                        .map((el) => {
                            const s = getComputedStyle(el);
                            return `${el.tagName} ${[s.color, s.backgroundColor, s.borderTopColor, s.borderRadius, s.boxShadow, s.fontFamily, s.width, s.marginTop].join(' | ')}`;
                        }),
                );
            for (const path of ['/work', `/work/${HOME_SERIES.slug}`, '/about']) {
                await Promise.all([page.goto(path), other.goto(path)]);
                await waitForHydration(other);
                await expect(other.locator('html')).toHaveAttribute('data-theme', 'light');
                expect(await looks(page), path).toEqual(await looks(other));
            }
            await scripted.close();
        });
    }
});

test('under reduced motion a switch starts next to no transitions, however many elements it recolours', async ({ page }) => {
    // The v1.3.0 phone scroll regression: the reduced-motion baseline's 0.01 ms of `all` on every element made a switch
    // start a transition per element and colour, about 45,000 on the 5,000-photo series. ThemeProvider's
    // data-theme-swap and its rule in app/globals.css stop them; drop either and this counts hundreds.
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await page.goto(`/work/${HOME_SERIES.slug}`);
    await waitForHydration(page);
    await control(page).click();
    const light = page.getByRole('radio', { name: /^Light/ });
    await expect(light).toBeVisible();
    await light.hover();
    const elements = await page.evaluate(() => {
        const counted = window as unknown as { transitionRuns: number };
        counted.transitionRuns = 0;
        document.addEventListener('transitionrun', () => void counted.transitionRuns++, true);
        return document.querySelectorAll('body *').length;
    });
    // A series page in CI's fixture holds enough elements: an unguarded switch still starts at least one transition per
    // recoloured element, several times the ceiling below.
    expect(elements, 'a page with enough elements that an unguarded switch would count far past the ceiling').toBeGreaterThanOrEqual(100);

    await light.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute('data-theme-swap')), 'the guard comes off two frames later').toBe(false);
    // A few frames more, for any 0.01 ms transition's events to land.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 100)))));
    const runs = await page.evaluate(() => (window as unknown as { transitionRuns: number }).transitionRuns);
    // The radio's own :checked and the menu's rows may start a handful; a recoloured page starts one per element.
    expect(runs, `transitions a switch started, against ${elements} elements`).toBeLessThanOrEqual(20);
});
