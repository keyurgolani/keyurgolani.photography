import type { Locator, Page } from '@playwright/test';
import { expectNotObscured } from '../support/focus';
import { expectHomeImmersive } from '../support/home';
import { waitForHydration } from '../support/hydration';
import { expectTabOrderMatchesVisualOrder } from '../support/keyboard';
import { expectReflow } from '../support/reflow';
import { CATALOG_ORIGIN } from '../support/catalog-home';
import { checkSurface } from '../support/surface';
import { parkPointer } from '../support/synthetic';
import { expect, test } from '../support/test';

// SiteNav on both #1 projects: order, names, and the current page per route,
// the #1 surface checks, reflow, normal flow outside Home, and no motion
// under reduce. On Home, its place in the chrome's nav region, above the
// slideshow controls. On playwright.config.ts's catalog server, since Home
// and Work need a published catalog (#13's slice E): Work stands where the
// legacy Gallery did.

test.use({ baseURL: CATALOG_ORIGIN });

const primary = (page: Page) => page.getByRole('navigation', { name: 'Primary' });
const navControls = (page: Page) => primary(page).locator('a, button');
const toggles = (page: Page) => page.getByRole('button', { name: /^Theme:/ });
const slideshow = (page: Page) => page.getByRole('group', { name: 'Slideshow' });
const TOGGLE = /^Theme: /;

/** The aria-label of whatever has focus, or its rendered text, which skips the toggle's hidden other name. */
const focusedName = (page: Page) =>
    page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        return el?.getAttribute('aria-label') ?? el?.innerText.replace(/\s+/g, ' ').trim() ?? '';
    });

async function open(page: Page, path: string, theme: 'dark' | 'light' = 'dark') {
    if (theme === 'light') await page.addInitScript(() => localStorage.setItem('theme', 'light'));
    await page.goto(path);
    await waitForHydration(page);
    await expect(primary(page)).toBeVisible();
}

type Box = { left: number; top: number; right: number; bottom: number };
const boxOf = (target: Locator) =>
    target.evaluate((el): Box => {
        const { left, top, right, bottom } = el.getBoundingClientRect();
        return { left, top, right, bottom };
    });
const overlap = (a: Box, b: Box) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;

for (const [path, current] of [['/work', 'Work'], ['/about', 'About'], ['/does-not-exist', null]] as const) {
    test(`on ${path} Tab goes skip link, wordmark, Home, Work, About, then the toggle, and ${current ?? 'no link'} is the current page`, async ({ page }) => {
        await open(page, path);
        const stops: string[] = [];
        for (let press = 0; press < 6; press++) {
            await page.keyboard.press('Tab');
            stops.push(await focusedName(page));
        }
        expect(stops.slice(0, 5)).toEqual(['Skip to content', 'KG, Keyur Golani', 'Home', 'Work', 'About']);
        expect(stops[5]).toMatch(TOGGLE);
        await expect(primary(page).locator('[aria-current="page"]')).toHaveText(current ? [current] : []);
        await expect(toggles(page)).toHaveCount(1);
    });
}

for (const path of ['/', '/work', '/about']) {
    test(`on ${path} the skip link shows under focus alone, and the next Tab after it is past the menu`, async ({ page }) => {
        await open(page, path);
        const skip = page.getByRole('link', { name: 'Skip to content' });
        await expect(skip).toHaveCSS('clip-path', 'inset(50%)');
        await page.keyboard.press('Tab');
        await expect(skip).toBeFocused();
        await expect(skip).toHaveCSS('clip-path', 'none');
        const { width, height } = (await skip.boundingBox())!;
        expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
        const entries = await page.evaluate(() => history.length);
        await page.keyboard.press('Enter');
        await expect(page.locator('#content')).toBeFocused();
        await expect(skip).toHaveCSS('clip-path', 'inset(50%)');
        expect(await page.evaluate(() => [history.length, location.hash])).toEqual([entries, '']);
        await page.keyboard.press('Tab');
        expect(await primary(page).evaluate((nav) => Boolean(nav.compareDocumentPosition(document.activeElement!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
    });
}

test('SiteNav reads left to right in DOM and Tab order', async ({ page }) => {
    await open(page, '/work');
    await expectTabOrderMatchesVisualOrder(page, navControls(page));
});

test('the theme circle stands on the page edge on a wide screen, and its ring stays on a phone, with the links centred', async ({ page }) => {
    await open(page, '/work');
    for (const [width, inset] of [[1440, 0], [390, 2]] as const) {
        await page.setViewportSize({ width, height: 800 });
        const { edge, circle, button, centre } = await primary(page).evaluate((nav) => {
            const right = (selector: string) => nav.querySelector(selector)!.getBoundingClientRect().right;
            const list = nav.querySelector('ul')!.getBoundingClientRect();
            return { edge: nav.clientWidth - parseFloat(getComputedStyle(nav).paddingRight), circle: right('.theme-menu-swatch'), button: right('button'), centre: (list.left + list.right) / 2 };
        });
        expect(edge - circle, `the circle's inset at ${width}`).toBeCloseTo(inset, 0);
        expect(width - button, `room for the ring at ${width}`).toBeGreaterThanOrEqual(6);
        // On a phone the wordmark is 44 px wide, as the button is.
        if (width === 390) expect(Math.abs(centre - width / 2)).toBeLessThan(1);
    }
});

test('on / Home is the current page', async ({ page }) => {
    await open(page, '/');
    await expect(primary(page).locator('[aria-current="page"]')).toHaveText(['Home']);
    await expect(toggles(page)).toHaveCount(1);
});

for (const path of ['/', '/work', '/about']) {
    test(`on ${path} a link lights to the full ink under the pointer`, async ({ page }, testInfo) => {
        test.skip(testInfo.project.name === 'mobile', 'Hover styles only apply to fine pointers.');
        await open(page, path);
        const link = primary(page).locator('ul a:not([aria-current])').first();
        const ink = await primary(page).evaluate((nav) => getComputedStyle(nav).color);
        await expect(link).not.toHaveCSS('color', ink);
        await link.hover();
        await expect(link).toHaveCSS('color', ink);
    });
}

test('the labels are visible text at rest, and the wordmark shows KG', async ({ page }) => {
    await open(page, '/work');
    for (const name of ['Home', 'Work', 'About']) {
        await expect(primary(page).getByRole('link', { name, exact: true })).toHaveText(name);
        await expect(primary(page).getByRole('link', { name, exact: true })).toBeVisible();
    }
    await expect(primary(page).getByRole('link', { name: 'KG, Keyur Golani' }).getByText('KG', { exact: true })).toBeVisible();
});

for (const path of ['/', '/work', '/about']) {
    test(`on ${path} a link lights to the full ink under keyboard focus, as it does under the pointer`, async ({ page }) => {
        await open(page, path);
        await page.keyboard.press('Tab');
        const link = primary(page).locator('ul a:not([aria-current])').first();
        const ink = await primary(page).evaluate((nav) => getComputedStyle(nav).color);
        await expect(link).not.toHaveCSS('color', ink);
        await link.focus();
        await expect(link).toHaveCSS('color', ink);
    });
}

for (const theme of ['dark', 'light'] as const) {
    for (const path of ['/work', '/about', '/does-not-exist']) {
        test(`SiteNav passes the #1 checks on ${path} in the ${theme} theme`, async ({ page }) => {
            await open(page, path, theme);
            await checkSurface(page, { controls: [navControls(page)] });
        });
    }
}

test('SiteNav reflows at 320 px with 200% text, with no horizontal scroll', async ({ page }) => {
    await open(page, '/work');
    await expectReflow(navControls(page));
    await page.setViewportSize({ width: 320, height: 640 });
    await page.evaluate(() => document.documentElement.style.setProperty('font-size', '200%'));
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
    }));
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
});

test('at 320 px the row stands with room to spare, since Safari and Firefox set the words 3 px wider than Chromium', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await open(page, '/work');
    const { height, spare } = await primary(page).evaluate((nav) => {
        const items = nav.children[1].getBoundingClientRect();
        const inner = nav.clientWidth - 2 * parseFloat(getComputedStyle(nav).paddingLeft);
        return { height: nav.getBoundingClientRect().height, spare: inner - items.width - 2 * 44 - 2 * 8 };
    });
    expect(height).toBe(56);
    expect(spare).toBeGreaterThanOrEqual(8);
});

for (const [width, rows] of [[390, 2], [320, 3]] as const) {
    test(`at ${width} px and 200% text the three links share a row, and the menu takes ${rows}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        await open(page, '/work');
        await page.evaluate(() => document.documentElement.style.setProperty('font-size', '200%'));
        const centres = await navControls(page).evaluateAll((controls) =>
            controls.map((control) => control.getBoundingClientRect()).map(({ top, bottom }) => Math.round((top + bottom) / 2)),
        );
        expect(new Set(centres.slice(1, 4)).size, 'Home, Work and About').toBe(1);
        // The rows' centres, 1 px of rounding apart at most.
        expect(centres.filter((centre, i) => i === 0 || centre - centres[i - 1] > 2).length).toBe(rows);
    });
}

for (const path of ['/work', '/about']) {
    test(`SiteNav sits in normal flow on ${path}`, async ({ page }) => {
        await open(page, path);
        const positions = await primary(page).evaluate((nav) => {
            const found: string[] = [];
            for (let node: Element | null = nav; node && node !== document.body; node = node.parentElement) {
                found.push(getComputedStyle(node).position);
            }
            return found;
        });
        expect(positions[0]).toBe('static');
        expect(positions.filter((position) => position === 'fixed' || position === 'sticky')).toEqual([]);
    });
}

test('a missing page under /work/ marks no link as the current page', async ({ page }) => {
    await open(page, '/work/does-not-exist');
    await expect(primary(page).locator('[aria-current]')).toHaveCount(0);
});

for (const width of [320, 1280]) {
    test(`on / the revealed SiteNav and the slideshow controls don't overlap at ${width} px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await open(page, '/');
        // Keyboard focus in the chrome shows it and holds it.
        await page.keyboard.press('Tab');
        await expect.poll(() => primary(page).evaluate((nav) => parseFloat(getComputedStyle(nav.closest('[data-home-chrome]') ?? nav).opacity))).toBe(1);
        expect(overlap(await boxOf(primary(page)), await boxOf(slideshow(page)))).toBe(false);
        await expect(toggles(page)).toHaveCount(1);
    });
}

test('the KG mark answers the pointer and the keyboard alike', async ({ page }, testInfo) => {
    await open(page, '/work');
    const wordmark = primary(page).getByRole('link', { name: 'KG, Keyur Golani' });
    const mark = wordmark.getByText('KG', { exact: true });
    await expect(mark).toHaveCSS('box-shadow', 'none');
    if (testInfo.project.name !== 'mobile') {
        await wordmark.hover();
        await expect(mark).not.toHaveCSS('box-shadow', 'none');
        await parkPointer(page);
        await expect(mark).toHaveCSS('box-shadow', 'none');
    }
    // By keyboard its ring turns full ink too, with no halo, which would run under the focus ring.
    const resting = await mark.evaluate((el) => getComputedStyle(el).borderTopColor);
    await page.keyboard.press('Tab');
    await wordmark.focus();
    await expect(mark).not.toHaveCSS('border-top-color', resting);
    await expect(mark).toHaveCSS('border-top-color', await mark.evaluate((el) => getComputedStyle(el).color));
    await expect(mark).toHaveCSS('box-shadow', 'none');
});

test.describe('on /about at short screens, over the in-flow portrait', () => {
    // The legacy About's fixed bottom portrait reached up behind SiteNav on short screens and painted over the links.
    // Since #11 the portrait sits in flow below SiteNav, and nothing in main is fixed or sticky.
    const portraitImages = (page: Page) => page.getByTestId('about-portrait').locator('img');

    for (const [width, height] of [[844, 390], [568, 320]] as const) {
        test(`at ${width} by ${height} each control keeps its ring clear of the portrait, and each link takes a click or tap at its centre`, async ({ page }, testInfo) => {
            await page.setViewportSize({ width, height });
            await open(page, '/about');
            await expect(portraitImages(page)).not.toHaveCount(0);
            const pinned = await page.locator('main').evaluate((main) =>
                [main, ...Array.from(main.querySelectorAll('*'))].filter((el) => /^(fixed|sticky)$/.test(getComputedStyle(el).position)).map((el) => el.tagName),
            );
            expect(pinned, 'nothing in main is fixed or sticky').toEqual([]);

            for (const control of await navControls(page).all()) await expectNotObscured(control, [portraitImages(page)]);

            for (const [name, path] of [['Home', '/'], ['Work', '/work'], ['About', '/about']] as const) {
                const link = primary(page).getByRole('link', { name, exact: true });
                const atCentre = await link.evaluate((el) => {
                    const { left, top, width: w, height: h } = el.getBoundingClientRect();
                    const hit = document.elementFromPoint(left + w / 2, top + h / 2);
                    return hit !== null && el.contains(hit);
                });
                expect(atCentre, `${name} is the element at its own centre`).toBe(true);
                if (testInfo.project.name === 'mobile') await link.tap();
                else await link.click();
                await expect(page).toHaveURL(path);
                if (path === '/about') continue;
                await page.goto('/about');
                await waitForHydration(page);
            }
        });
    }
});

test.describe('on / on a short screen', () => {
    // The screens where the settled portrait once reached up behind SiteNav and took the hit at every link's centre.
    // Settled Home's portrait is the badge now, under the chrome and taking no pointer, and keyboard focus reveals the chrome and holds it.
    const SHORT_SCREENS = [[640, 400], [667, 375], [568, 320], [740, 360], [736, 414], [768, 400]] as const;
    const portrait = (page: Page) => page.locator('[class*="portrait"]');

    /** Whether a click or tap at the centre of `target` lands on it. */
    const takesItsCentre = (target: Locator) =>
        target.evaluate((el) => {
            const { left, top, width, height } = el.getBoundingClientRect();
            const hit = document.elementFromPoint(left + width / 2, top + height / 2);
            return hit !== null && el.contains(hit);
        });

    /** Presses Tab until `target` has focus, so the focus is keyboard focus. */
    async function tabTo(page: Page, target: Locator) {
        for (let press = 0; press < 14; press++) {
            if (await target.evaluate((el) => el === document.activeElement)) return;
            await page.keyboard.press('Tab');
        }
        await expect(target).toBeFocused();
    }

    const checks = () => SHORT_SCREENS.forEach(([width, height]) => {
        test(`at ${width} by ${height} the links keep their rings in view and take a click or tap`, async ({ page }, testInfo) => {
            await page.setViewportSize({ width, height });
            await open(page, '/');
            await expectHomeImmersive(page);
            await expect(portrait(page)).toHaveCount(0);

            for (const name of ['Home', 'Work', 'About']) {
                const link = primary(page).getByRole('link', { name, exact: true });
                await tabTo(page, link);
                await expectNotObscured(link, []);
            }

            for (const [name, path] of [['Home', '/'], ['Work', '/work'], ['About', '/about']] as const) {
                const link = primary(page).getByRole('link', { name, exact: true });
                await tabTo(page, link);
                expect(await takesItsCentre(link), `${name} is the element at its own centre`).toBe(true);
                if (testInfo.project.name === 'mobile') await link.tap();
                else await link.click();
                await expect(page).toHaveURL(path);
                if (path === '/') continue;
                await page.goBack();
                await expect(page).toHaveURL('/');
                // Off the menu it pressed, which holds the controls up while the pointer rests there.
                await parkPointer(page);
                await expectHomeImmersive(page);
            }
        });
    });

    test.describe('with motion on', checks);

    test.describe('under reduced motion', () => {
        // No intro and no portrait, and the links keep their rings and their hits the same way.
        test.beforeEach(async ({ page }) => {
            await page.emulateMedia({ reducedMotion: 'reduce' });
        });
        checks();
    });
});

test.describe('under reduced motion', () => {
    test.beforeEach(async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
    });

    test('nothing in SiteNav transitions or transforms', async ({ page }) => {
        await open(page, '/work');
        const moving = await primary(page).evaluate((nav) => {
            const found: string[] = [];
            for (const el of [nav, ...Array.from(nav.querySelectorAll('*'))]) {
                const style = getComputedStyle(el);
                if (style.transform !== 'none') found.push(`${el.tagName} transforms ${style.transform}`);
                for (const value of style.transitionDuration.split(',')) {
                    const text = value.trim();
                    const ms = text.endsWith('ms') ? parseFloat(text) : parseFloat(text) * 1000;
                    if (ms > 0.01) found.push(`${el.tagName} transitions for ${text}`);
                }
            }
            return found;
        });
        expect(moving).toEqual([]);
    });
});
