import type { Page } from '@playwright/test';
import { deferEvent } from '../lib/curation/actions';
import { eventIdOf, eventKey } from '../lib/curation/events';
import { LIBRARY_EVENT_ID, recordLibraryState } from '../lib/curation/library';
import { listEvents, readEvent } from '../lib/curation/repository';
import { createCurationSink } from '../lib/curation/sink';
import { READY_TIMEOUT } from './support/catalogServer';
import { signIn, startCuratorServer, type CuratorServer } from './support/curatorServer';
import { createInboxFixture, fact, FAILED_SOURCE, FRESH, INBOX_SERIES, openInboxItems, type InboxFixture } from './support/curation-inbox';
import { waitForHydration } from './support/hydration';
import { expectReflow } from './support/reflow';
import { checkSurface } from './support/surface';
import { expect, test } from './support/test';

// #14's A8 on both #1 projects: the Inbox's Status and Type filters, 50 items a page, age labels, bulk Decide later
// and Leave unassigned with one version per item, the 60 s summary poll, the offline state, the error summary, the
// stale alert that keeps unsaved edits, and checkSurface() at both widths, in Light and Dark. Its own fixture and
// curator server, so the 14-3 spec's counts stay its own.

test.describe.configure({ mode: 'serial' });

const HOOK_TIMEOUT = READY_TIMEOUT + 60_000;
const quiet = { log: () => undefined, warn: () => undefined, error: () => undefined };

let fixture: InboxFixture | undefined;
let curator: CuratorServer | undefined;

const data = () => {
    if (!fixture) throw new Error('The inbox fixture was not made');
    return fixture;
};
const origin = () => {
    if (!curator) throw new Error('The curator server did not start');
    return curator.origin;
};

/** 55 more files the watcher couldn't read, so the list runs to two pages. */
const EXTRA_FAILURES = 55;

test.beforeAll(async () => {
    test.setTimeout(HOOK_TIMEOUT);
    fixture = await createInboxFixture();
    await openInboxItems(fixture);
    await createCurationSink({ root: fixture.root, logger: quiet })(
        Array.from({ length: EXTRA_FAILURES }, (_, index) =>
            fact(fixture as InboxFixture, 'processing-failed', null, {
                reason: 'unsupported-format',
                path: `inbox/raw-${String(index).padStart(2, '0')}.heic`,
                assetRevision: `sha256-${index.toString(16).padStart(64, 'd')}`,
                observedAt: `2026-01-${String((index % 27) + 1).padStart(2, '0')}T00:00:00.000Z`,
            }),
        ),
    );
    expect(await recordLibraryState({ available: false, cause: 'missing' }, { root: fixture.root, logger: quiet })).toBe('opened');
    const base = Number(process.env.E2E_CURATION_PORT);
    const pinned = Number.isInteger(base) && base > 0 ? base + 2 * test.info().parallelIndex + 40 : undefined;
    curator = await startCuratorServer(fixture.root, pinned, { library: fixture.library });
});

test.afterAll(async () => {
    test.setTimeout(HOOK_TIMEOUT);
    await curator?.stop();
    await fixture?.cleanup();
});

test.beforeEach(async ({ page }) => {
    if (!curator) throw new Error('The curator server did not start');
    await signIn(page, curator.origin, curator.passphrase);
});

const newItem = (photoId: string) => eventIdOf(eventKey('new', fact(data(), 'new', photoId)));

async function openInbox(page: Page, query = '') {
    await page.goto(`${origin()}/curation/inbox${query}`);
    await waitForHydration(page);
}

/**
 * The Inbox updates region, which says data-watch="armed" once the poll has scheduled its first check. The inbox
 * streams in behind loading.tsx, so it can hydrate after html[data-hydrated]: a clock run before then fires no check.
 */
const updatesRegion = (page: Page) => page.getByRole('status', { name: 'Inbox updates' });

/** The filters, which a phone keeps behind the Filter button until one is on. */
async function openFilters(page: Page) {
    const filters = page.getByRole('search', { name: 'Filter the inbox', includeHidden: true });
    if (!(await filters.isVisible())) await page.getByRole('button', { name: 'Filter', exact: true }).click();
    await expect(filters).toBeVisible();
    return filters;
}

test("at 320 px with 200% text, the header's and an item's controls stay inside the screen, clear of each other", async ({ page }) => {
    await openInbox(page);
    await expectReflow(page.locator('header').first().locator('a:visible, button:visible'));
    await openInbox(page, `?item=${newItem(FRESH.approve)}#item`);
    await expectReflow(page.locator('#item').getByRole('form', { name: 'Review' }).getByRole('button'));
});

for (const width of [320, 1280]) {
    test(`at ${width} px with 200% text, an item's type and the enlarge sign on its photograph stay clear of each other`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await openInbox(page, `?item=${newItem(FRESH.approve)}#item`);
        await page.evaluate(() => document.documentElement.style.setProperty('font-size', '200%'));
        const sign = page.locator('#item').getByRole('link', { name: /Open larger/ });
        const type = await sign.locator('xpath=preceding-sibling::span').first().boundingBox();
        const icon = await sign.locator('svg').boundingBox();
        expect(type!.x + type!.width).toBeLessThanOrEqual(icon!.x);
    });
}

const list = (page: Page) => page.locator('#inbox-list');
const rows = (page: Page) => list(page).locator('a[data-row]');

for (const theme of ['light', 'dark'] as const) {
    // A phone shows one side at a time, so the list is checked in list view (no item in the URL), at both widths,
    // and the item view on its own (A8 review B2).
    test(`passes checkSurface() on the list, its filters, bulk actions and pager, in ${theme}`, async ({ page }) => {
        // A full page is 50 rows and their 50 checkboxes, and checkSurface() focuses and measures each one three times,
        // after axe and the Tab order over every row: about a minute on CI, past the default 30 s (A8's CI, which
        // timed out on the 10th to the 29th checkbox, every locator resolved). As the other curator specs' long tests.
        test.setTimeout(120_000);
        await page.evaluate((stored) => localStorage.setItem('theme', stored), theme);
        await openInbox(page);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        const filters = await openFilters(page);
        // The bulk bar shows once a row is ticked. This page holds no new photograph, so its series is checked on its own below.
        await list(page).getByRole('checkbox').first().check();
        await checkSurface(page, {
            entries: rows(page),
            controls: [
                filters.getByRole('combobox'),
                filters.getByRole('button', { name: 'Apply filters' }),
                list(page).getByRole('button', { name: 'Refresh inbox' }),
                list(page).getByRole('checkbox'),
                list(page).getByRole('form', { name: 'Bulk actions' }).getByRole('button'),
                page.getByRole('navigation', { name: 'Inbox pages' }).getByRole('link'),
            ],
        });
    });

    test(`passes checkSurface() on one item's view, in ${theme}`, async ({ page, isMobile }) => {
        await page.evaluate((stored) => localStorage.setItem('theme', stored), theme);
        await openInbox(page, `?item=${newItem(FRESH.approve)}#item`);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        const item = page.locator('#item');
        // The fixture has no curation/rules.json, so the suggestion is to leave this item unassigned and the form starts
        // on "Leave unassigned". With no series there's nothing to place it in: the position select is disabled, by
        // design, saying "No position: left unassigned", and a disabled control takes no focus. It's held disabled here,
        // and checkSurface() gets every enabled select, so any other one, or this one once it's enabled, is still checked.
        await expect(item.getByRole('combobox', { name: 'Series', exact: true })).toHaveValue('unassigned');
        await expect(item.getByRole('combobox', { name: 'Position in the series' })).toBeDisabled();
        await expect(item.getByRole('combobox', { name: 'Position in the series' })).toContainText('No position: left unassigned');
        await checkSurface(page, {
            controls: [
                item.getByRole('form', { name: 'Review' }).getByRole('button'),
                item.getByRole('combobox', { disabled: false }),
                item.getByRole('textbox', { name: 'Draft description' }),
                ...(isMobile ? [item.getByRole('link', { name: 'Back to inbox' })] : []),
            ],
        });
    });
}

test('pages 50 items at a time, each with its age, and the filters keep to their own page', async ({ page }) => {
    await openInbox(page);
    await expect(rows(page)).toHaveCount(50);
    await expect(list(page).getByText(/^Showing 1 to 50 of \d+ items$/)).toBeVisible();
    await expect(rows(page).first().locator('time')).toHaveText(/ago$/);
    await page.getByRole('navigation', { name: 'Inbox pages' }).getByRole('link', { name: 'Next page' }).click();
    await waitForHydration(page);
    await expect(page).toHaveURL(/[?&]page=2/);
    await expect(rows(page).first()).toBeVisible();
    // Type: Processing failure, by keyboard, through the plain GET form.
    const filters = await openFilters(page);
    await filters.getByRole('combobox', { name: 'Type' }).selectOption({ label: 'Processing failure' });
    await filters.getByRole('button', { name: 'Apply filters' }).press('Enter');
    await waitForHydration(page);
    await expect(page).toHaveURL(/type=processing-failure/);
    await expect(page).not.toHaveURL(/page=2/);
    await expect(rows(page)).toHaveCount(50);
    await expect(list(page).getByText(`Showing 1 to 50 of ${EXTRA_FAILURES + 1} items`)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Clear filters' })).toHaveAttribute('href', '/curation/inbox');
});

test('lists the library-unavailable item under its Type filter, and opens it', async ({ page }) => {
    await openInbox(page, '?type=library-unavailable');
    await expect(rows(page)).toHaveCount(1);
    await rows(page).first().click();
    await waitForHydration(page);
    await expect(page).toHaveURL(new RegExp(`type=library-unavailable&item=${LIBRARY_EVENT_ID}#item$`));
    await expect(page.getByRole('heading', { level: 2, name: 'The photo library' })).toBeVisible();
    // The item's own Cause fact. The banner above both sides says the cause too, inside its sentence, and with nothing
    // held its first sentence alone (#17), so each is read in its own place.
    await expect(page.locator('#item').getByText('The library root is missing')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Library', exact: true })).toHaveText("The library can't be reached (the library root is missing), so nothing changes until it's back.");
});

/** Opens a row's item from the list `query` shows, then presses Back to inbox. The row's event ID. */
async function openAndGoBack(page: Page, query: string): Promise<string> {
    await openInbox(page, `?${query}`);
    const row = rows(page).nth(2);
    const rowId = (await row.getAttribute('data-row')) ?? '';
    await row.click();
    await expect(page).toHaveURL(`${origin()}/curation/inbox?${query}&item=${rowId}#item`);
    await waitForHydration(page);
    await expect(list(page)).toBeHidden();
    await page.getByRole('link', { name: 'Back to inbox' }).click();
    await waitForHydration(page);
    return rowId;
}

// #248: a phone's Back to inbox returns to the list the item was opened from, its page and filters kept, with the row it
// came from focused. A wide screen shows the list beside the item, with no Back to inbox.
test('returns a phone from an item opened on list page 2 to page 2, with its row focused', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'a wide screen shows the list beside the item');
    const rowId = await openAndGoBack(page, 'page=2');
    await expect(page).toHaveURL(`${origin()}/curation/inbox?page=2#row-${rowId}`);
    await expect(page.getByRole('navigation', { name: 'Inbox pages' }).getByText(/^Page 2 of \d+$/)).toBeVisible();
    await expect(page.locator(`#row-${rowId}`)).toBeFocused();
    await expect(page.locator(`#row-${rowId}`)).toBeInViewport();
});

test('returns a phone from an item opened on a filtered list to that list, with its row focused', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'a wide screen shows the list beside the item');
    const rowId = await openAndGoBack(page, 'type=processing-failure');
    await expect(page).toHaveURL(`${origin()}/curation/inbox?type=processing-failure#row-${rowId}`);
    await expect(page.getByRole('search', { name: 'Filter the inbox' }).getByRole('combobox', { name: 'Type' })).toHaveValue('processing-failure');
    await expect(page.locator(`#row-${rowId}`)).toBeFocused();
    await expect(page.locator(`#row-${rowId}`)).toBeInViewport();
});

test("lands a phone on the list's heading when the row Back to inbox names isn't on that page", async ({ page, isMobile }) => {
    test.skip(!isMobile, 'a wide screen shows the list beside the item');
    await openInbox(page, '?page=2');
    const rowId = (await rows(page).first().getAttribute('data-row')) ?? '';
    // As when the row moved to another page while its item was open: page 1 doesn't hold this page-2 row.
    await openInbox(page, `#row-${rowId}`);
    await expect(page.locator(`#row-${rowId}`)).toHaveCount(0);
    const heading = list(page).getByRole('heading', { level: 1, name: 'Curation inbox' });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    // It isn't a control, so, as the item's heading, it shows no ring.
    expect(await heading.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe('none');
});

test('Decide later on two selected items sends one version each, and lists the one that moved in an error summary that has focus', async ({ page }) => {
    const moved = newItem(FRESH.stale);
    const kept = newItem(FRESH.decorative);
    await openInbox(page, '?type=new');
    // Another tab acts on one of them first.
    const shown = (await readEvent(data().root, moved))!;
    expect(await deferEvent({ root: data().root, eventId: moved, expectedVersion: shown.version, actor: 'curator:cli' })).toMatchObject({ ok: true });
    const before = (await readEvent(data().root, moved))!;
    for (const id of [moved, kept]) await list(page).locator(`input[type="checkbox"][value^="${id}:"]`).check();
    await list(page).getByRole('button', { name: 'Decide later on selected' }).click();
    const summary = page.getByRole('region', { name: '1 item was left as it is' });
    await expect(summary).toBeFocused();
    await expect(summary.getByRole('link')).toHaveAttribute('href', new RegExp(`item=${moved}#item$`));
    await expect(page.getByRole('status', { name: 'Bulk answer' })).toHaveText('Left 1 of 2 items for later.');
    expect(await readEvent(data().root, moved)).toEqual(before);
    expect((await readEvent(data().root, kept))?.status).toBe('deferred');
});

test('ticking rows brings their actions to the bottom edge, and Put in series approves them into one series (m-247, m-250)', async ({ page }) => {
    const picked = [newItem(FRESH.approve), newItem(FRESH.reopen)];
    await openInbox(page, '?type=new');
    const bulk = list(page).getByRole('form', { name: 'Bulk actions' });
    await expect(bulk.getByRole('button', { name: 'Decide later on selected' })).toBeHidden();
    for (const id of picked) await list(page).locator(`input[type="checkbox"][value^="${id}:"]`).check();
    await expect(bulk.getByRole('status', { name: 'Rows selected' })).toHaveText('2 selected');
    await expect(bulk.getByRole('button', { name: 'Decide later on selected' })).toBeInViewport();
    // By keyboard, so checkSurface() sees the focus rings a keyboard shows.
    await bulk.getByRole('button', { name: 'Put in series' }).press('Enter');
    const series = bulk.getByRole('combobox', { name: 'Series for the selected rows' });
    await checkSurface(page, { controls: [bulk.getByRole('button'), series] });
    // The list keeps its label's space above it, so the two meet at the foot (fc-26).
    const foot = async (part: typeof series) => (await part.boundingBox().then((box) => box!.y + box!.height));
    expect(await foot(bulk.getByRole('button', { name: 'Approve selected into this series' }))).toBeCloseTo(await foot(series), 0);
    await series.selectOption(INBOX_SERIES.draft.id);
    await bulk.getByRole('button', { name: 'Approve selected into this series' }).click();
    const answer = page.getByRole('status', { name: 'Bulk answer' });
    await expect(answer).toContainText('Approved 2 new photographs into');
    await expect(answer).toBeInViewport();
    await expect(answer).toBeFocused();
    await expect(series).toBeHidden();
    for (const id of picked) expect((await readEvent(data().root, id))?.status).toBe('approved');
});

test('polls the summary every minute: says new items once, and raises a stale alert on the open item that keeps the typed text', async ({ page }) => {
    await page.clock.install();
    const open = newItem(FRESH.refused);
    await openInbox(page, `?item=${open}#item`);
    await expect(updatesRegion(page)).toHaveAttribute('data-watch', 'armed');
    const updates = page.getByRole('status', { name: 'Inbox updates' });
    await expect(updates).toHaveText('');
    await updates.evaluate((region) => {
        const said: string[] = [];
        (window as unknown as { said: string[] }).said = said;
        new MutationObserver(() => {
            const text = region.textContent ?? '';
            if (text && said.at(-1) !== text) said.push(text);
        }).observe(region, { childList: true, characterData: true, subtree: true });
    });
    await page.getByRole('textbox', { name: 'Draft description' }).fill('Typed while the poll ran.');
    // The watcher opens one more item, and the CLI moves the open one.
    await createCurationSink({ root: data().root, logger: quiet })([fact(data(), 'processing-failed', null, { reason: 'unsupported-format', path: 'inbox/late.heic', assetRevision: `sha256-${'f'.repeat(64)}` })]);
    const shown = (await readEvent(data().root, open))!;
    expect(await deferEvent({ root: data().root, eventId: open, expectedVersion: shown.version, actor: 'curator:cli' })).toMatchObject({ ok: true });
    await page.clock.fastForward(60_000);
    await expect(updates).toHaveText(/1 new item needs a decision\. Refresh the inbox(?! to see)/);
    expect((await updates.textContent())?.match(/Refresh the inbox/g)).toHaveLength(1);
    const alert = page.locator('#item [role="alert"][data-state="stale"]');
    await expect(alert).toContainText('changed since the page loaded');
    await expect(alert).toContainText('Your words are kept in this tab');
    await expect(page.getByRole('textbox', { name: 'Draft description' })).toHaveValue('Typed while the poll ran.');
    await page.clock.fastForward(60_000);
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => (window as unknown as { said: string[] }).said.filter((text) => /new item/.test(text)).length)).toBe(1);
    await expect(alert).toHaveCount(1);
});

test('shows an offline state when the network goes, and clears it once it is back', async ({ page, context }) => {
    await openInbox(page);
    await context.setOffline(true);
    const offline = page.getByRole('region', { name: 'Offline' });
    await expect(offline).toBeVisible();
    await expect(page.getByRole('status', { name: 'Inbox updates' })).toHaveText(/^You're offline/);
    await context.setOffline(false);
    await expect(offline).toHaveCount(0);
    await expect(page.getByRole('status', { name: 'Inbox updates' })).toHaveText(/^Back online/);
});

test('stops polling quietly once the session ends', async ({ page }) => {
    await page.clock.install();
    await openInbox(page);
    await expect(updatesRegion(page)).toHaveAttribute('data-watch', 'armed');
    const asked: string[] = [];
    page.on('request', (request) => {
        if (request.url().includes('/api/curation/inbox/summary')) asked.push(request.url());
    });
    await page.context().clearCookies();
    await page.clock.fastForward(60_000);
    await expect.poll(() => asked.length).toBe(1);
    // The check heard the session is gone and stopped the watch for good, so no check can follow.
    await expect(updatesRegion(page)).toHaveAttribute('data-watch', 'stopped');
    await page.clock.fastForward(10 * 60_000);
    // Still stopped ten minutes on, with no timer left to fire, so the one check stays the only one.
    await expect(updatesRegion(page)).toHaveAttribute('data-watch', 'stopped');
    expect(asked).toHaveLength(1);
    await expect(page.getByRole('status', { name: 'Inbox updates' })).toHaveText('');
    await expect(page.getByRole('heading', { level: 1, name: 'Curation inbox' })).toBeVisible();
});

test('under forced colours only the current tab has an edge', async ({ page }) => {
    await openInbox(page);
    await page.emulateMedia({ forcedColors: 'active' });
    const edge = (name: string) => page.getByRole('navigation', { name: 'Curation' }).getByRole('link', { name }).evaluate((tab) => getComputedStyle(tab).borderTopWidth);
    expect([await edge('Inbox'), await edge('Series'), await edge('Preview & publish')]).toEqual(['2px', '0px', '0px']);
});

test('answers the summary as no-store JSON with no path, and a bad query with a 400', async ({ page }) => {
    await openInbox(page);
    const ok = await page.request.get(`${origin()}/api/curation/inbox/summary`);
    expect(ok.status()).toBe(200);
    expect(ok.headers()['cache-control']).toMatch(/no-store/);
    const text = await ok.text();
    for (const leak of [data().root, data().library, FAILED_SOURCE]) expect(text).not.toContain(leak);
    expect((await page.request.get(`${origin()}/api/curation/inbox/summary?item=../x`)).status()).toBe(400);
    expect((await page.request.post(`${origin()}/api/curation/inbox/summary`, { headers: { origin: origin() } })).status()).toBe(405);
    expect((await listEvents(data().root)).problems).toEqual([]);
});

test('the tab names the open item, and the list is the Inbox', async ({ page }) => {
    await openInbox(page);
    await expect(page).toHaveTitle(/^Curation inbox · /);
    await openInbox(page, `?item=${newItem(FRESH.approve)}#item`);
    await expect(page).toHaveTitle(/^[^·]+\.\w+ · Inbox · /);
});
