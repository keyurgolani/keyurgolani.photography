import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { ERROR_HEADING, ERROR_TITLE } from '../components/site/errorWords';
import { READY_TIMEOUT, startCatalogServer, type CatalogServer } from './support/catalogServer';
import { waitForHydration } from './support/hydration';
import { expect, test } from './support/test';

// The 404 and the error page in every theme (spec §5): the ground, ink and actions follow the theme, and each pair
// reads, every action's edge included. Dark's are dark-parity's to pin against v1.2.0; they're read here too.
// The error page comes from a server whose catalog pointer is damaged, so a page throws into app/error.tsx.

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Each test sets the 1440, 1024 and 390 viewports itself, on the desktop project.');

const THEMES = {
    dark: { paints: 'dark', ground: 'rgb(8, 10, 9)' },
    // Black's action is drawn: its fill is the ground, its label and line white.
    black: { paints: 'black', ground: 'rgb(0, 0, 0)' },
    light: { paints: 'light', ground: 'rgb(235, 229, 217)' },
    bright: { paints: 'bright', ground: 'rgb(255, 255, 255)' },
} as const;
const VIEWPORTS = [
    { width: 1440, height: 900 },
    { width: 1024, height: 768 },
    { width: 390, height: 844 },
] as const;

/** The status page's paint, each colour as the browser computes it, and the WCAG contrast of each pair it shows. */
function paint(page: Page) {
    return page.getByRole('main').evaluate((main) => {
        const rgb = (color: string) => color.match(/[\d.]+/g)!.slice(0, 4).map(Number);
        // Some inks are translucent (Dark's ink soft), so each colour is flattened onto what it sits on.
        const flat = (color: string, under: number[]) => {
            const [r, g, b, a = 1] = rgb(color);
            return [r, g, b].map((channel, i) => channel * a + under[i] * (1 - a));
        };
        const luminance = (c: number[]) =>
            c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
        const ratio = (a: number[], b: number[]) => {
            const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
            return +((x + 0.05) / (y + 0.05)).toFixed(2);
        };
        const ground = rgb(getComputedStyle(main).backgroundColor).slice(0, 3);
        const heading = main.querySelector('h1')!;
        const text = main.querySelector('p')!;
        const actions = ([...main.querySelectorAll('a, button')] as HTMLElement[]).map((action) => {
            const style = getComputedStyle(action);
            const fill = flat(style.backgroundColor, ground);
            return { name: action.textContent?.trim() ?? '', label: ratio(flat(style.color, fill), fill), edge: ratio(flat(style.borderTopColor, ground), ground) };
        });
        return {
            ground: getComputedStyle(main).backgroundColor,
            body: getComputedStyle(document.body).backgroundColor,
            heading: { text: heading.textContent?.trim() ?? '', ratio: ratio(flat(getComputedStyle(heading).color, ground), ground) },
            text: ratio(flat(getComputedStyle(text).color, ground), ground),
            actions,
        };
    });
}

/** The checks both pages share: the theme's ground under the page and the body, and every pair at its minimum. */
function expectReads(seen: Awaited<ReturnType<typeof paint>>, ground: string, actions: number) {
    expect(seen.ground, "the page's ground").toBe(ground);
    expect(seen.body, "the body's ground under it").toBe(ground);
    expect(seen.heading.ratio, 'the heading on the ground').toBeGreaterThanOrEqual(4.5);
    expect(seen.text, 'the text on the ground').toBeGreaterThanOrEqual(4.5);
    expect(seen.actions, 'every action').toHaveLength(actions);
    for (const action of seen.actions) {
        expect(action.label, `${action.name}: its label on its fill`).toBeGreaterThanOrEqual(4.5);
        expect(action.edge, `${action.name}: its edge on the ground`).toBeGreaterThanOrEqual(3);
    }
}

/** Opens the page with `choice` stored, or with nothing stored when it's undefined (System). */
async function openIn(page: Page, url: string, choice: string | undefined, viewport: { width: number; height: number }) {
    await page.setViewportSize(viewport);
    if (choice !== undefined) await page.addInitScript((value) => localStorage.setItem('theme', value), choice);
    const response = await page.goto(url);
    await waitForHydration(page);
    return response?.status();
}

for (const [choice, want] of Object.entries(THEMES)) {
    for (const viewport of VIEWPORTS) {
        test(`the 404 in ${choice} at ${viewport.width}: the theme's ground, and its heading, text and action read`, async ({ page }) => {
            expect(await openIn(page, '/does-not-exist', choice, viewport)).toBe(404);
            await expect(page.locator('html')).toHaveAttribute('data-theme', want.paints);
            await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
            expectReads(await paint(page), want.ground, 1);
        });
    }
}

const SCHEMES = ['light', 'dark'] as const;

/**
 * System, with nothing stored: the page paints Light on a light device and Dark on a dark one, then follows the device
 * when it switches with the page open. The 404 gets there through the layout's inline script; the error page, which
 * React renders on the client from the start, through useStoredChoice (#126's review, L1″).
 */
async function expectSystemFollows(page: Page, scheme: (typeof SCHEMES)[number]) {
    const html = page.locator('html');
    for (const now of [scheme, scheme === 'light' ? 'dark' : 'light'] as const) {
        if (now !== scheme) await page.emulateMedia({ colorScheme: now });
        await expect(html).toHaveAttribute('data-theme-choice', 'system');
        await expect(html, `System on a ${now} device`).toHaveAttribute('data-theme', now);
        // After a live switch the ground snaps, but the action's fill and label fade over --motion-fast (160 ms), and
        // mid-fade they nearly meet (CI on #130: 1.42). So the whole read is retried until it passes, at full bounds.
        await expect(async () => expectReads(await paint(page), THEMES[now].ground, 1), `every pair reads in ${now}`).toPass({ timeout: 5_000 });
    }
}

for (const scheme of SCHEMES) {
    test(`the 404 in System on a ${scheme} device, with nothing stored, is ${scheme === 'light' ? 'Light' : 'Dark'} and follows the device`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        expect(await openIn(page, '/does-not-exist', undefined, VIEWPORTS[0])).toBe(404);
        await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
        await expectSystemFollows(page, scheme);
    });
}

test.describe('the error page', () => {
    let server: CatalogServer | undefined;
    let root = '';

    test.beforeAll(async () => {
        test.setTimeout(READY_TIMEOUT + 60_000);
        // A catalog whose active pointer is damaged: the site has cut over and can't read it.
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'status-themes-'));
        fs.mkdirSync(path.join(root, 'catalog', 'active'), { recursive: true });
        fs.writeFileSync(path.join(root, 'catalog', 'active', 'v1.json'), 'not a pointer');
        const base = Number(process.env.E2E_CATALOG_PORT);
        server = await startCatalogServer(root, Number.isInteger(base) && base > 0 ? base + 1 + test.info().parallelIndex : undefined, { unavailable: true });
    });

    test.afterAll(async () => {
        test.setTimeout(READY_TIMEOUT + 60_000);
        await server?.stop();
        // Nothing is deleted on a machine with a Trash: the folder goes there. CI's runner is thrown away whole.
        const trash = path.join(os.homedir(), '.Trash');
        try {
            if (root && fs.existsSync(trash)) fs.renameSync(root, path.join(trash, `${path.basename(root)}-${Date.now()}`));
            else if (root && process.env.CI) fs.rmSync(root, { recursive: true, force: true });
        } catch {
            // On another volume than the Trash (EXDEV): it stays where it is.
        }
    });

    for (const [choice, want] of Object.entries(THEMES)) {
        for (const viewport of VIEWPORTS) {
            test(`in ${choice} at ${viewport.width}: the theme's ground, and its heading, text and Try again read`, async ({ page }) => {
                if (!server) throw new Error('The failing server did not start');
                expect(await openIn(page, `${server.origin}/work`, choice, viewport)).toBe(500);
                await expect(page.locator('html')).toHaveAttribute('data-theme', want.paints);
                const seen = await paint(page);
                expect(seen.heading.text).toBe(ERROR_HEADING);
                await expect(page).toHaveTitle(ERROR_TITLE);
                // Try again, in the action's fill. (The root layout's own error page, global-error.tsx, adds a way home
                // edged in the strong rule. A browser test can't reach it.)
                expectReads(seen, want.ground, 1);
            });
        }
    }

    // The walkthrough on 10364b64 read React's #441 here as a defect. It's Next's own report of the error the page threw:
    // in production its onCaughtError logs every error an explicit error boundary catches, and a Server Components
    // error reaches the client as #441, its message held back (in dev, `CatalogUnavailableError: The catalog is
    // unavailable`). v1.2.0 logs the same pair. So the page's own 500 and at most one such report are allowed, and
    // anything else fails: a nav chunk QuietBoundary catches, a hydration error, a pageerror.
    for (const choice of Object.keys(THEMES)) {
        test(`in ${choice}, the console shows only the page's own 500 and Next's one report of the error it caught`, async ({ page }) => {
            if (!server) throw new Error('The failing server did not start');
            const errors: string[] = [];
            page.on('console', (message) => {
                if (message.type() === 'error') errors.push(message.text());
            });
            page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
            expect(await openIn(page, `${server.origin}/work`, choice, VIEWPORTS[0])).toBe(500);
            await expect(page.getByRole('heading', { level: 1, name: ERROR_HEADING })).toBeVisible();
            // The full nav, which loads when the page shows, is in: its theme menu is the one thing the static nav lacks.
            await expect(page.getByRole('button', { name: /^Theme:/ })).toBeVisible();
            const status = errors.filter((text) => /status of 500\b/.test(text));
            const caught = errors.filter((text) => /Minified React error #441\b/.test(text));
            expect(status, "the document's own 500").toHaveLength(1);
            expect(caught.length, "Next's report of the Server Components error app/error.tsx caught, at most once").toBeLessThanOrEqual(1);
            expect(errors.filter((text) => !status.includes(text) && !caught.includes(text)), 'any other console error').toEqual([]);
        });
    }

    for (const [choice, want] of Object.entries(THEMES)) {
        test(`in ${choice}, it shows before any script is in, on the theme's ground, and Try again loads the page again`, async ({ page }) => {
            if (!server) throw new Error('The failing server did not start');
            await page.addInitScript((value) => localStorage.setItem('theme', value), choice);
            await page.route('**/_next/static/**/*.js', (route) => route.abort());
            for (const path of ['/', '/work', '/work/any', '/work/any/photo/ph_00000000-0000-4000-8000-000000000001']) {
                const url = `${server.origin}${path}`;
                expect((await page.goto(url))?.status(), path).toBe(500);
                await expect(page.getByRole('heading', { level: 1, name: ERROR_HEADING }), path).toBeVisible();
                await expect(page.locator('body'), path).toHaveCSS('background-color', want.ground);
                const again = page.waitForResponse(url);
                await page.getByRole('link', { name: 'Try again' }).click();
                expect((await again).status(), path).toBe(500);
            }
        });
    }

    for (const scheme of SCHEMES) {
        test(`in System on a ${scheme} device, with nothing stored: ${scheme === 'light' ? 'Light' : 'Dark'}, following the device`, async ({ page }) => {
            if (!server) throw new Error('The failing server did not start');
            await page.emulateMedia({ colorScheme: scheme });
            expect(await openIn(page, `${server.origin}/work`, undefined, VIEWPORTS[0])).toBe(500);
            expect((await paint(page)).heading.text).toBe(ERROR_HEADING);
            await expectSystemFollows(page, scheme);
        });
    }

    // #126's review, L3″: with site data blocked, the menu's choice lives only on <html>, so a device switch must keep
    // it rather than read a storage that says System. The hook before this fix painted Dark here.
    test('with storage blocked, a choice from the menu survives a device switch', async ({ page }) => {
        if (!server) throw new Error('The failing server did not start');
        await page.addInitScript(() => {
            const { getItem, setItem } = Storage.prototype;
            const blocked = () => {
                throw new DOMException('The operation is insecure.', 'SecurityError');
            };
            // localStorage only: sessionStorage stays Next's.
            Storage.prototype.getItem = function (this: Storage, key: string) {
                return this === window.localStorage ? blocked() : getItem.call(this, key);
            };
            Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
                return this === window.localStorage ? blocked() : setItem.call(this, key, value);
            };
        });
        await page.emulateMedia({ colorScheme: 'light' });
        expect(await openIn(page, `${server.origin}/work`, undefined, VIEWPORTS[0])).toBe(500);
        const html = page.locator('html');
        await expect(html).toHaveAttribute('data-theme-choice', 'system');
        await expect(html).toHaveAttribute('data-theme', 'light');

        await page.getByRole('button', { name: /^Theme:/ }).click();
        // A pointer's choice applies in the view transition's callback, a frame later.
        await page.getByRole('radio', { name: /^Light/ }).click();
        await expect(html).toHaveAttribute('data-theme-choice', 'light');
        await page.keyboard.press('Escape');

        await page.emulateMedia({ colorScheme: 'dark' });
        // The query's change event goes out in a rendering update, so wait for the device to read dark and for two
        // frames after, before checking that nothing put Dark back.
        await page.waitForFunction(() => matchMedia('(prefers-color-scheme: dark)').matches);
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        const now = await html.evaluate((root) => [root.getAttribute('data-theme-choice'), root.getAttribute('data-theme')]);
        expect(now, 'Light, on a dark device').toEqual(['light', 'light']);
        expectReads(await paint(page), THEMES.light.ground, 1);
    });
});
