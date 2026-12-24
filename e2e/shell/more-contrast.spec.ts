import { CATALOG_ORIGIN, HOME_OPENING, HOME_SERIES } from '../support/catalog-home';
import { waitForHydration } from '../support/hydration';
import { expect, test } from '../support/test';

// A visitor who asks for more contrast gets it in every theme: solid bars, the softer inks at full strength, and the
// hairlines in the strong rule, on every kind of page.

test.skip(({ isMobile }) => isMobile, 'The setting is the same at every size, so the desktop project alone.');
test.use({ baseURL: CATALOG_ORIGIN });

const PAGES = {
    Home: { path: '/', words: 'main [class*="statement"]' },
    Work: { path: '/work', words: 'main li p' },
    'a series': { path: `/work/${HOME_SERIES.slug}`, words: 'main dt' },
    'a photograph': { path: `/work/${HOME_SERIES.slug}/photo/${HOME_OPENING}`, words: '[data-surface="viewer"] dt, [data-surface="viewer"] h1 > span + span' },
    About: { path: '/about', words: 'main article p' },
} as const;

for (const theme of ['dark', 'light', 'bright', 'black'] as const) {
    test(`with more contrast in ${theme}, every page's quiet words and lines are at full strength`, async ({ page }) => {
        await page.emulateMedia({ contrast: 'more' });
        await page.addInitScript((value) => localStorage.setItem('theme', value), theme);
        for (const [name, { path, words }] of Object.entries(PAGES)) {
            await page.goto(path);
            await waitForHydration(page);
            const seen = await page.evaluate((selector) => {
                const root = getComputedStyle(document.documentElement);
                const probe = document.documentElement.appendChild(document.createElement('i'));
                const paint = (value: string) => {
                    probe.style.color = value;
                    return getComputedStyle(probe).color;
                };
                const quiet = [...document.querySelectorAll(selector)].map((el) => {
                    // Home's words over a photograph take their title's ink, whichever that is.
                    const title = el.closest('main')?.querySelector('h1');
                    return { color: getComputedStyle(el).color, title: title ? getComputedStyle(title).color : null };
                });
                const nav = document.querySelector('nav[aria-label="Primary"]');
                const read = { ink: paint('var(--gah-ink)'), rule: paint('var(--gah-rule)'), strong: paint('var(--gah-rule-strong)'), ground: paint('var(--gah-ground)'), glass: root.getPropertyValue('--gah-glass'), quiet, bar: nav ? getComputedStyle(nav).backgroundColor : null };
                probe.remove();
                return read;
            }, words);
            expect(seen.quiet.length, `${name} has quiet words`).toBeGreaterThan(0);
            for (const { color, title } of seen.quiet) expect(color, `${name}'s quiet words`).toBe(name === 'Home' ? title : seen.ink);
            expect(seen.rule, `${name}'s hairlines`).toBe(seen.strong);
            // Home's bar is glass over the photograph, with its own solid ground (styles/glass.css).
            if (seen.bar !== null && name !== 'Home') expect(seen.bar, `${name}'s menu bar is solid`).toBe(seen.ground);
        }
    });
}
