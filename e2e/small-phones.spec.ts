import { CATALOG_ORIGIN, HOME_OPENING, HOME_SERIES } from './support/catalog-home';
import { waitForHydration } from './support/hydration';
import { expect, test } from './support/test';

// Safari sets the letters a little wider than Chromium, so a row that just fits here breaks there. Every page, at the
// widths of small phones, in Safari's engine: nothing runs off the side, the menu and Home's controls keep to a row
// each, and no word of a title, a link or a button is cut in two.

test.skip(({ browserName }) => browserName !== 'webkit', "Safari's engine alone: the other projects cover Chromium.");
test.use({ baseURL: CATALOG_ORIGIN });

const SERIES = `/work/${HOME_SERIES.slug}`;
const PAGES = ['/', '/work', SERIES, `${SERIES}/photo/${HOME_OPENING}`, '/about', '/does-not-exist'];

for (const width of [320, 360, 390]) {
    test(`at ${width} px every page fits`, async ({ page }) => {
        await page.setViewportSize({ width, height: 640 });
        for (const path of PAGES) {
            await page.goto(path);
            await waitForHydration(page);
            await page.evaluate(() => document.fonts.ready.then(() => undefined));
            if (path === '/') {
                // Focus in the controls shows them and holds them.
                const link = page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Work', exact: true });
                await link.focus();
                await expect.poll(() => link.evaluate((el) => getComputedStyle(el.closest('[data-home-chrome]')!).opacity)).toBe('1');
            }
            const found = await page.evaluate(() => {
                const shown = (el: Element) => el.checkVisibility() && el.getBoundingClientRect().width > 1;
                const seen = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter(shown);
                const name = (el: Element) => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40);
                const rows = (els: Element[]) => new Set(els.map((el) => el.getBoundingClientRect()).map(({ top, bottom }) => Math.round((top + bottom) / 8))).size;
                const cut: string[] = [];
                for (const el of seen('h1, h2, h3, a, button')) {
                    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
                    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                        if (!shown(node.parentElement!)) continue;
                        for (const word of node.nodeValue!.matchAll(/[\p{L}\p{N}]+/gu)) {
                            const range = document.createRange();
                            range.setStart(node, word.index);
                            range.setEnd(node, word.index + word[0].length);
                            if (new Set([...range.getClientRects()].map(({ top }) => Math.round(top))).size > 1) cut.push(word[0]);
                        }
                    }
                }
                return {
                    sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
                    off: seen('a, button, h1, h2, p').filter((el) => { const { left, right } = el.getBoundingClientRect(); return left < -0.5 || right > innerWidth + 0.5; }).map(name),
                    menuRows: rows(seen('nav[aria-label="Primary"] :is(a, button)')),
                    controlRows: rows(seen('[role="group"][aria-label="Slideshow"] button')),
                    cut,
                };
            });
            expect(found, path).toEqual({ sideways: 0, off: [], menuRows: path.includes('/photo/') ? 0 : 1, controlRows: path === '/' ? 1 : 0, cut: [] });
        }
    });
}
