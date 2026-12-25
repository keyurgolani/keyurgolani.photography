import type { Page } from '@playwright/test';
import { waitForHydration } from './support/hydration';
import { recordLiveFromLoad } from './support/liveRecord';
import { expectSaid, PAGE_ANNOUNCER, recordPages } from './support/pageAnnouncer';
import { expect, test } from './support/test';
import { HARBOR, href, useViewerCatalog } from './support/viewerCatalog';

// #247 and #246, the Viewer's half: one announcement per move, the Viewer's own. Each move is a client-side navigation,
// which the site's own page announcer leaves to the Viewer (#266), and leaving the Viewer is a page change like any other.
// The Viewer's status is empty again once its message has had time to be heard, so reading on never meets it twice.

test.describe.configure({ mode: 'serial' });

const origin = useViewerCatalog();

const viewer = (page: Page) => page.locator('[data-surface="viewer"]');
const control = (page: Page, name: string) => viewer(page).getByRole('button', { name, exact: true });
const status = (page: Page) => viewer(page).locator('[data-viewer-announcer]');
const header = (page: Page) => viewer(page).locator('header');
const SERIES = 'Fixture harbor';
const moved = (position: number, total: number) => new RegExp(`^Photograph ${position} of ${total}(\\. |$)`);
/** Longer than the hold (LIVE_HOLD_MS in components/liveMessage.ts), with room for a slow run. */
const AFTER_HOLD = 10_000;

test.describe('a move is the Viewer\'s line alone (#247)', () => {
    test('on a directly loaded page, and the series page is said once after Close', async ({ page }) => {
        const heard = await recordLiveFromLoad(page, PAGE_ANNOUNCER);
        await page.goto(`${origin()}${href(HARBOR[0])}`);
        await waitForHydration(page);
        await control(page, 'Next photograph').click();
        await expect(page).toHaveURL(`${origin()}${href(HARBOR[1])}`);
        await expect(header(page)).toContainText('2 / 3');
        await expect(status(page)).toHaveText(moved(2, 3));
        await expectSaid(page, heard, [], 'the move to photograph 2');

        await page.keyboard.press('ArrowRight');
        await expect(page).toHaveURL(`${origin()}${href(HARBOR[2])}`);
        await expect(status(page)).toHaveText(/^Photograph 3 of 3\. Fixture harbor from the pier\. /);
        await expectSaid(page, heard, [], 'the move to photograph 3');

        await viewer(page).getByRole('link', { name: 'Close' }).click();
        await expect(page).toHaveURL(`${origin()}/work/harbor?photo=${HARBOR[2]}`);
        await expect(viewer(page)).toHaveCount(0);
        await expectSaid(page, heard, [SERIES], 'Close');
    });

    test('in the modal opened from the series page, and the series page is said once after Close', async ({ page }) => {
        await page.goto(`${origin()}/work/harbor`);
        await waitForHydration(page);
        const heard = await recordPages(page);
        await page.locator(`[id="photo-${HARBOR[0]}"]`).click();
        const dialog = page.getByRole('dialog', { name: /^Fixture harbor/ });
        await expect(dialog).toBeVisible();
        await expectSaid(page, heard, [], 'the open');

        await dialog.getByRole('button', { name: 'Next photograph', exact: true }).click();
        await expect(page).toHaveURL(`${origin()}${href(HARBOR[1])}`);
        await expect(status(page)).toHaveText(moved(2, 3));
        await expectSaid(page, heard, [], 'the move in the modal');

        await dialog.getByRole('button', { name: 'Close', exact: true }).click();
        await expect(page).toHaveURL(`${origin()}/work/harbor`);
        await expect(page.locator('dialog')).toHaveCount(0);
        await expectSaid(page, heard, [SERIES], 'Close');
    });

    test('a photograph\'s own page come back to by Forward is said once, by its place in the series', async ({ page }) => {
        await page.goto(`${origin()}/work/harbor`);
        await waitForHydration(page);
        await page.locator(`[id="photo-${HARBOR[0]}"]`).click();
        await expect(page.getByRole('dialog', { name: /^Fixture harbor/ })).toBeVisible();
        await page.reload();
        await waitForHydration(page);
        await expect(viewer(page)).toHaveAttribute('data-viewer-mode', 'page');
        const heard = await recordPages(page);
        await page.goBack();
        await expect(viewer(page)).toHaveCount(0);
        await expectSaid(page, heard, [SERIES], 'Back');
        await page.goForward();
        await expect(viewer(page)).toHaveCount(1);
        if ((await viewer(page).getAttribute('data-viewer-mode')) === 'page') await expectSaid(page, heard, [SERIES, await viewer(page).getByRole('heading', { level: 1 }).getAttribute('aria-label') ?? ''], 'Forward');
        else await expectSaid(page, heard, [SERIES], 'Forward, to the dialog');
    });
});

test.describe('the Viewer\'s status is empty once its message has been heard (#246)', () => {
    test('a move\'s line, then an end\'s, each leaves the status empty after the hold', async ({ page }) => {
        await page.goto(`${origin()}${href(HARBOR[1])}`);
        await waitForHydration(page);
        await control(page, 'Next photograph').click();
        await expect(page).toHaveURL(`${origin()}${href(HARBOR[2])}`);
        await expect(status(page)).toHaveText(/^Photograph 3 of 3\. Fixture harbor from the pier\. /);
        await expect(status(page)).toHaveText('', { timeout: AFTER_HOLD });
        // Reading on through the Viewer meets no status text: the photograph's title is said once, by the page.
        expect(await viewer(page).ariaSnapshot()).not.toContain('Photograph 3 of 3');

        // The end message, pressed twice, is heard both times, and then goes too. Next is aria-disabled at the end, so
        // the key presses it, as a click can't.
        await page.keyboard.press('ArrowRight');
        await expect(status(page)).toHaveText('Last photograph in Fixture harbor.');
        await page.keyboard.press('ArrowRight');
        await expect(status(page)).toHaveText('Last photograph in Fixture harbor.');
        await expect(status(page)).toHaveText('', { timeout: AFTER_HOLD });
        expect(await viewer(page).ariaSnapshot()).not.toContain('Last photograph');
    });
});

test.describe('an open that waits for the shell\'s chunk (#247)', () => {
    test('is never said by anything but the Viewer: the series page stays until the shell is in', async ({ page }) => {
        const heard = await recordLiveFromLoad(page, PAGE_ANNOUNCER);
        // The shell's chunk (data-viewer-announcer is ViewerShell's alone) is held until the test lets it go, so the
        // open, and any load ahead of it on the link's intent or the idle time, waits on it.
        let release = () => {};
        const held = new Promise<void>((resolve) => (release = resolve));
        const delayed: string[] = [];
        await page.route('**/_next/static/**/*.js*', async (route) => {
            try {
                const response = await route.fetch();
                const body = await response.text();
                if (body.includes('data-viewer-announcer')) {
                    delayed.push(route.request().url());
                    await held;
                }
                await route.fulfill({ response, body });
            } catch (error) {
                if (!/disposed|has been closed|Test ended/.test(String(error))) throw error;
            }
        });
        await page.goto(`${origin()}/work/harbor`);
        await waitForHydration(page);
        await page.locator(`[id="photo-${HARBOR[0]}"]`).click();
        await expect.poll(() => delayed.length, "the shell's chunk was asked for and held").toBeGreaterThan(0);
        // While it waits, the series page is the page: no dialog, and nothing said.
        await page.waitForTimeout(1000);
        await expect(page.locator('dialog')).toHaveCount(0);
        await expectSaid(page, heard, [], 'while the open waits');
        release();
        await expect(page.getByRole('dialog', { name: /^Fixture harbor/ })).toBeVisible();
        await expectSaid(page, heard, [], 'the open');
    });
});
