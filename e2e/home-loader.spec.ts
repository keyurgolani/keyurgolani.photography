import type { Locator, Page, TestInfo } from '@playwright/test';
import sharp from 'sharp';
import { STAND_IN_PORTRAIT } from './support/aboutPortrait';
import { CATALOG_ORIGIN } from './support/catalog-home';
import { expectHomeImmersive, photoPoint } from './support/home';
import { waitForHydration } from './support/hydration';
import { expect, setPhotoFixtures, test } from './support/test';

// Home's intro shows About's portrait, the stand-in the servers read from
// their site config folder, and hands off as v1.1.0 did: the portrait glides
// and shrinks into its place, just after the series title (HeroReveal's badgePlace()).
// It greets once: it goes with the controls' first showing, or as soon as the
// visitor does anything, and a return visit has none. The badge and the
// loading portrait take no pointer, and a mouse over
// either tilts it. While the intro plays, the mouse doesn't wake the chrome. A server without a portrait, from the
// start or from partway through, is home-loader-portrait.spec.ts, on a server with a site config folder of its own.
// All of it on playwright.config.ts's catalog server: since #13's slice E Home renders only a published revision.

test.use({ baseURL: CATALOG_ORIGIN });

const main = (page: Page) => page.locator('main[data-interface-state]');
const loading = (page: Page) => page.locator('[class*="portrait"]');
const badge = (page: Page) => page.locator('[data-home-badge]');
const card = (target: Locator) => target.locator('[class*="card"]').first();
const primary = (page: Page) => page.getByRole('navigation', { name: 'Primary' });
const navLink = (page: Page, name: string) => primary(page).getByRole('link', { name, exact: true });

const runsOn = (testInfo: TestInfo, ...projects: string[]) =>
    test.skip(!projects.includes(testInfo.project.name), `Runs on ${projects.join(' and ')}.`);

/**
 * Holds every photograph until the returned function runs, so Home stays loading. A held photograph is an image, so
 * the page's load event waits for it too: navigate with HELD.
 */
async function holdPhotos(page: Page) {
    let release: () => void = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/media/**', async (route) => {
        await released;
        await route.fallback();
    });
    return release;
}

/** A navigation's wait while holdPhotos() holds the photographs: the document, not the load event they keep back. */
const HELD = { waitUntil: 'domcontentloaded' } as const;

/**
 * Opens Home on a first visit with the photographs held, so Home stays
 * loading, and the intro with it unless reduced motion skips it, until `release`.
 */
async function openLoading(page: Page, { intro = 'loading' }: { intro?: 'loading' | 'settled' } = {}) {
    setPhotoFixtures(page, ['white', 'gray', 'black']);
    const release = await holdPhotos(page);
    await page.goto('/', HELD);
    await waitForHydration(page);
    await expect(main(page)).toHaveAttribute('data-home-intro', intro);
    await expect(main(page)).toHaveAttribute('data-home-loading', 'true');
    return release;
}

/** The centre and width of `target`'s box as painted, transforms included. */
const boxOf = (target: Locator) =>
    target.evaluate((el) => {
        const { left, top, width, height } = el.getBoundingClientRect();
        return { x: left + width / 2, y: top + height / 2, width };
    });

type Edges = { left: number; top: number; right: number; bottom: number };
/** How far apart two boxes are, negative when they overlap. */
const gap = (a: Edges, b: Edges) => Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom);

/** The badge's painted oval, and what it keeps clear of: the nav, the series story, the controls and a photograph shown whole. */
const aroundBadge = (page: Page) =>
    page.evaluate(() => {
        const box = (el: Element | null) => {
            if (!el) return null;
            const { left, top, right, bottom } = el.getBoundingClientRect();
            return { left, top, right, bottom };
        };
        /** The words of a line, not the room it could have. */
        const words = (el: Element) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            const { left, top, right, bottom } = range.getBoundingClientRect();
            return { left, top, right, bottom };
        };
        const face = box(document.querySelector('[data-home-badge] [class*="face"]'));
        return {
            oval: face,
            nav: box(document.querySelector('nav[aria-label="Primary"]')),
            title: words(document.querySelector('[data-chrome-region="story"] h1')!),
            statement: box(document.querySelector('[data-chrome-region="story"] p')),
            link: box(document.querySelector('[data-chrome-region="story"] a')),
            work: box(document.querySelector('[data-chrome-region="story"] a[href="/work"]')),
            controls: box(document.querySelector('[data-chrome-region="sequence"] [role="group"]')),
            photo: box(document.querySelector('[data-photo-id][aria-hidden="false"] > picture'))!,
        };
    });

/**
 * The landed badge's box, checked in its place: on the title's line, or over the title where a tall photograph shown
 * whole on a wide window leaves no room after it; clear of the nav, the title's words, its statement,
 * both links and the controls, and of the photograph on an upright phone, which shows it whole; and holding still, so a
 * badge still gliding in fails.
 */
async function inItsPlace(page: Page) {
    const box = await boxOf(badge(page));
    const { width, height } = page.viewportSize()!;
    const place = await badge(page).getAttribute('data-badge-place');
    expect(width >= 960 && width > height ? ['beside', 'above'] : ['beside']).toContain(place);
    const { oval, photo, ...around } = await aroundBadge(page);
    expect(oval).not.toBeNull();
    for (const [name, other] of Object.entries(around)) {
        expect(other, name).not.toBeNull();
        expect(gap(oval!, other!), `the badge's room from the ${name}`).toBeGreaterThanOrEqual(name === 'nav' ? 15.5 : name === 'title' ? (place === 'above' ? 14.5 : 19.5) : 4);
    }
    if (place === 'above') expect(oval!.bottom, 'its foot is over the title').toBeLessThan(around.title.top);
    else {
        expect(oval!.bottom, "its foot is on the title's line").toBeLessThan(around.title.bottom);
        expect(oval!.bottom).toBeGreaterThan(around.title.top);
    }
    if (photo.bottom <= around.title.top || photo.left >= around.title.right) expect(gap(oval!, photo), "the badge's room from the photograph").toBeGreaterThanOrEqual(15.5);
    await page.waitForTimeout(250);
    const later = await boxOf(badge(page));
    for (const key of ['x', 'y', 'width'] as const) expect(Math.abs(later[key] - box[key]), `the badge's ${key} a moment later`).toBeLessThanOrEqual(1);
    return box;
}

const opacityOf = (target: Locator) => target.evaluate((el) => Number(getComputedStyle(el).opacity));

/** The mean relative luminance, 0 to 255, of what's painted in `clip`. */
async function luminanceOf(page: Page, clip: { x: number; y: number; width: number; height: number }) {
    const { data, info } = await sharp(await page.screenshot({ clip })).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let sum = 0;
    for (let i = 0; i < data.length; i += info.channels) sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    return sum / (data.length / info.channels);
}

/** The token in the URL an image shows. */
const tokenOf = (src: string) => /\/about\/portrait\/([0-9a-f]{32})\/w(\d+)\.(avif|webp)$/.exec(new URL(src).pathname);

/** A mouse move onto the photograph, clear of every control, which wakes the chrome. */
async function wakeByMouse(page: Page) {
    const { x, y } = await photoPoint(page);
    await page.mouse.move(x - 40, y + 30);
    await page.mouse.move(x, y, { steps: 2 });
    await expect(main(page)).toHaveAttribute('data-interface-state', 'interactive');
}

test.describe("About's portrait in the intro", () => {
    test("waits at the center over the grain, from the same small variant About's files serve, with its alt", async ({ page }, testInfo) => {
        runsOn(testInfo, 'desktop', 'mobile');
        await openLoading(page);
        const image = loading(page).getByRole('img', { name: STAND_IN_PORTRAIT.alt, exact: true });
        await expect(image).toBeVisible();
        await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
        const shown = tokenOf(await image.evaluate((el: HTMLImageElement) => el.currentSrc));
        expect(shown, 'the image is one of the portrait variants').not.toBeNull();
        // 324 px wide from 768 px up, 260 px below, at the device's pixel ratio: never more than the 800 px variant.
        expect(Number(shown![2])).toBeLessThanOrEqual(800);

        const { width, height } = page.viewportSize()!;
        const centre = await boxOf(loading(page));
        expect(Math.abs(centre.x - width / 2)).toBeLessThanOrEqual(1);
        expect(Math.abs(centre.y - height / 2)).toBeLessThanOrEqual(1);

        // About names the same token, so the browser holds one set of files for both.
        const about = await (await page.request.get('/about')).text();
        expect(about).toContain(`/about/portrait/${shown![1]}/`);
    });

    test('glides and shrinks into its place without fading, stays there while the controls first show, and goes with them for good', async ({ page }, testInfo) => {
        runsOn(testInfo, 'desktop', 'mobile');
        // Every frame from the first: the portrait's opacity and its box, under either class.
        await page.addInitScript(() => {
            const samples: { opacity: number; x: number; y: number; width: number; badge: boolean }[] = [];
            (window as unknown as { __portrait: typeof samples }).__portrait = samples;
            const sample = () => {
                const el = document.querySelector<HTMLElement>('[class*="portrait"], [data-home-badge]');
                if (el && document.documentElement.hasAttribute('data-hydrated')) {
                    const { left, top, height, width } = el.getBoundingClientRect();
                    samples.push({ opacity: Number(getComputedStyle(el).opacity), x: left + width / 2, y: top + height / 2, width, badge: el.hasAttribute('data-home-badge') });
                }
                requestAnimationFrame(sample);
            };
            requestAnimationFrame(sample);
        });
        const release = await openLoading(page);
        release();
        await expect(main(page)).toHaveAttribute('data-home-intro', 'settled', { timeout: 20_000 });
        const place = await inItsPlace(page);
        expect(await opacityOf(badge(page))).toBe(1);

        const samples = await page.evaluate(() => (window as unknown as { __portrait: { opacity: number; x: number; y: number; width: number; badge: boolean }[] }).__portrait);
        const { width, height } = page.viewportSize()!;
        expect(samples.length).toBeGreaterThan(10);
        expect(samples.filter((s) => s.opacity < 1), 'the portrait never fades on the way').toEqual([]);
        // Toward its place and smaller, frame on frame, from the centre.
        const towards = (from: number, to: number) => (to >= from ? 1 : -1);
        const [dx, dy] = [towards(width / 2, place.x), towards(height / 2, place.y)];
        for (let i = 1; i < samples.length; i++) {
            expect((samples[i].x - samples[i - 1].x) * dx, `frame ${i}`).toBeGreaterThanOrEqual(-0.5);
            expect((samples[i].y - samples[i - 1].y) * dy, `frame ${i}`).toBeGreaterThanOrEqual(-0.5);
            expect(samples[i].width, `frame ${i}`).toBeLessThanOrEqual(samples[i - 1].width + 0.5);
        }
        expect(Math.abs(samples[0].x - width / 2)).toBeLessThanOrEqual(1);
        expect(Math.abs(samples[0].y - height / 2)).toBeLessThanOrEqual(1);
        const start = samples[0].width;
        expect(samples.some((s) => s.width < start - 5 && s.width > place.width + 5), 'it passes through the frames between').toBe(true);

        // It goes with the chrome, which wakes without it.
        await expectHomeImmersive(page);
        if (testInfo.project.name === 'desktop') await wakeByMouse(page);
        else {
            const { x, y } = await photoPoint(page);
            await page.touchscreen.tap(x, y);
            await expect(main(page)).toHaveAttribute('data-interface-state', 'interactive');
        }
        await expect(badge(page)).toBeHidden();
        await expectHomeImmersive(page);
    });

    test('the first showing ends when the visitor steps on, fading and never cut, and stays over while the controls stay up', async ({ page }, testInfo) => {
        runsOn(testInfo, 'desktop', 'mobile');
        const release = await openLoading(page);
        release();
        await expect(main(page)).toHaveAttribute('data-home-intro', 'settled', { timeout: 20_000 });
        await expect(main(page)).toHaveAttribute('data-interface-state', 'interactive');
        expect(await opacityOf(badge(page))).toBe(1);
        const seen = badge(page).evaluate((el) => new Promise<number[]>((resolve) => {
            const opacities: number[] = [];
            const sample = () => {
                const { opacity, visibility } = getComputedStyle(el);
                opacities.push(visibility === 'hidden' ? 0 : Number(opacity));
                if (opacities.at(-1) === 0) resolve(opacities);
                else requestAnimationFrame(sample);
            };
            sample();
        }));
        const next = page.getByRole('button', { name: 'Next photograph' });
        if (testInfo.project.name === 'desktop') await next.click();
        else await next.tap();
        const opacities = await seen;
        expect(opacities.some((opacity) => opacity > 0 && opacity < 1), 'it fades').toBe(true);
        await expect(main(page)).toHaveAttribute('data-interface-state', 'interactive');
        expect(await opacityOf(badge(page))).toBe(0);
    });

    test("fades in the chrome's own time, and takes no pointer, so a click or tap on it reaches what's under it", async ({ page }, testInfo) => {
        runsOn(testInfo, 'desktop', 'mobile');
        const release = await openLoading(page);
        expect(await loading(page).evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none');
        release();
        await expect(main(page)).toHaveAttribute('data-home-intro', 'settled', { timeout: 20_000 });
        const style = await badge(page).evaluate((el) => {
            const chrome = getComputedStyle(document.querySelector('[data-home-chrome]')!);
            const { transitionProperty, transitionDuration, pointerEvents } = getComputedStyle(el);
            return { transitionProperty, inTime: transitionDuration.split(', ').every((time) => time === chrome.transitionDuration.split(', ')[0]), pointerEvents };
        });
        expect(style).toEqual({ transitionProperty: 'opacity, visibility', inTime: true, pointerEvents: 'none' });
        const { x, y } = await boxOf(badge(page));
        const hit = await page.evaluate(([px, py]) => !!document.elementFromPoint(px, py)?.closest('[data-home-badge]'), [x, y]);
        expect(hit, 'the badge is never the element under the pointer').toBe(false);
    });

    test('a portrait that fails to load leaves the intro without it, and no badge or broken image after', async ({ page }, testInfo) => {
        runsOn(testInfo, 'desktop', 'mobile');
        await page.route('**/about/portrait/**', (route) => route.fulfill({ status: 500, body: '' }));
        const release = await openLoading(page);
        await expect(loading(page)).toHaveCount(0);
        await expect(page.locator('[class*="grainOverlay"]')).toHaveCount(1);
        release();
        await expectHomeImmersive(page);
        await expect(badge(page)).toHaveCount(0);
        expect(await page.locator('main img').evaluateAll((images) => images.filter((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth === 0).length)).toBe(0);
    });

    test('a return visit skips the intro and starts with the controls up, and has no portrait: they have met', async ({ page }, testInfo) => {
        runsOn(testInfo, 'desktop', 'mobile');
        setPhotoFixtures(page, ['white', 'gray', 'black']);
        await page.goto('/');
        await waitForHydration(page);
        await expectHomeImmersive(page);
        if (testInfo.project.name === 'desktop') await wakeByMouse(page);
        else {
            const { x, y } = await photoPoint(page);
            await page.touchscreen.tap(x, y);
        }
        if (testInfo.project.name === 'desktop') await navLink(page, 'About').click();
        else await navLink(page, 'About').tap();
        await expect(page).toHaveURL('/about');
        if (testInfo.project.name === 'desktop') await navLink(page, 'Home').click();
        else await navLink(page, 'Home').tap();
        await expect(page).toHaveURL('/');
        await expect(main(page)).toHaveAttribute('data-interface-state', 'interactive');
        await expect(main(page)).toHaveAttribute('data-home-intro', 'settled');
        await expect(page.locator('[class*="grainOverlay"]')).toHaveCount(0);
        await expect(badge(page)).toHaveCount(0);
    });

    test('a reload never paints the intro, and carries on from the photograph that was on screen', async ({ page }, testInfo) => {
        runsOn(testInfo, 'desktop', 'mobile');
        // Every frame of each load: whether the intro's cover showed.
        await page.addInitScript(() => {
            const seen = { cover: false };
            (window as unknown as { __cover: typeof seen }).__cover = seen;
            const sample = () => {
                const el = document.querySelector('[class*="grainOverlay"]');
                if (el && getComputedStyle(el).visibility !== 'hidden') seen.cover = true;
                requestAnimationFrame(sample);
            };
            requestAnimationFrame(sample);
        });
        const covered = () => page.evaluate(() => (window as unknown as { __cover: { cover: boolean } }).__cover.cover);
        const shown = page.locator('[data-photo-id][aria-hidden="false"][data-decoded]');
        setPhotoFixtures(page, ['white', 'gray', 'black']);
        await page.goto('/');
        await waitForHydration(page);
        await expect(main(page)).toHaveAttribute('data-home-intro', 'settled', { timeout: 20_000 });
        expect(await covered()).toBe(true);
        const opening = await shown.getAttribute('data-photo-id');
        await page.keyboard.press('ArrowRight');
        await expect(shown).not.toHaveAttribute('data-photo-id', opening!);
        const left = await shown.getAttribute('data-photo-id');
        await page.reload();
        await waitForHydration(page);
        await expect(main(page)).toHaveAttribute('data-home-intro', 'settled');
        await expect(shown).toHaveAttribute('data-photo-id', left!);
        await expect(main(page)).toBeVisible();
        expect(await covered()).toBe(false);
    });

    test('under reduced motion there is no intro, and the badge shows in its place, at once, once loading ends, and never tilts', async ({ page }, testInfo) => {
        runsOn(testInfo, 'desktop', 'mobile');
        await page.emulateMedia({ reducedMotion: 'reduce' });
        const release = await openLoading(page, { intro: 'settled' });
        await expect(page.locator('[class*="grainOverlay"]')).toHaveCount(0);
        await expect(loading(page)).toHaveCount(0);
        // Waiting in its place, hidden, while Home loads.
        await expect(badge(page)).not.toHaveAttribute('data-landed');
        expect(await opacityOf(badge(page))).toBe(0);
        release();
        await expect(badge(page)).toHaveAttribute('data-landed', '', { timeout: 20_000 });
        const box = await inItsPlace(page);
        // The site's reduced-motion rule ends every transition at once, well under 200 ms.
        expect(await badge(page).evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration))).toBeLessThanOrEqual(0.2);
        await expect.poll(() => opacityOf(badge(page))).toBe(1);
        if (testInfo.project.name === 'desktop') {
            await page.mouse.move(box.x + 20, box.y + 20);
            await page.mouse.move(box.x + 30, box.y + 30);
            expect(await card(badge(page)).evaluate((el) => el.style.transform)).toBe('');
        }
    });
});

test.describe('the tilt and the chrome', () => {
    test("a mouse over the loading portrait tilts it and leaves the chrome asleep, so nothing dims it, as on v1.1.0, and Tab wakes the chrome at once", async ({ page }, testInfo) => {
        runsOn(testInfo, 'desktop');
        setPhotoFixtures(page, ['white', 'gray', 'black']);
        // Paused before the load, so the intro stays at its loading frame for as long as the test takes: its exit runs
        // on timers, so the photographs may arrive. They aren't held, since page.screenshot() never finishes while a
        // routed request is held, and luminanceOf() takes one.
        await page.clock.install();
        await page.clock.pauseAt(Date.now() + 1000);
        await page.goto('/');
        await waitForHydration(page);
        await expect(main(page)).toHaveAttribute('data-home-intro', 'loading');
        // The opening photograph has arrived, so Home has stopped loading: what holds the chrome asleep here is the
        // intro's loading frame alone, which HomeChromeController's mouse gate reads. The next test has the
        // photographs still loading as well.
        await expect(main(page)).toHaveAttribute('data-home-loading', 'false');
        const image = loading(page).getByRole('img');
        await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
        const face = await loading(page).locator('[class*="face"]').boundingBox();
        // The middle of the oval, where the scrim would darken it most, before any mouse.
        const clip = { x: face!.x + face!.width / 4, y: face!.y + face!.height / 4, width: face!.width / 2, height: face!.height / 2 };
        const rest = await luminanceOf(page, clip);

        const { x, y } = await boxOf(loading(page));
        await page.mouse.move(x + 20, y + 20);
        await page.mouse.move(x + 120, y + 120, { steps: 3 });
        await expect.poll(() => card(loading(page)).evaluate((el) => el.style.transform)).toMatch(/^perspective\(800px\) translateY\(.+\) rotateX\(.+deg\) rotateY\(.+deg\)$/);
        expect(Number(await card(loading(page)).evaluate((el) => el.style.getPropertyValue('--tilt')))).toBeGreaterThan(0);
        await expect(main(page)).toHaveAttribute('data-interface-state', 'immersive');
        await expect(page.locator('[data-home-vignette]')).toHaveCSS('opacity', '0');

        // Off the card, still moving: it comes back to rest, as bright as before the mouse came.
        await page.mouse.move(40, y);
        await page.mouse.move(60, y + 10, { steps: 2 });
        await expect.poll(() => card(loading(page)).evaluate((el) => el.style.transform)).toBe('');
        // The card's 0.1 s ease back, and the scrim's 220 ms fade had one started.
        await page.waitForTimeout(400);
        await expect(main(page)).toHaveAttribute('data-interface-state', 'immersive');
        const after = await luminanceOf(page, clip);
        expect(Math.abs(after - rest) / rest, `the portrait's luminance, ${after.toFixed(1)} against ${rest.toFixed(1)} at rest`).toBeLessThan(0.02);

        // Tab wakes the chrome at once, with focus drawn on a nav control over the intro.
        const inNav = () => page.evaluate(() => !!document.activeElement?.closest('nav[aria-label="Primary"]'));
        for (let press = 0; press < 5 && !(await inNav()); press++) await page.keyboard.press('Tab');
        expect(await page.evaluate(() => document.activeElement?.matches(':focus-visible') ?? false)).toBe(true);
        expect(await inNav()).toBe(true);
        await expect(page.locator('[data-home-chrome]')).toHaveCSS('opacity', '1');
        await expect(main(page)).toHaveAttribute('data-chrome-holds', /keyboard-focus/);
        await expect(main(page)).toHaveAttribute('data-home-intro', 'loading');

        // The woken nav takes its click while the intro is still up.
        await page.clock.resume();
        const about = navLink(page, 'About');
        const centre = await boxOf(about);
        expect(await page.evaluate(([px, py]) => !!document.elementFromPoint(px, py)?.closest('a[href="/about"]'), [centre.x, centre.y])).toBe(true);
        await about.click();
        await expect(page).toHaveURL('/about');
    });

    test('with the photographs still loading too, a mouse over the loading portrait only tilts it, and nothing dims it', async ({ page }, testInfo) => {
        runsOn(testInfo, 'desktop');
        setPhotoFixtures(page, ['white', 'gray', 'black']);
        await holdPhotos(page);
        await page.clock.install();
        await page.clock.pauseAt(Date.now() + 1000);
        await page.goto('/', HELD);
        await waitForHydration(page);
        await expect(main(page)).toHaveAttribute('data-home-intro', 'loading');
        await expect(main(page)).toHaveAttribute('data-home-loading', 'true');

        const { x, y } = await boxOf(loading(page));
        await page.mouse.move(x + 20, y + 20);
        await page.mouse.move(x + 120, y + 120, { steps: 3 });
        await expect.poll(() => card(loading(page)).evaluate((el) => el.style.transform)).toMatch(/^perspective\(800px\) translateY\(.+\) rotateX\(.+deg\) rotateY\(.+deg\)$/);
        await expect(main(page)).toHaveAttribute('data-interface-state', 'immersive');
        // The scrim's opacity stands in for the luminance reading the test above takes: page.screenshot() never
        // finishes while the photographs are held.
        await expect(page.locator('[data-home-vignette]')).toHaveCSS('opacity', '0');
        await expect(main(page)).toHaveAttribute('data-home-loading', 'true');
    });

    test('a mouse over the landed badge tilts it, and it stays to be met', async ({ page }, testInfo) => {
        runsOn(testInfo, 'desktop');
        const release = await openLoading(page);
        release();
        await expect(main(page)).toHaveAttribute('data-home-intro', 'settled', { timeout: 20_000 });
        const { x, y, width } = await boxOf(badge(page));
        await page.mouse.move(x - width / 2 + 10, y - width / 2 + 10);
        await page.mouse.move(x - width / 2 + 20, y - width / 2 + 20, { steps: 2 });
        await expect.poll(() => card(badge(page)).evaluate((el) => el.style.transform)).toMatch(/^perspective\(800px\) /);
        await expect.poll(() => opacityOf(badge(page))).toBe(1);
        await navLink(page, 'Work').click();
        await expect(page).toHaveURL('/work');
    });

    test('Enter on a nav link during the intro follows it', async ({ page }, testInfo) => {
        runsOn(testInfo, 'desktop', 'mobile');
        await openLoading(page);
        for (let press = 0; press < 10 && !(await navLink(page, 'Work').evaluate((el) => el === document.activeElement)); press++) {
            await page.keyboard.press('Tab');
        }
        await expect(navLink(page, 'Work')).toBeFocused();
        await expect(main(page)).toHaveAttribute('data-home-intro', 'loading');
        await page.keyboard.press('Enter');
        await expect(page).toHaveURL('/work');
    });
});

test.describe("the badge's place on the catalog Home", () => {
    for (const { width, height } of [
        { width: 1920, height: 1080 },
        { width: 1440, height: 900 },
        { width: 1280, height: 800 },
        { width: 1024, height: 768 },
        { width: 768, height: 1024 },
        { width: 390, height: 844 },
        { width: 360, height: 740 },
    ]) {
        test(`the landed badge stands after the series title, clear of everything else, at ${width} x ${height}`, async ({ page }, testInfo) => {
            runsOn(testInfo, 'desktop');
            await page.setViewportSize({ width, height });
            await page.goto('/');
            await waitForHydration(page);
            await expect(main(page)).toHaveAttribute('data-home-intro', 'settled', { timeout: 20_000 });
            await expect(badge(page)).toHaveAttribute('data-landed', '');
            await inItsPlace(page);
        });
    }

    // A phone so short that nothing is left between its photograph and the fixture's title.
    test('where there is no room for it, the badge is out of sight and out of the accessibility tree, with the text enlarged too', async ({ page }, testInfo) => {
        runsOn(testInfo, 'mobile');
        await page.setViewportSize({ width: 320, height: 440 });
        await page.addInitScript(() => localStorage.setItem('theme', 'black'));
        await page.goto('/');
        await waitForHydration(page);
        await expect(main(page)).toHaveAttribute('data-home-intro', 'settled', { timeout: 20_000 });
        await expect(badge(page)).toHaveAttribute('data-landed', '');
        await expect(badge(page)).toHaveAttribute('data-badge-place', 'none');
        const alt = await badge(page).locator('img').getAttribute('alt');
        expect(alt, "the portrait's alt").toBeTruthy();
        const portrait = badge(page).getByRole('img', { name: alt!, exact: true });
        await expect(main(page)).not.toHaveAttribute('data-text-enlarged');
        await expect(badge(page)).toHaveCSS('visibility', 'hidden');
        await expect(badge(page)).toBeHidden();
        await expect(portrait).toHaveCount(0);
        expect(await page.locator('body').ariaSnapshot(), 'the accessibility tree').not.toContain(alt!);
        await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
        await expect(main(page)).toHaveAttribute('data-text-enlarged', '');
        await expect(badge(page)).toHaveAttribute('data-badge-place', 'none');
        await expect(badge(page)).toHaveCSS('visibility', 'hidden');
        await expect(portrait).toHaveCount(0);
    });
});
