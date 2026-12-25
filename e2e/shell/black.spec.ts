import type { Locator, Page } from '@playwright/test';
import { CATALOG_ORIGIN, HOME_SERIES } from '../support/catalog-home';
import { waitForHydration } from '../support/hydration';
import { measure } from '../support/measure';
import { expect, test } from '../support/test';
import { failImage } from '../support/failImage';

// Black, OLED (the OLED spec, round 2, approved for build): the screen's own black and nothing else, on the pages next
// has. The photographs meet the screen's edge on Work and a series' head, the nav has no bar or hairline, the KG mark
// is filled, actions are drawn, the menu's swatch is the print edge to edge, Home's slides dip to black, and the focus
// ring keeps its dark band. Home's intro grain and the portrait's ring are styles/__tests__/blackTheme.test.ts's. Dark
// is today's, and the parity gate (e2e/themes/dark-parity.spec.ts) holds it.

test.skip(({ isMobile }) => isMobile, 'Each test sets the 1440 and 390 viewports itself, on the desktop project.');
test.use({ baseURL: CATALOG_ORIGIN });

const BLACK = 'rgb(0, 0, 0)';
const VIEWPORTS = [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
] as const;

async function openBlack(page: Page, path: string, viewport: { width: number; height: number }) {
    await page.setViewportSize(viewport);
    await page.addInitScript(() => localStorage.setItem('theme', 'black'));
    await page.goto(path);
    await waitForHydration(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'black');
}

/**
 * A focused element's ring in Black: its outline's painted box (outside the element when the offset is positive), and
 * the `::after` overlay that draws the visible ring inside it, above the print.
 */
const ringOf = (target: Locator) =>
    target.evaluate((el) => {
        const own = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        const reach = Math.max(0, parseFloat(own.outlineOffset) + parseFloat(own.outlineWidth));
        const overlayHost = el.querySelector('[class*="coverFrame"]') ?? el;
        const after = getComputedStyle(overlayHost, '::after');
        return {
            focused: el.matches(':focus-visible'),
            painted: { left: r.left - reach, right: r.right + reach, top: r.top - reach, bottom: r.bottom + reach },
            viewport: { width: document.documentElement.clientWidth, height: innerHeight },
            outline: { style: own.outlineStyle, color: own.outlineColor },
            overlay: { content: after.content, position: after.position, zIndex: after.zIndex, shadow: after.boxShadow },
        };
    });

/** The ring is all on screen, sideways, and drawn above the print: a white line over a black band, at layer 1. */
function expectRingOnScreenAndAbove(ring: Awaited<ReturnType<typeof ringOf>>, what: string) {
    expect(ring.focused, `${what} shows its ring`).toBe(true);
    expect(ring.painted.left, `${what}'s ring starts on screen`).toBeGreaterThanOrEqual(0);
    expect(ring.painted.right, `${what}'s ring ends on screen`).toBeLessThanOrEqual(ring.viewport.width);
    expect(ring.overlay.content, `${what}'s ring is an overlay`).not.toBe('none');
    expect([ring.overlay.position, ring.overlay.zIndex], `${what}'s ring sits above the print`).toEqual(['absolute', '1']);
    expect(ring.overlay.shadow, `${what}'s ring: the white line and the dark band (P1-1)`).toMatch(/rgb\(255, 255, 255\).*inset.*rgb\(0, 0, 0\).*inset/);
    // The outline stays, transparent, for forced colours (C2-1b).
    expect(ring.outline.style, `${what}'s outline is kept for forced colours`).not.toBe('none');
}

/**
 * A Work entry's ring (#171, B3): the focus token on its title link's ::after, which covers the whole entry. The white
 * outline sits inset at the target's edge over the black band inside it, in a layer above the print, so the screen's
 * edge, which the cover meets, never clips it, and the link's own box draws nothing.
 */
async function expectStretchedRing(link: Locator, what: string) {
    const target = await measure(link, { pseudo: '::after' });
    const own = await measure(link);
    expect(target.focusVisible, `${what} shows its ring`).toBe(true);
    expect(target.box.left, `${what}'s ring starts on screen`).toBeGreaterThanOrEqual(0);
    expect(target.box.right, `${what}'s ring ends on screen`).toBeLessThanOrEqual(target.viewport.width);
    const layer = await link.evaluate((el) => ({ position: getComputedStyle(el, '::after').position, zIndex: getComputedStyle(el, '::after').zIndex }));
    expect([layer.position, layer.zIndex], `${what}'s ring sits above the print`).toEqual(['absolute', '1']);
    expect(target.outline, `${what}: the white line, inset`).toMatchObject({ style: 'solid', width: 3, offset: -3, alpha: 1 });
    expect(target.boxShadow, `${what}: the dark band inside it (P1-1)`).toMatch(/^rgb\(0, 0, 0\) 0px 0px 0px 6px inset$/);
    expect([own.outline.style, own.boxShadow], `${what}'s title draws no ring of its own`).toEqual(['none', 'none']);
}

const style = (page: Page, selector: string, prop: string) => page.locator(selector).first().evaluate((el, name) => getComputedStyle(el).getPropertyValue(name), prop);

for (const viewport of VIEWPORTS) {
    test(`at ${viewport.width}, the shell is black: the ground, no nav bar or hairline, the KG filled, the focus band dark`, async ({ page }) => {
        await openBlack(page, '/work', viewport);
        expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "the body's ground").toBe(BLACK);
        const nav = page.getByRole('navigation', { name: 'Primary' });
        expect(await nav.evaluate((el) => getComputedStyle(el).boxShadow), 'no hairline under the nav').toMatch(/^(none|rgba\(0, 0, 0, 0\)[^,]*)$/);
        expect(await nav.evaluate((el) => getComputedStyle(el).backgroundColor), "the nav's glass is the ground").toBe('rgba(0, 0, 0, 0.94)');
        const mark = nav.locator('[class*="monogram"]').first();
        const kg = await mark.evaluate((el) => ({ fill: getComputedStyle(el).backgroundColor, ink: getComputedStyle(el).color }));
        expect(kg, 'the KG mark is a white disc with black letters').toEqual({ fill: 'rgb(255, 255, 255)', ink: BLACK });
        // Resolved as colours, since the production build writes the tokens short (#fff).
        const ring = await page.evaluate(() => {
            const probe = document.body.appendChild(document.createElement('span'));
            const colour = (token: string) => ((probe.style.color = `var(${token})`), getComputedStyle(probe).color);
            const found = { light: colour('--focus-ring-light'), dark: colour('--focus-ring-dark') };
            probe.remove();
            return found;
        });
        expect(ring, 'the focus ring keeps its dark band (P1-1)').toEqual({ light: 'rgb(255, 255, 255)', dark: BLACK });
    });

    test(`at ${viewport.width}, Work's covers and a series' cover meet the screen's edge, with no box`, async ({ page }) => {
        // At rest, where the layout puts it: scroll-grow scales a card by where it sits on the screen.
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await openBlack(page, '/work', viewport);
        const cover = page.getByRole('main').locator('ul > li').first().locator('[class*="frame"]').first();
        const box = await cover.boundingBox();
        expect(box?.x, "Work's first cover starts at the screen's edge").toBe(0);
        expect(await cover.evaluate((el) => getComputedStyle(el).borderRadius), 'square corners').toBe('0px');
        await page.goto(`/work/${HOME_SERIES.slug}`);
        await waitForHydration(page);
        const head = await page.locator('main figure a').first().boundingBox();
        // Beside the words on a computer, it's the right edge.
        if (viewport.width < 1024) expect(head?.x, "the series' cover starts at the screen's edge").toBe(0);
        else expect((head?.x ?? 0) + (head?.width ?? 0), "the series' cover ends at the screen's edge").toBeCloseTo(await page.evaluate(() => document.documentElement.clientWidth), 0);
    });

    test(`at ${viewport.width}, the focus ring on a Work cover and the series cover stays on screen and above the print`, async ({ page }) => {
        await openBlack(page, '/work', viewport);
        const entry = page.getByRole('main').locator('ul > li h2 > a').first();
        await page.keyboard.press('Tab');
        await entry.evaluate((el) => (el as HTMLElement).focus({ preventScroll: true }));
        await expectStretchedRing(entry, 'a Work entry');
        // Forced colours drop the band, and the outline then shows, solid at 3 px, in the system's colour.
        await page.emulateMedia({ forcedColors: 'active' });
        const forced = await measure(entry, { pseudo: '::after' });
        expect(forced.boxShadow, "a Work entry's band in forced colours").toBe('none');
        expect(forced.outline, "a Work entry's ring in forced colours").toMatchObject({ style: 'solid', width: 3 });
        expect(forced.outline.alpha, "a Work entry's ring in forced colours").toBeGreaterThan(0);
        await page.emulateMedia({ forcedColors: 'none' });
        await page.goto(`/work/${HOME_SERIES.slug}`);
        await waitForHydration(page);
        const cover = page.locator('main figure a').first();
        await page.keyboard.press('Tab');
        await cover.evaluate((el) => (el as HTMLElement).focus({ preventScroll: true }));
        expectRingOnScreenAndAbove(await ringOf(cover), 'the series cover');
        // Focus wins over hover: with the pointer on the focused cover too, the ring stays (M6).
        await cover.hover();
        expectRingOnScreenAndAbove(await ringOf(cover), 'the focused series cover under the pointer');
        // Forced colours drop the shadows, and the inset outline then shows in the system's colour.
        await page.emulateMedia({ forcedColors: 'active' });
        expect((await ringOf(cover)).outline.color, 'the ring in forced colours').not.toBe('rgba(0, 0, 0, 0)');
    });

    test(`at ${viewport.width}, the 404's action is drawn, not filled, and the page is black`, async ({ page }) => {
        await openBlack(page, '/does-not-exist', viewport);
        const action = page.getByRole('main').getByRole('link').first();
        const drawn = await action.evaluate((el) => ({ fill: getComputedStyle(el).backgroundColor, edge: getComputedStyle(el).borderTopColor, ink: getComputedStyle(el).color }));
        expect(drawn).toEqual({ fill: 'rgba(0, 0, 0, 0)', edge: 'rgb(245, 245, 245)', ink: 'rgb(245, 245, 245)' });
        expect(await style(page, 'main', 'background-color')).toBe(BLACK);
    });
}

test("Home's slides dip to black: each half of the crossfade, the next after the last has gone", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() => localStorage.setItem('theme', 'black'));
    await page.goto('/');
    await waitForHydration(page);
    // For its first second a photograph's change counts as a quick step, which doesn't dip (CatalogSequence.tsx).
    await page.waitForTimeout(1200);
    const timing = await page.locator('[class*="slide"][class*="active"]').first().evaluate((el) => {
        const style = getComputedStyle(el);
        const ms = (value: string) => parseFloat(value) * (value.endsWith('ms') ? 1 : 1000);
        return { duration: ms(style.transitionDuration.split(',')[0]), delay: ms(style.transitionDelay.split(',')[0]) };
    });
    expect(timing.delay, 'the next waits for the last to fade out').toBeGreaterThan(0);
    expect(timing.delay, 'each half the crossfade').toBe(timing.duration);
});

test("under reduced motion Home's slides keep today's change, with no dip", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() => localStorage.setItem('theme', 'black'));
    await page.goto('/');
    await waitForHydration(page);
    expect(await page.locator('[class*="slide"][class*="active"]').first().evaluate((el) => getComputedStyle(el).transitionDelay.split(',')[0].trim())).toBe('0s');
});

test("the series cover's hover mark draws above the print, and a missing photograph keeps its edge and diagonal", async ({ page }) => {
    await openBlack(page, `/work/${HOME_SERIES.slug}`, { width: 1440, height: 900 });
    const cover = page.locator('main figure a').first();
    await cover.hover();
    const hover = await cover.locator('[class*="coverFrame"]').first().evaluate((el) => {
        const after = getComputedStyle(el, '::after');
        return { content: after.content, zIndex: after.zIndex, shadow: after.boxShadow };
    });
    expect(hover.content, 'an overlay').not.toBe('none');
    expect(hover.zIndex).toBe('1');
    expect(hover.shadow).toMatch(/rgba\(255, 255, 255, 0\.4\).*inset/);
    // A thumbnail whose image fails: the box keeps its edge and its diagonal in the strong rule (C2-6.5).
    const missing = page.locator('section[aria-labelledby="series-sequence"] [data-photo="unavailable"]').first();
    // Its WebP retry fails too (#6).
    await failImage(page, 'section[aria-labelledby="series-sequence"] ol li a img', missing);
    await expect(missing).toHaveCount(1);
    // Its edge eases in.
    await missing.evaluate((el) => Promise.all(el.getAnimations().filter((animation) => animation.timeline === document.timeline).map((animation) => animation.finished)));
    const paint = await missing.evaluate((el) => ({ image: getComputedStyle(el).backgroundImage, shadow: getComputedStyle(el).boxShadow }));
    expect(paint.image, 'the diagonal').toContain('rgba(255, 255, 255, 0.4)');
    expect(paint.shadow, 'the edge').toBe('rgba(255, 255, 255, 0.4) 0px 0px 0px 1px inset');
});

test("the menu's Black swatch is the print edge to edge, unlike Dark's inset print", async ({ page }) => {
    await openBlack(page, '/work', { width: 1440, height: 900 });
    await page.getByRole('button', { name: /^Theme:/ }).click();
    await expect(page.getByRole('radio', { name: /^Black/ })).toBeChecked();
    const swatch = await page.locator('.theme-menu-preview[data-preview="black"]').evaluate((el) => {
        const photo = el.querySelector('.theme-menu-preview-photo')!.getBoundingClientRect();
        const tile = el.getBoundingClientRect();
        return { fill: getComputedStyle(el).backgroundColor, edge: Math.max(Math.abs(photo.width - tile.width), Math.abs(photo.height - tile.height)) };
    });
    expect(swatch.fill).toBe(BLACK);
    expect(swatch.edge, 'the photo fills the tile').toBeLessThanOrEqual(1);
    expect(await page.locator('.theme-menu-popover').evaluate((el) => getComputedStyle(el).backgroundColor), "the menu's sheet, pure black glass").toMatch(/^color\(srgb 0 0 0 \/ 0\.\d+\)$/);
});
