import type { Locator, Page } from '@playwright/test';
import sharp from 'sharp';
import { artist } from '../data/artist';
import { curly } from '../lib/site/curly';
import { expectNoA11yViolations } from './support/a11y';
import { STAND_IN_PORTRAIT } from './support/aboutPortrait';
import { expectFocusRingVisible, expectNoFadeOnBlur, expectRingNotClipped } from './support/focus';
import { waitForHydration } from './support/hydration';
import { expectReflow } from './support/reflow';
import { expectMinTargetSize } from './support/targets';
import { expect, test } from './support/test';

// The About subset of #1: the navigation links and theme control in full,
// Tab reach and the ring for the external links, and axe. #11's own checks
// on those links are in about-links.spec.ts. #12's checks on the statement
// and portrait are at the end.

const ENABLED = artist.destinations.filter((destination) => destination.enabled);

const primary = (page: Page) => page.getByRole('navigation', { name: 'Primary' });
const navLinks = (page: Page) => primary(page).getByRole('link');
const themeControl = (page: Page) => page.getByRole('button', { name: /^Theme:/ });
const links = (page: Page) => page.getByRole('navigation', { name: /^External profiles( and contact)?$/ }).getByRole('link');
const source = (page: Page) => links(page).filter({ hasText: /^Site source \(opens in a new tab\)$/ });

/** Stops with an aria-label report it, links without one their href, and the theme control its rendered name. */
const focusedStop = (page: Page) =>
    page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        return el?.getAttribute('aria-label') ?? el?.getAttribute('href') ?? el?.innerText.replace(/\s+/g, ' ').trim();
    });

async function openAbout(page: Page) {
    await page.goto('/about');
    await waitForHydration(page);
    await expect(links(page)).toHaveCount(ENABLED.length);
}

test('passes axe', async ({ page }) => {
    await openAbout(page);
    await expectNoA11yViolations(page);
});

test('Tab goes through the skip link and SiteNav, its theme control last, then the external links and a phone\'s foot, and Shift+Tab walks back', async ({ page, isMobile }) => {
    await openAbout(page);
    const stops = ['#content', 'KG, Keyur Golani', '/', '/work', '/about', 'Theme: System (Dark now)', ...ENABLED.map((destination) => destination.href), ...(isMobile ? ['/', '/work'] : [])];
    const forward: (string | undefined)[] = [];
    for (let press = 0; press < stops.length; press++) {
        await page.keyboard.press('Tab');
        forward.push(await focusedStop(page));
    }
    expect(forward).toEqual(stops);
    const back: (string | undefined)[] = [];
    for (let press = 1; press < stops.length; press++) {
        await page.keyboard.press('Shift+Tab');
        back.push(await focusedStop(page));
    }
    expect(back).toEqual(stops.slice(0, -1).reverse());
});

test('a phone ends on Home and Work, close under the links, and a wider window has only whose photographs these are', async ({ page, isMobile }) => {
    await openAbout(page);
    const foot = page.getByRole('contentinfo').getByRole('link');
    await expect(page.getByRole('contentinfo').getByText('© Keyur Golani')).toBeVisible();
    if (!isMobile) return expect(foot).toHaveCount(0);
    await expect(foot).toHaveText(['Home', 'Work']);
    await expectMinTargetSize(foot, 44);
    const [last, first] = [await links(page).last().boundingBox(), await foot.first().boundingBox()];
    expect(first!.y - (last!.y + last!.height), 'the gap from the links to the foot').toBeLessThan(80);
    await foot.last().click();
    await expect(page).toHaveURL('/work');
});

test('Enter on the theme control opens its menu on the checked choice, an arrow chooses, and Escape closes it', async ({ page }) => {
    await openAbout(page);
    const html = page.locator('html');
    await themeControl(page).focus();
    // Focus loads the menu's styles; it opens once they're in.
    await expect(themeControl(page)).toHaveAttribute('popovertarget', /.+/);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('radio', { name: /^System/ })).toBeChecked();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('radio', { name: /^System/ })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(html).toHaveAttribute('data-theme-choice', 'light');
    await expect(html).toHaveAttribute('data-theme', 'light');
    await page.keyboard.press('Escape');
    await expect(themeControl(page)).toBeFocused();
    // Tabbing on past the menu closes it, and focus stays where it went.
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('radio', { name: /^Light/ })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(links(page).first()).toBeFocused();
    await expect(page.locator('.theme-menu-popover')).toBeHidden();
});

// Work links to /work, which this server, with nothing published, answers with #21's error page at that URL.
for (const [name, href, path] of [['Work', '/work', '/work'], ['Home', '/', '/']] as const) {
    test(`Enter on the ${name} link goes to ${path}`, async ({ page }) => {
        await openAbout(page);
        await expect(primary(page).getByRole('link', { name, exact: true })).toHaveAttribute('href', href);
        await primary(page).getByRole('link', { name, exact: true }).focus();
        await page.keyboard.press('Enter');
        await expect(page).toHaveURL(path);
    });
}

test('the theme control, the Primary links, and the external links show the focus ring', async ({ page }) => {
    await openAbout(page);
    for (const group of [themeControl(page), navLinks(page), links(page)]) {
        for (const target of await group.all()) await expectFocusRingVisible(target);
    }
});

test.describe('in a short 1280 by 400 window', () => {
    test.use({ viewport: { width: 1280, height: 400 } });

    test('no overflow container clips an external link ring', async ({ page }) => {
        await openAbout(page);
        for (const target of await links(page).all()) await expectRingNotClipped(target);
    });
});

test('the external links reflow at 320 px without overlap', async ({ page }) => {
    await openAbout(page);
    await expectReflow(links(page));
});

test('every external link shows its label at rest, so nothing waits for hover or focus', async ({ page }) => {
    await openAbout(page);
    const list = page.getByRole('navigation', { name: /^External profiles( and contact)?$/ });
    // What each element in the list shows, which hover or focus must not change.
    const shown = () =>
        list.evaluate((nav) =>
            [nav, ...Array.from(nav.querySelectorAll('*'))].map((el) => {
                const { display, visibility, opacity } = getComputedStyle(el);
                return `${el.tagName} ${display} ${visibility} ${opacity}`;
            }),
        );
    const atRest = await shown();
    for (const [index, link] of (await links(page).all()).entries()) {
        await expect(link.getByText(ENABLED[index].label, { exact: true })).toBeVisible();
        await link.hover();
        expect(await shown(), `hovering ${ENABLED[index].label}`).toEqual(atRest);
        await link.focus();
        expect(await shown(), `focusing ${ENABLED[index].label}`).toEqual(atRest);
    }
});

test('the Site source link and the rest drop their focus ring at once on blur', async ({ page }) => {
    await openAbout(page);
    await expect(source(page)).toHaveCount(1);
    for (const target of await links(page).all()) await expectNoFadeOnBlur(target);
});

// #12's statement and portrait: the content from data/artist.ts, the reading
// order, the portrait's size, alt, and fallback, long copy, 200% text, and
// stacking. The motion checks on the portrait are in about-links.spec.ts.
// The portrait is the generated stand-in the servers read from their site
// config folder (e2e/support/write-site-config.ts), never a committed file.

/** The profile as a visitor reads it: typed with straight marks, shown with curled ones. */
const profile = { ...artist.profile, statementHeading: curly(artist.profile.statementHeading), statementParagraphs: artist.profile.statementParagraphs.map(curly) };
/** Absorbs subpixel layout. */
const SLACK = 0.5;

const main = (page: Page) => page.getByRole('main');
const portrait = (page: Page) => page.getByTestId('about-portrait');
const heading = (page: Page) => main(page).getByRole('heading', { level: 1 });
/** The statement's paragraphs, which are the article's own p children. */
const paragraphs = (page: Page) => main(page).locator('article > p');
const caption = [profile.name, profile.alias].filter(Boolean).join(' · ');

type Box = { left: number; top: number; right: number; bottom: number };
const boxOf = (target: Locator): Promise<Box> =>
    target.evaluate((el) => {
        const { left, top, right, bottom } = el.getBoundingClientRect();
        return { left, top, right, bottom };
    });
/** The color of the portrait frame's left border, halfway down, as painted. */
async function frameTone(page: Page): Promise<number[]> {
    const box = await boxOf(portrait(page));
    const shot = await page.screenshot({ clip: { x: Math.round(box.left) + 4, y: Math.round((box.top + box.bottom) / 2), width: 1, height: 1 } });
    return [...(await sharp(shot).removeAlpha().raw().toBuffer())];
}
const intersects = (a: Box, b: Box) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > SLACK && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > SLACK;

/** Horizontal scroll, and text in main that overflows its own box, the viewport's sides, or a clipping ancestor. */
const readabilityProblems = (page: Page) =>
    page.evaluate((slack) => {
        const problems: string[] = [];
        const root = document.documentElement;
        if (root.scrollWidth > root.clientWidth) problems.push(`the page scrolls sideways, ${root.scrollWidth} px wide in ${root.clientWidth}`);
        for (const el of Array.from(document.querySelectorAll<HTMLElement>('main h1, main p, main figcaption'))) {
            const name = `${el.tagName.toLowerCase()} "${(el.textContent ?? '').slice(0, 24)}"`;
            if (el.scrollWidth > el.clientWidth + slack) problems.push(`${name} overflows its box`);
            const box = el.getBoundingClientRect();
            if (box.left < -slack || box.right > root.clientWidth + slack) problems.push(`${name} runs past the side of the viewport`);
            for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
                const { overflowX, overflowY } = getComputedStyle(node);
                if (![overflowX, overflowY].some((value) => value === 'hidden' || value === 'clip')) continue;
                const clip = node.getBoundingClientRect();
                if (box.left < clip.left - slack || box.right > clip.right + slack || box.top < clip.top - slack || box.bottom > clip.bottom + slack) {
                    problems.push(`${name} is clipped by ${node.tagName.toLowerCase()}`);
                }
            }
        }
        return problems;
    }, SLACK);

/** Portrait above the heading above the first link. */
async function expectStacked(page: Page) {
    const [figure, title, first] = [await boxOf(portrait(page)), await boxOf(heading(page)), await boxOf(links(page).first())];
    expect(figure.bottom, 'the portrait sits above the heading').toBeLessThanOrEqual(title.top + SLACK);
    expect(title.bottom, 'the heading sits above the links').toBeLessThanOrEqual(first.top + SLACK);
}

/** Portrait left of the heading, the heading above the first link. */
async function expectSideBySide(page: Page) {
    const [figure, title, first] = [await boxOf(portrait(page)), await boxOf(heading(page)), await boxOf(links(page).first())];
    expect(figure.right, 'the portrait sits left of the statement').toBeLessThanOrEqual(title.left + SLACK);
    expect(title.bottom, 'the heading sits above the links').toBeLessThanOrEqual(first.top + SLACK);
}

/** The figure, the heading, the paragraphs, and the links clear the Primary nav and each other. */
async function expectNoOverlap(page: Page) {
    const nav = await boxOf(primary(page));
    const parts: [string, Box][] = [
        ['the portrait', await boxOf(portrait(page))],
        ['the heading', await boxOf(heading(page))],
    ];
    for (const [index, paragraph] of (await paragraphs(page).all()).entries()) parts.push([`paragraph ${index + 1}`, await boxOf(paragraph)]);
    parts.push(['the links', await boxOf(page.getByRole('navigation', { name: /^External profiles( and contact)?$/ }))]);
    const problems: string[] = [];
    for (const [index, [name, box]] of parts.entries()) {
        if (intersects(box, nav)) problems.push(`${name} meets the Primary nav`);
        for (const [other, otherBox] of parts.slice(index + 1)) if (intersects(box, otherBox)) problems.push(`${name} meets ${other}`);
    }
    expect(problems).toEqual([]);
}

/**
 * Every fixed or sticky element on the page, anywhere in the document, and
 * which of About's parts (expectNoOverlap's, plus the portrait's caption)
 * meet one, at the top of the page and scrolled to its end. The parts that
 * meet one are reported by name.
 */
async function expectClearOfPinned(page: Page) {
    const problems: string[] = [];
    for (const end of ['top', 'bottom'] as const) {
        await page.evaluate((to) => window.scrollTo({ top: to === 'top' ? 0 : document.documentElement.scrollHeight, behavior: 'instant' }), end);
        const found = await page.evaluate((slack) => {
            const visible = (el: Element) => {
                const style = getComputedStyle(el);
                const box = el.getBoundingClientRect();
                // The skip link is clipped away whole, drawn nowhere and taking no press, until the keyboard is on it.
                return style.display !== 'none' && style.visibility !== 'hidden' && style.clipPath !== 'inset(50%)' && box.width > 0 && box.height > 0;
            };
            // A phone's menu waits above the screen until a visitor scrolls up (m-395), where it covers nothing.
            const onScreen = (el: Element) => {
                const { top, bottom } = el.getBoundingClientRect();
                return bottom > 0 && top < innerHeight;
            };
            const pinned = Array.from(document.querySelectorAll('body *')).filter((el) => /^(fixed|sticky)$/.test(getComputedStyle(el).position) && visible(el) && onScreen(el));
            const parts = Array.from(
                document.querySelectorAll('[data-testid="about-portrait"], [data-testid="about-portrait"] figcaption, main h1, main article > p, main nav[aria-label^="External profiles"] a'),
            );
            const hits: string[] = [];
            for (const part of parts) {
                const a = part.getBoundingClientRect();
                for (const pin of pinned) {
                    if (pin.contains(part) || part.contains(pin)) continue;
                    const b = pin.getBoundingClientRect();
                    if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > slack && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > slack) {
                        hits.push(`${part.tagName.toLowerCase()} "${(part.textContent ?? '').trim().slice(0, 24)}" meets the ${getComputedStyle(pin).position} ${pin.tagName.toLowerCase()}`);
                    }
                }
            }
            return { parts: parts.length, hits };
        }, SLACK);
        expect(found.parts, `About's parts were found at the ${end}`).toBeGreaterThan(0);
        for (const hit of found.hits) problems.push(`at the ${end}: ${hit}`);
    }
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    expect(problems, 'nothing meets a fixed or sticky element at either end of the page').toEqual([]);
}

/**
 * #179's frame: the photo's box is 4:3 stacked and 4:5 side by side. Stacked, its height is capped at
 * min(45svh, 28rem), so on a small phone or a tablet the cap wins over the ratio and the heading
 * stays in the first viewport.
 */
async function expectFrameRatio(page: Page, layout: 'stacked' | 'side by side') {
    const { width, height, cap } = await portrait(page).locator(':scope > div').first().evaluate((el) => {
        const box = el.getBoundingClientRect();
        const probe = document.createElement('div');
        probe.style.cssText = 'position:absolute;visibility:hidden;height:max(12rem, min(45svh, 28rem))';
        document.body.append(probe);
        const cap = probe.getBoundingClientRect().height;
        probe.remove();
        return { width: box.width, height: box.height, cap };
    });
    const room = await portrait(page).evaluate((el) => el.clientWidth);
    expect(Math.abs(width - room), 'the photo fills its frame from side to side').toBeLessThanOrEqual(1);
    if (layout === 'side by side') {
        expect(width / height, 'the frame is 4:5 side by side').toBeCloseTo(4 / 5, 2);
    } else if ((width * 3) / 4 <= cap + SLACK) {
        expect(width / height, 'the frame is 4:3 stacked').toBeCloseTo(4 / 3, 2);
    } else {
        expect(Math.abs(height - cap), `the frame is capped at min(45svh, 28rem), ${cap} px`).toBeLessThanOrEqual(1);
    }
}

/** The width of the portrait variant the browser chose, from its /about/portrait/<token>/w<width>.<format> URL. */
async function portraitRung(page: Page): Promise<number> {
    const image = portrait(page).locator('img');
    await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
    const source = await image.evaluate((el: HTMLImageElement) => el.currentSrc);
    const rung = /\/about\/portrait\/[0-9a-f]{32}\/w(\d+)\.(?:avif|webp)$/.exec(new URL(source).pathname)?.[1];
    expect(rung, source).toBeDefined();
    return Number(rung);
}

test.describe('the statement and portrait', () => {
    test('render the authored profile: heading, paragraphs, no biography, and the captioned portrait, on the about surface', async ({ page }) => {
        await openAbout(page);
        await expect(heading(page)).toHaveText(profile.statementHeading);
        await expect(heading(page)).toHaveAttribute('data-testid', 'about-heading');
        await expect(paragraphs(page)).toHaveText(profile.statementParagraphs);
        await expect(main(page).getByRole('heading')).toHaveCount(1);
        await expect(portrait(page).locator('figcaption')).toHaveText(caption);
        await expect(page.locator('main[data-surface="about"]')).toHaveCount(1);
        await expect(primary(page)).not.toHaveAttribute('data-surface');
    });

    test("the portrait loads from the host's site config folder, content-hashed, upright, and stripped, with portrait.json's alt and focal point", async ({ page }) => {
        await openAbout(page);
        const image = portrait(page).getByRole('img', { name: STAND_IN_PORTRAIT.alt, exact: true });
        await expect(image).toHaveAttribute('width', String(STAND_IN_PORTRAIT.width));
        await expect(image).toHaveAttribute('height', String(STAND_IN_PORTRAIT.height));
        await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
        const source = new URL(await image.evaluate((el: HTMLImageElement) => el.currentSrc));
        expect(source.pathname).toMatch(/^\/about\/portrait\/[0-9a-f]{32}\/w(400|800|1200|1920)\.(avif|webp)$/);
        // Stored on its side with EXIF orientation 6: the server turned it upright.
        const natural = await image.evaluate((el: HTMLImageElement) => ({ width: el.naturalWidth, height: el.naturalHeight }));
        expect(natural.height).toBeGreaterThan(natural.width);
        const { x, y } = STAND_IN_PORTRAIT.focalPoint;
        await expect(image).toHaveCSS('object-position', `${x}% ${y}%`);
        await expect(image).toHaveCSS('object-fit', 'cover');

        const response = await page.request.get(source.pathname);
        expect(response.status()).toBe(200);
        expect(response.headers()['cache-control']).toBe('public, max-age=31536000, immutable');
        const body = await response.body();
        // The stand-in carries EXIF with GPS and a camera serial. None of it reaches a visitor.
        for (const marker of ['Exif', 'GPS', 'STAND-IN-SERIAL', 'Stand-in Camera']) expect(body.includes(Buffer.from(marker, 'latin1')), marker).toBe(false);
        // The page names no static or optimizer copy of a portrait.
        expect(await page.content()).not.toMatch(/_next\/static\/media\/front|assets\/profile|_next\/image\?url=%2F_next%2Fstatic%2Fmedia%2Ffront/);
    });

    test("the portrait paints profile 1's LQIP behind it once its set has one, cropped at the focal point, and the image still loads", async ({ page }) => {
        // The server starts the set as it starts, and the LQIP comes after every variant, so a later render carries it.
        await expect
            .poll(
                async () => {
                    await openAbout(page);
                    return portrait(page).getByRole('img', { name: STAND_IN_PORTRAIT.alt, exact: true }).evaluate((el: HTMLImageElement) => el.style.backgroundImage);
                },
                { timeout: 30_000, intervals: [250, 500, 1000] },
            )
            .toMatch(/^url\("data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}"\)$/);
        const image = portrait(page).getByRole('img', { name: STAND_IN_PORTRAIT.alt, exact: true });
        const { x, y } = STAND_IN_PORTRAIT.focalPoint;
        await expect(image).toHaveCSS('background-position', `${x}% ${y}%`);
        await expect(image).toHaveCSS('background-size', 'cover');
        await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
    });

    test('a token that is not the current portrait is a no-store 404', async ({ page }) => {
        const response = await page.request.get(`/about/portrait/${'0'.repeat(32)}/w800.webp`);
        expect(response.status()).toBe(404);
        expect(response.headers()['cache-control']).toBe('no-store');
    });

    test('come first in main: the first focusable element in main is an external link, after the heading', async ({ page }) => {
        await openAbout(page);
        const first = await main(page).evaluate((el) => {
            const focusable = el.querySelector<HTMLElement>('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])');
            const h1 = el.querySelector('h1');
            return {
                inLinks: Boolean(focusable?.closest('nav[aria-label^="External profiles"]')),
                afterHeading: Boolean(h1 && focusable && h1.compareDocumentPosition(focusable) & Node.DOCUMENT_POSITION_FOLLOWING),
            };
        });
        expect(first).toEqual({ inLinks: true, afterHeading: true });
    });

    test('read in order on this project, clear of the Primary nav, with nothing clipped', async ({ page, isMobile }, testInfo) => {
        await openAbout(page);
        if (isMobile) await expectStacked(page);
        else await expectSideBySide(page);
        await expectNoOverlap(page);
        expect(await readabilityProblems(page)).toEqual([]);
        await testInfo.attach(`about-${testInfo.project.name}.png`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    });

    test('a failed portrait request leaves the name panel and no broken image', async ({ page }) => {
        await page.route('**/about/portrait/**', (route) => route.fulfill({ status: 500, body: '' }));
        await openAbout(page);
        await expect(portrait(page)).toHaveText(caption);
        await expect(main(page).locator('img')).toHaveCount(0);
        await expect(main(page).locator('figcaption')).toHaveCount(0);
        await expect(heading(page)).toHaveText(profile.statementHeading);
        expect(await readabilityProblems(page)).toEqual([]);
    });

    test('with the portrait gone, the statement and links still read in order', async ({ page }) => {
        await openAbout(page);
        await portrait(page).evaluate((el) => el.remove());
        await expect(heading(page)).toBeVisible();
        const [title, first] = [await boxOf(heading(page)), await boxOf(links(page).first())];
        expect(title.bottom).toBeLessThanOrEqual(first.top + SLACK);
        expect(await readabilityProblems(page)).toEqual([]);
    });
});

test.describe('the statement and portrait at set sizes', () => {
    test.skip(({ isMobile }) => isMobile, 'Each test sets its own size. The checks above run on both projects.');

    // The site's own gutter, up to the 90rem the layout stops at.
    for (const [width, height] of [[390, 844], [768, 1024], [1280, 800], [1440, 900]] as const) {
        test(`start on the menu's own left edge at ${width} by ${height}`, async ({ page }) => {
            await page.setViewportSize({ width, height });
            await openAbout(page);
            const edge = await primary(page).evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft));
            const start = await portrait(page).locator(':scope > div').first().evaluate((el) => el.getBoundingClientRect().left);
            expect(Math.abs(start - edge), `the photo at ${start}, the menu at ${edge}`).toBeLessThanOrEqual(SLACK);
        });
    }

    // #12's matrix. At every size the heading starts inside the first viewport, under the portrait.
    for (const [width, height] of [[320, 568], [390, 844], [768, 1024]] as const) {
        test(`stack portrait, statement, then links at ${width} by ${height}`, async ({ page }) => {
            await page.setViewportSize({ width, height });
            await openAbout(page);
            await expectStacked(page);
            await expectNoOverlap(page);
            expect(await readabilityProblems(page)).toEqual([]);
            await expectClearOfPinned(page);
            await expectFrameRatio(page, 'stacked');
            expect((await boxOf(heading(page))).top, "the heading's top is inside the first viewport").toBeLessThan(height);
            const [figure, last] = [await boxOf(portrait(page)), await boxOf(links(page).last())];
            expect(Math.abs(last.right - figure.right), 'the links end where the portrait does').toBeLessThanOrEqual(12);
        });
    }

    // A phone on its side, 640 by 400, which is also 1280 by 800 at 200% zoom, and small windows wider than they are high. Stacked, the photo was a strip that
    // cropped the face at the eyes.
    for (const [width, height] of [[844, 390], [667, 375], [640, 400], [900, 600], [1000, 700], [1000, 800]] as const) {
        test(`sit side by side in a window wider than it is high at ${width} by ${height}, with the photo 4:5`, async ({ page }) => {
            await page.setViewportSize({ width, height });
            await openAbout(page);
            await expectSideBySide(page);
            await expectNoOverlap(page);
            expect(await readabilityProblems(page)).toEqual([]);
            await expectClearOfPinned(page);
            await expectFrameRatio(page, 'side by side');
            expect((await boxOf(heading(page))).top, "the heading's top is inside the first viewport").toBeLessThan(height);
            expect((await boxOf(portrait(page))).bottom, 'the portrait and its name end inside the window').toBeLessThanOrEqual(height);
        });
    }

    test('sit side by side at 1280 by 800, clear of anything pinned, with the heading in the first viewport', async ({ page }) => {
        await openAbout(page);
        await expectSideBySide(page);
        await expectNoOverlap(page);
        expect(await readabilityProblems(page)).toEqual([]);
        await expectClearOfPinned(page);
        await expectFrameRatio(page, 'side by side');
        expect((await boxOf(heading(page))).top, "the heading's top is inside the first viewport").toBeLessThan(800);
    });

    for (const [width, height] of [[1024, 768], [1280, 640], [1366, 768], [1440, 900]] as const) {
        test(`frame the portrait 4:5 beside the statement, whole with its name on the first screen, at ${width} by ${height}`, async ({ page }) => {
            await page.setViewportSize({ width, height });
            await openAbout(page);
            await expectSideBySide(page);
            await expectFrameRatio(page, 'side by side');
            expect((await boxOf(portrait(page))).bottom, 'the portrait and its name end inside the window').toBeLessThanOrEqual(height);
        });
    }

    test('keep the portrait as large on a wider screen as at 1440, larger on a very large one, centred under the nav on a tall one', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await openAbout(page);
        const widthOf = ({ left, right }: Box) => right - left;
        const at1440 = widthOf(await boxOf(portrait(page)));
        for (const [width, height] of [[1920, 1080], [2560, 1440]] as const) {
            await page.setViewportSize({ width, height });
            const frame = await boxOf(portrait(page));
            if (width < 2560) expect(Math.abs(widthOf(frame) - at1440), `the portrait's width at ${width}`).toBeLessThanOrEqual(1);
            else expect(widthOf(frame) / at1440, `the portrait's width at ${width}`).toBeCloseTo(1664 / 1345, 1);
            const nav = await boxOf(primary(page));
            expect(Math.abs(frame.top - nav.bottom - (height - frame.bottom)), `the room above and below it at ${height}`).toBeLessThanOrEqual(2);
        }
    });

    // The desktop project's pixel ratio is 1, so 41vw of 1280 is about 525 px, and the 800 px rung covers it.
    test('ask for the 800 px portrait rung or smaller at 1280 by 800', async ({ page }) => {
        expect(await page.evaluate(() => window.devicePixelRatio)).toBe(1);
        await openAbout(page);
        expect(await portraitRung(page)).toBeLessThanOrEqual(800);
    });

    // The name panel is the photo frame's outer box, in the frame's tone, so
    // nothing moves when the photo is missing or fails mid-load.
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
        test(`keep the photo frame's box, tone, and the statement's place when the photo fails mid-load at ${width} by ${height}`, async ({ page }) => {
            // Light, which has a mat to read the tone of. Dark and Black have none.
            await page.addInitScript(() => localStorage.setItem('theme', 'light'));
            await page.setViewportSize({ width, height });
            // The image request hangs, then fails, after the frame has painted.
            let fail: () => void = () => undefined;
            const failed = new Promise<void>((resolve) => {
                fail = resolve;
            });
            await page.route('**/about/portrait/**', async (route) => {
                await failed;
                await route.fulfill({ status: 500, body: '' });
            });
            // The load event waits for the image, so wait for the document and hydration only.
            await page.goto('/about', { waitUntil: 'domcontentloaded' });
            await waitForHydration(page);
            await expect(portrait(page).locator('img')).toHaveCount(1);
            const loading = { frame: await boxOf(portrait(page)), heading: await boxOf(heading(page)), tone: await frameTone(page) };
            fail();
            await expect(portrait(page).locator('img')).toHaveCount(0);
            const panel = { frame: await boxOf(portrait(page)), heading: await boxOf(heading(page)), tone: await frameTone(page) };

            await page.unrouteAll({ behavior: 'wait' });
            await openAbout(page);
            const image = portrait(page).locator('img');
            await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
            const photo = { frame: await boxOf(portrait(page)), heading: await boxOf(heading(page)), tone: await frameTone(page) };

            for (const [name, state] of [['loading', loading], ['the panel', panel]] as const) {
                for (const edge of ['left', 'top', 'right', 'bottom'] as const) {
                    expect(Math.abs(state.frame[edge] - photo.frame[edge]), `${name}'s ${edge} against the photo's`).toBeLessThanOrEqual(1);
                }
                expect(Math.abs(state.heading.top - photo.heading.top), `the statement's top with ${name}`).toBeLessThanOrEqual(1);
                for (const [index, channel] of state.tone.entries()) expect(Math.abs(channel - photo.tone[index]), `${name}'s frame tone ${state.tone} against ${photo.tone}`).toBeLessThanOrEqual(3);
            }
        });

        test(`set the panel's name one step below the heading, breaking a long name between words, at ${width} by ${height}`, async ({ page }) => {
            await page.setViewportSize({ width, height });
            await page.route('**/about/portrait/**', (route) => route.fulfill({ status: 500, body: '' }));
            await openAbout(page);
            await expect(portrait(page).locator('img')).toHaveCount(0);
            const name = portrait(page).locator('p > span').first();
            await expect(name).toHaveText(profile.name);
            const px = (target: Locator) => target.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
            const [plate, title] = [await px(name), await px(heading(page))];
            expect(plate, 'the name plate sits below the heading').toBeLessThan(title);
            expect(plate).toBeLessThan(width >= 1024 ? 54 : 32);
            // Synthetic: a long two-word name, each word narrower than the panel.
            const broken = await name.evaluate((el) => {
                el.textContent = 'Bartholomew Featherstonehaugh';
                const text = el.firstChild as Text;
                const words: string[] = [];
                for (const match of (text.data.match(/\S+/g) ?? [])) {
                    const start = text.data.indexOf(match);
                    const range = document.createRange();
                    range.setStart(text, start);
                    range.setEnd(text, start + match.length);
                    if (range.getClientRects().length > 1) words.push(match);
                }
                return words;
            });
            expect(broken, 'words broken across lines').toEqual([]);
            expect(await readabilityProblems(page)).toEqual([]);
            const [panel, plateBox] = [await boxOf(portrait(page)), await boxOf(name)];
            expect(plateBox.right, 'the name stays inside the panel').toBeLessThanOrEqual(panel.right + SLACK);
        });
    }

    // With 200% text on a phone the caption band wraps to two lines, and the panel grows with it.
    for (const [width, height] of [[390, 844], [1440, 900]] as const) {
        test(`keep the photo frame's box and the statement's place with 200% text when the photo fails, at ${width} by ${height}`, async ({ page }) => {
            await page.setViewportSize({ width, height });
            const enlarge = () => page.evaluate(() => document.documentElement.style.setProperty('font-size', '200%'));
            await openAbout(page);
            const image = portrait(page).locator('img');
            await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
            await enlarge();
            const photo = { frame: await boxOf(portrait(page)), heading: await boxOf(heading(page)) };

            await page.route('**/about/portrait/**', (route) => route.fulfill({ status: 500, body: '' }));
            await openAbout(page);
            await expect(portrait(page).locator('img')).toHaveCount(0);
            await enlarge();
            const panel = { frame: await boxOf(portrait(page)), heading: await boxOf(heading(page)) };
            for (const edge of ['left', 'top', 'right', 'bottom'] as const) {
                expect(Math.abs(panel.frame[edge] - photo.frame[edge]), `the panel's ${edge} against the photo's`).toBeLessThanOrEqual(1);
            }
            expect(Math.abs(panel.heading.top - photo.heading.top), "the statement's top").toBeLessThanOrEqual(1);
        });
    }

    for (const [width, height] of [[390, 844], [1280, 800]] as const) {
        test(`stay readable with 200% text at ${width} by ${height}`, async ({ page }) => {
            await page.setViewportSize({ width, height });
            await openAbout(page);
            await page.evaluate(() => document.documentElement.style.setProperty('font-size', '200%'));
            expect(await readabilityProblems(page)).toEqual([]);
            await expectNoOverlap(page);
            await expectClearOfPinned(page);
            // The caption grows the frame below the photo instead of covering the face.
            const [photo, band] = [await boxOf(portrait(page).locator('img')), await boxOf(portrait(page).locator('figcaption'))];
            expect(band.top, 'the caption starts at or below the photo').toBeGreaterThanOrEqual(photo.bottom - SLACK);
        });
    }

    for (const [width, height] of [[320, 568], [1280, 800]] as const) {
        test(`hold long copy and a 60-character token without clipping at ${width} by ${height}`, async ({ page }) => {
            await page.setViewportSize({ width, height });
            await openAbout(page);
            // Synthetic copy, swapped into the live page.
            const token = 'ISerialClickerPhotographsTheDistanceBetweenAPlaceAndMemory12';
            expect(token).toHaveLength(60);
            await heading(page).evaluate((el, text) => {
                el.textContent = `${text} ${text} ${text}`;
            }, profile.statementHeading);
            await paragraphs(page).first().evaluate((el, text) => {
                el.textContent = `${text} ${el.textContent} `.repeat(6);
            }, token);
            expect(await readabilityProblems(page)).toEqual([]);
            await expectNoOverlap(page);
        });
    }
});

test.describe('with JavaScript disabled', () => {
    test.use({ javaScriptEnabled: false });

    // The title and description here; the canonical needs SITE_URL, so e2e/shell/metadata.spec.ts checks all three.
    test('About shows its portrait, statement, and links, with its own title and description', async ({ page }) => {
        await page.goto('/about');
        await expect(heading(page)).toHaveText(profile.statementHeading);
        await expect(heading(page)).toBeVisible();
        await expect(paragraphs(page)).toHaveText(profile.statementParagraphs);
        await expect(portrait(page).getByRole('img', { name: STAND_IN_PORTRAIT.alt, exact: true })).toBeVisible();
        await expect(portrait(page).locator('figcaption')).toHaveText(caption);
        await expect(links(page)).toHaveText(ENABLED.map((destination) => `${destination.label} (opens in a new tab)`));
        await expect(page).toHaveTitle('About · Keyur Golani Photography');
        await expect(page.locator('head meta[name="description"]')).toHaveAttribute('content', profile.statementHeading);
        expect(await readabilityProblems(page)).toEqual([]);
    });
});
