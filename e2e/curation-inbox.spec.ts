import fs from 'node:fs';
import path from 'node:path';
import { request as httpRequest, type APIRequestContext, type Locator, type Page, type Route } from '@playwright/test';
import { folderBytes } from '../test/helpers/folderBytes';
import { validateWorkingLayer } from '../lib/catalog/publish';
import { readActivePointer, readAuthoredRecord } from '../lib/catalog/working-layer';
import { writeAuthoredRecord } from '../lib/catalog/working-layer-writer';
import { deferEvent } from '../lib/curation/actions';
import { eventIdOf, eventKey } from '../lib/curation/events';
import { ARCHIVE_TAKEDOWN, archiveQuestion, bindAnswer, DONE_ANSWER, humanTime, REPLACEMENT_HINT } from '../lib/curation/inbox-view';
import { watcherStatusFile } from '../lib/identity/heartbeat';
import { identityPaths } from '../lib/identity/registry';
import { listEvents, readEvent } from '../lib/curation/repository';
import { confirmReplacement } from '../lib/curation/resolutions';
import { startCatalogServer, READY_TIMEOUT, type CatalogServer } from './support/catalogServer';
import { signIn, startCuratorServer, type CuratorServer } from './support/curatorServer';
import {
    ARCHIVED,
    createInboxFixture,
    FAILED_SOURCE,
    FRESH,
    FRESH_SOURCES,
    INBOX_SERIES,
    LINKED,
    PUBLISHED_IDS,
    openArchiveItem,
    openBindItems,
    openInboxItems,
    openReplacementItem,
    REPLACED,
    REPLACED_SOURCE,
    REPLACEMENT_REVISION,
    undisclosed,
    type InboxFixture,
} from './support/curation-inbox';
import { expectNoA11yViolations } from './support/a11y';
import { holdNextPost } from './support/holdPost';
import { expectMinTargetSize } from './support/targets';
import { waitForHydration } from './support/hydration';
import { expect, test } from './support/test';

// #14's 14-3: the curation inbox on both #1 projects. Each project's worker
// builds its own published fixture, then serves it twice from the harness's
// build: once as the curator (CURATION_ENABLED=true, loopback, the Host
// allowlist on its own port) and once as `web` (the flag off). The spec walks
// the empty inbox, the items the sink opens, approve, a concurrent update,
// dismiss and reopen, and then checks the approved non-disclosure criterion
// on `web`: until an active revision references a photograph, no public page
// or API holds its photo ID, filename or asset revision, and no public URL
// serves its bytes.

test.describe.configure({ mode: 'serial' });

const HOOK_TIMEOUT = 2 * READY_TIMEOUT + 60_000;

let fixture: InboxFixture | undefined;
let curator: CuratorServer | undefined;
let web: CatalogServer | undefined;

test.beforeAll(async () => {
    test.setTimeout(HOOK_TIMEOUT);
    fixture = await createInboxFixture();
    // E2E_CURATION_PORT pins two ports per worker, for a machine that hands out ranges.
    const base = Number(process.env.E2E_CURATION_PORT);
    const pinned = Number.isInteger(base) && base > 0 ? base + 2 * test.info().parallelIndex : undefined;
    // The curator with 14-2b's login: test secret files made for this run, a test passphrase never printed.
    curator = await startCuratorServer(fixture.root, pinned, { library: fixture.library });
    web = await startCatalogServer(fixture.root, pinned === undefined ? undefined : pinned + 1, { library: fixture.library });
});

test.afterAll(async () => {
    test.setTimeout(HOOK_TIMEOUT);
    await curator?.stop();
    await web?.stop();
    await fixture?.cleanup();
});

const data = () => {
    if (!fixture) throw new Error('The inbox fixture was not made');
    return fixture;
};
const curatorOrigin = () => {
    if (!curator) throw new Error('The curator server did not start');
    return curator.origin;
};
const webOrigin = () => {
    if (!web) throw new Error('The web server did not start');
    return web.origin;
};

const eventOf = (photoId: string) => eventIdOf(eventKey('new', { photoId, assetRevision: data().revisionOf(photoId), key: `new:${photoId}:${data().revisionOf(photoId)}` }));
const layers = () => ({ catalog: folderBytes(path.join(data().root, 'catalog')) });
/** The answer the last action gave, in the page's polite status region, or for a stale one the alert beside it (#14, A8). */
const answer = (page: Page, state: 'done' | 'stale' | 'invalid' | 'refused') =>
    // Inside the item, so Next's own route announcer, also an alert, never matches (A8 review B3).
    state === 'stale' ? page.locator('#item [role="alert"][data-state="stale"]') : page.getByRole('status').locator(`[data-state="${state}"]`);
/** What the last approval or Decide later did, in the strip at the top of the item it opened. */
const arrival = (page: Page) => page.locator('#item > [role="status"] [data-state="done"]');
/** The strip is on the first screen, above the photograph and the item's heading. */
async function arrivedOnTop(page: Page) {
    const strip = arrival(page);
    await expect(strip).toBeInViewport({ ratio: 1 });
    const box = (await strip.boundingBox())!;
    // The photograph's column follows the strip, and the heading is in the form beside or under it.
    for (const below of [page.locator('#item > [role="status"] + *'), page.locator('#item-heading')]) expect(box.y + box.height).toBeLessThanOrEqual((await below.boundingBox())!.y);
    await expect(page.getByText(/Next up/)).toHaveCount(0);
}
const summary = (page: Page) => page.getByRole('region', { name: 'Curation inbox' }).locator('header p');
/** The item's heading: its source file's name, which is what tells the curator which photograph it is. */
const itemHeading = (page: Page, photoId: string) => page.getByRole('heading', { level: 2, name: path.posix.basename(FRESH_SOURCES[photoId]) });

/** About 320 characters: four lines or more at 1440, six or so on a phone. */
const LONG_DESCRIPTION =
    'Harbor wall at first light, the tide out and the stones still wet, two gulls on the iron rail, the ferry just leaving the far pier with its lights on, a man in a yellow coat walking his dog along the seawall, and the hills behind the town still grey with fog that the sun has not yet burned off the water.';

/**
 * Presses the button by keyboard and holds its action on the way, checking
 * that the button keeps focus while it's pending and says it can't act, as
 * #1's contract asks. A focused button that turned `disabled` dropped focus
 * to the page's body. Then the action goes on.
 */
async function pressWhileHeld(page: Page, button: Locator) {
    await button.focus();
    const held = await holdNextPost(page, '/curation/inbox');
    await page.keyboard.press('Enter');
    await held.sent;
    // By its focus, not its name, which says what it's doing meanwhile ("Approving…").
    const pressed = page.locator('button:focus');
    await expect(pressed).toHaveAttribute('aria-disabled', 'true');
    await expect(pressed).toHaveText(/ing…$/);
    await held.release();
}

/** A server action's post as the page sent it, which the boundary tests replay. */
interface SentPost {
    headers: Record<string, string>;
    body: Buffer;
}

/** Runs `act`, which submits a form, and takes the page's POST to the inbox on the way, so it never reaches the server. */
async function capturePost(page: Page, act: () => Promise<void>): Promise<SentPost> {
    let captured: SentPost | null = null;
    const matches = (url: URL) => url.pathname === '/curation/inbox';
    const handler = async (route: Route) => {
        if (captured !== null || route.request().method() !== 'POST') return route.fallback();
        captured = { headers: route.request().headers(), body: route.request().postDataBuffer() ?? Buffer.alloc(0) };
        await route.abort();
    };
    await page.route(matches, handler);
    await act();
    await expect.poll(() => captured).not.toBeNull();
    await page.unroute(matches, handler);
    const sent = captured as unknown as SentPost;
    expect(sent.headers['next-action']).toBeTruthy();
    return sent;
}

/** The same action, replayed as `request` sends it, with `origin` as its Origin. */
function replay(request: APIRequestContext, sent: SentPost, origin: string) {
    return request.post(`${curatorOrigin()}/curation/inbox`, {
        headers: { 'next-action': sent.headers['next-action'], 'content-type': sent.headers['content-type'], origin, accept: 'text/x-component' },
        data: sent.body,
        maxRedirects: 0,
    });
}

/** #10's decisions waiting for the watcher's next pass. */
function pendingDecisions(): unknown[] {
    const dir = identityPaths(data().root).decisions;
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name.endsWith('.json')).map((name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))) : [];
}

/** `landed` opens the item on `#item`, as its row link does, so a link back to the same URL only scrolls unless the page reloads it. */
async function openInbox(page: Page, item?: string, { landed = false }: { landed?: boolean } = {}) {
    await page.goto(`${curatorOrigin()}/curation/inbox${item ? `?item=${item}` : ''}${landed ? '#item' : ''}`);
    await waitForHydration(page);
}

// Every curator page needs a session, so each test signs in through the login form first.
test.beforeEach(async ({ page }) => {
    if (!curator) throw new Error('The curator server did not start');
    await signIn(page, curator.origin, curator.passphrase);
});

test('the curator header leads, and an empty inbox says once that nothing needs a decision', async ({ page }) => {
    // The login lands on /curation, which leads on to the inbox.
    await page.getByRole('link', { name: 'Open the inbox' }).click();
    await expect(page).toHaveURL(`${curatorOrigin()}/curation/inbox`);
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Portfolio curation' })).toBeVisible();
    const screens = page.getByRole('navigation', { name: 'Curation' });
    await expect(screens.getByRole('link', { name: 'Inbox' })).toHaveAttribute('aria-current', 'page');
    await expect(screens.getByText('Preview & publish')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Curation inbox' })).toBeVisible();
    // Said once: no count above it, and nothing beside it on a wide screen.
    await expect(summary(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Nothing needs a decision' })).toBeVisible();
    await expect(page.getByText(/Nothing (needs a decision|to review)/)).toHaveCount(1);
});

test('lists what the watcher opened, and shows the selected photograph from the curator-only route', async ({ page }) => {
    await openInboxItems(data());
    await openInbox(page);
    await expect(summary(page)).toHaveText('8 items need a decision');
    const list = page.getByRole('list', { name: 'Needs a decision' });
    await expect(list.getByRole('link')).toHaveCount(8);
    // Each row leads with its source file's name, so rows of new photographs tell apart.
    const approveName = path.posix.basename(FRESH_SOURCES[FRESH.approve]);
    const approveRow = list.getByRole('link', { name: new RegExp(approveName.replace('.', '\\.')) });
    await expect(approveRow).toHaveCount(1);
    await expect(approveRow.locator('strong')).toHaveText(approveName);
    // And shows a thumbnail: the set's smallest WebP from the curator-only route, at a fixed size, loaded lazily, with an empty alt.
    const thumb = approveRow.locator('img');
    await expect(thumb).toHaveAttribute('alt', '');
    await expect(thumb).toHaveAttribute('loading', 'lazy');
    const thumbSrc = (await thumb.getAttribute('src')) ?? '';
    expect(thumbSrc).toMatch(new RegExp(`^/api/curation/media/${FRESH.approve}/sha256-[0-9a-f]{64}/p_[0-9a-z]+/w400\\.webp$`));
    await expect.poll(() => thumb.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
    expect(await thumb.boundingBox()).toMatchObject({ width: 56, height: 56 });
    const thumbResponse = await page.request.get(`${curatorOrigin()}${thumbSrc}`);
    expect(thumbResponse.status()).toBe(200);
    expect(thumbResponse.headers()['content-type']).toContain('image/webp');
    expect(thumbResponse.headers()['cache-control']).toContain('no-store');
    // A file nothing was made from holds its place with a neutral square, the same size.
    const failedRow = list.getByRole('link', { name: /Processing failure/ });
    await expect(failedRow.locator('img')).toHaveCount(0);
    await expect(failedRow.locator('[data-thumb="none"]')).toBeVisible();
    expect(await failedRow.locator('[data-thumb="none"]').boundingBox()).toMatchObject({ width: 56, height: 56 });
    await list.getByRole('link', { name: /New photograph/ }).first().click();
    await waitForHydration(page);
    // The row's link lands on the item itself, so on a phone it isn't under the list.
    await expect(page).toHaveURL(/#item$/);
    await expect(itemHeading(page, FRESH.approve)).toBeInViewport();
    const preview = page.getByRole('img', { name: /^Candidate photograph / });
    await expect.poll(() => preview.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
    const response = await page.request.get(`${curatorOrigin()}${await preview.getAttribute('src')}`);
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toContain('no-store');
    await expect(page.getByRole('combobox', { name: 'Series', exact: true })).toBeVisible();
    // Three lines at least, for a sentence.
    const description = page.getByRole('textbox', { name: 'Draft description' });
    const empty = (await description.boundingBox())!.height;
    expect(empty).toBeGreaterThanOrEqual(3 * 16);
    // And it grows with a long description, with nothing hidden behind a scrollbar.
    await description.fill(LONG_DESCRIPTION);
    await expect.poll(async () => (await description.boundingBox())!.height).toBeGreaterThan(empty);
    expect(await description.evaluate((box) => box.scrollHeight - box.clientHeight)).toBeLessThanOrEqual(1);
    await description.fill('');
    // Each ID shows once, in full, and copies whole: the selected text is the value, on one line.
    await page.getByText('More about this file').click();
    for (const [label, value] of [['Photo ID', FRESH.approve], ['File version', data().revisionOf(FRESH.approve)]]) {
        const cell = page.locator('#item dt').filter({ hasText: new RegExp(`^${label}$`) }).locator('xpath=following-sibling::dd[1]');
        await expect(cell).toHaveCount(1);
        const copied = await cell.evaluate((dd) => {
            const range = document.createRange();
            range.selectNodeContents(dd);
            const selection = window.getSelection()!;
            selection.removeAllRanges();
            selection.addRange(range);
            return selection.toString();
        });
        expect(copied).toBe(value);
    }
});

// The server sends times in UTC; once the page runs they read in the browser's own zone, after hydration, so nothing mismatches.
// #145: on the wide layout the list and the item's form each scroll on their own, and the photograph between them
// holds still. Short enough that both overflow. A phone shows one side at a time, so these are the desktop's.
const SHORT_WIDE = { width: 1280, height: 480 };
const panels = (page: Page) => ({ list: page.getByRole('region', { name: 'Curation inbox' }), form: page.getByRole('region', { name: 'Item details' }) });
const scrollTop = (panel: Locator) => panel.evaluate((element) => element.scrollTop);
const atEnd = (panel: Locator) => panel.evaluate((element) => Math.ceil(element.scrollTop + element.clientHeight) >= element.scrollHeight);
/** The panel's scrollTop once a keyboard scroll, which Chrome animates, has come to rest. */
async function settledTop(panel: Locator): Promise<number> {
    let last = -1;
    await expect.poll(async () => {
        const now = await scrollTop(panel);
        const still = now === last;
        last = now;
        return still;
    }, { intervals: [150] }).toBe(true);
    return last;
}
const photoTop = async (page: Page) => (await page.getByRole('img', { name: /^Candidate photograph / }).boundingBox())?.y;

async function openShortWide(page: Page) {
    await page.setViewportSize(SHORT_WIDE);
    await openInbox(page, eventOf(FRESH.approve), { landed: true });
    const { list, form } = panels(page);
    for (const panel of [list, form]) expect(await panel.evaluate((element) => element.scrollHeight > element.clientHeight), 'the panel overflows at this height').toBe(true);
    return { list, form };
}

test("warns when the watcher has no heartbeat, above the list and from inside an item, and stops once it beats (#14)", async ({ page }) => {
    const { watcher, root } = data();
    watcher.stop();
    fs.rmSync(watcherStatusFile(root), { force: true });
    try {
        await openInbox(page);
        const notice = page.getByRole('region', { name: 'Watcher' });
        await expect(notice).toBeVisible();
        await expect(notice).toHaveText("The watcher hasn't checked in, so it may not be running. New photographs won't appear here until it runs.");
        await expect(notice).not.toHaveAttribute('aria-live');
        await expectNoA11yViolations(page, { include: '#watcher' });
        // The items the test above opened. A deep link lands on the item, past the strip, so a phone gets a pointer back to it there. A wide screen shows both.
        await openInbox(page, eventOf(FRESH.approve), { landed: true });
        const pointer = page.locator('#item').getByRole('link', { name: "The watcher isn't checking in" });
        if ((page.viewportSize()?.width ?? 0) < 768) {
            await expect(pointer).toBeInViewport();
            await pointer.click();
            await expect(notice).toBeInViewport();
        } else {
            await expect(pointer).toHaveCount(0);
            await expect(notice).toBeInViewport();
        }
    } finally {
        await watcher.start();
    }
    await openInbox(page);
    await expect(page.getByRole('region', { name: 'Watcher' })).toHaveCount(0);
});

test('scrolls the list alone under the wheel, to its end, and the form and the photograph stay where they are (#145)', async ({ page, isMobile }) => {
    test.skip(isMobile, 'A phone shows one side at a time');
    const { list, form } = await openShortWide(page);
    const photo = await photoTop(page);
    await list.hover();
    await page.mouse.wheel(0, 5_000);
    await expect.poll(() => atEnd(list)).toBe(true);
    expect(await scrollTop(form)).toBe(0);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(await photoTop(page)).toBe(photo);
});

test('scrolls the form alone under the wheel, to its end, and the list and the photograph stay where they are (#145)', async ({ page, isMobile }) => {
    test.skip(isMobile, 'A phone shows one side at a time');
    const { list, form } = await openShortWide(page);
    const photo = await photoTop(page);
    // The list opens where it shows the open item's row (ReturnToRow's keepListPlace). Since A8 its filters and bulk
    // actions sit above the rows, so at this height that's scrolled already (124 px on CI), not the top: it stays there.
    const listPlace = await settledTop(list);
    // Short of its end, so a wheel that reached the list would move it, and the check below can fail (the review of bbf1e280).
    expect(await atEnd(list)).toBe(false);
    await form.hover();
    await page.mouse.wheel(0, 5_000);
    await expect.poll(() => atEnd(form)).toBe(true);
    expect(await scrollTop(list)).toBe(listPlace);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(await photoTop(page)).toBe(photo);
});

test('scrolls only the panel that has focus from the keyboard, and each keeps its place while the other moves (#145)', async ({ page, isMobile }) => {
    test.skip(isMobile, 'A phone shows one side at a time');
    const { list, form } = await openShortWide(page);
    // The panels are in the Tab order themselves, so a panel with nothing focusable in view can still be scrolled.
    await list.focus();
    await page.keyboard.press('PageDown');
    await expect.poll(() => scrollTop(list)).toBeGreaterThan(0);
    const listPlace = await settledTop(list);
    expect(await scrollTop(form)).toBe(0);
    await form.focus();
    await page.keyboard.press('End');
    await expect.poll(() => atEnd(form)).toBe(true);
    expect(await settledTop(list)).toBe(listPlace);
    await page.keyboard.press('Home');
    await expect.poll(() => scrollTop(form)).toBe(0);
    expect(await scrollTop(list)).toBe(listPlace);
});

test('keeps the list where it was when a row opens another item, with that row in view (#145)', async ({ page, isMobile }) => {
    test.skip(isMobile, 'A phone shows one side at a time');
    const { list } = await openShortWide(page);
    await list.hover();
    await page.mouse.wheel(0, 5_000);
    await expect.poll(() => atEnd(list)).toBe(true);
    const place = await scrollTop(list);
    const last = list.locator('a[data-row]').last();
    const href = await last.getAttribute('href');
    await last.click();
    await page.waitForURL((url) => `${url.pathname}${url.search}${url.hash}` === href);
    await waitForHydration(page);
    await expect.poll(() => scrollTop(panels(page).list)).toBe(place);
    await expect(panels(page).list.locator('a[aria-current="true"]')).toBeInViewport();
    expect(await scrollTop(panels(page).form)).toBe(0);
});

test("reads times in the browser's zone with no hydration error, from server HTML in UTC with the zone named", async ({ page, browser }) => {
    const url = `${curatorOrigin()}/curation/inbox?item=${eventOf(FRESH.approve)}#item`;
    const storageState = await page.context().storageState();
    // This project's device, so a phone stays a phone.
    const { viewport, deviceScaleFactor, isMobile, hasTouch, userAgent } = test.info().project.use;
    const device = { viewport, deviceScaleFactor, isMobile, hasTouch, userAgent };
    const observed = (on: Page) => on.getByRole('region', { name: 'Source facts' }).locator('dt', { hasText: /^Observed$/ }).locator('xpath=following-sibling::dd[1]/time').first();
    const zoned = await browser.newContext({ ...device, storageState, timezoneId: 'America/Los_Angeles' });
    try {
        const local = await zoned.newPage();
        const problems: string[] = [];
        local.on('console', (message) => {
            if (message.type() === 'error' || /hydrat/i.test(message.text())) problems.push(message.text());
        });
        local.on('pageerror', (error) => problems.push(error.message));
        await local.goto(url);
        await waitForHydration(local);
        await local.waitForLoadState('load');
        const stored = (await observed(local).getAttribute('datetime')) ?? '';
        await expect(observed(local)).toHaveText(humanTime(stored, 'America/Los_Angeles'));
        await expect(observed(local)).toHaveText(/ P[SD]T$/);
        expect(problems.filter((text) => /hydrat|#418|#423|#425|did not match/i.test(text))).toEqual([]);
    } finally {
        await zoned.close();
    }
    // The HTML the server sends: every stored time in UTC, with the zone named. (Without JavaScript the inbox stays on its loading
    // state, since the page streams in behind it, so this reads the server's HTML rather than a page with JavaScript off.)
    const html = await (await page.request.get(url.replace(/#item$/, ''))).text();
    const all = [...html.matchAll(/<time datetime="([^"]+T[^"]+)">([^<]+)<\/time>/gi)].map(([, at, text]) => ({ at, text }));
    // A8's row ages ("Arrived 3 h ago") are relative, counted on the server from its read, so they name no zone, and the
    // browser keeps the server's words. Every other time is a stored time, in UTC with the zone named.
    const age = /^(Arrived|Noticed) (under a minute|\d+ (min|h|days)) ago$/;
    expect(all.some(({ text }) => age.test(text))).toBe(true);
    const times = all.filter(({ text }) => !age.test(text));
    expect(times.length).toBeGreaterThan(0);
    for (const { at, text } of times) {
        expect(text).toBe(humanTime(at));
        expect(text).toMatch(/ UTC$/);
    }
});

test('approves a new photograph into the draft with the typed description, and publishes nothing', async ({ page }) => {
    const before = layers();
    await openInbox(page, eventOf(FRESH.approve));
    await page.getByRole('combobox', { name: 'Series', exact: true }).selectOption(INBOX_SERIES.draft.id);
    await page.getByRole('combobox', { name: 'Position in the series' }).selectOption('start');
    await page.getByRole('textbox', { name: 'Draft description' }).fill('A harbor wall at first light, typed in the e2e.');
    await pressWhileHeld(page, page.getByRole('button', { name: 'Approve into draft' }));
    // The next item that needs a decision opens, in list order, with its heading focused, and says what was done.
    await expect(page).toHaveURL(`${curatorOrigin()}/curation/inbox?item=${eventOf(FRESH.stale)}#item`);
    await waitForHydration(page);
    await expect(itemHeading(page, FRESH.stale)).toBeFocused();
    // At the top of the item, naming the file it approved, since the heading under it names this one.
    await expect(arrival(page)).toHaveText(/^Approved arrival-approve\.jpg into Inbox fixture draft, in the draft\. Nothing is published until you publish\./);
    await arrivedOnTop(page);
    // The approved item is one link away, where Reopen is.
    await page.getByRole('link', { name: 'Open arrival-approve.jpg again' }).click();
    await waitForHydration(page);
    await expect(page.locator('#item header').getByText('Approved', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reopen' })).toBeVisible();
    expect(layers()).toEqual(before);
    expect((await readAuthoredRecord(data().root, 'photo', FRESH.approve))?.alt).toEqual({ kind: 'described', text: 'A harbor wall at first light, typed in the e2e.', reviewed: true });
    expect((await readAuthoredRecord(data().root, 'series', INBOX_SERIES.draft.id))?.photoIds[0]).toBe(FRESH.approve);
});

test('turns away an action on an item that changed since the page loaded, and writes nothing', async ({ page }) => {
    const eventId = eventOf(FRESH.stale);
    // Opened the way a curator reaches it, through its row link, so "Refresh and review again" names the URL the page is already on.
    await openInbox(page, eventId, { landed: true });
    await expect(page).toHaveURL(`${curatorOrigin()}/curation/inbox?item=${eventId}#item`);
    await expect(itemHeading(page, FRESH.stale)).toBeVisible();
    // The CLI, or another tab, acts on it first.
    const shown = (await readEvent(data().root, eventId))!;
    expect(await deferEvent({ root: data().root, eventId, expectedVersion: shown.version, actor: 'curator:cli' })).toMatchObject({ ok: true });
    const moved = (await readEvent(data().root, eventId))!;
    await page.getByRole('textbox', { name: 'Draft description' }).fill('Typed before the refresh.');
    await page.getByRole('button', { name: 'Approve, no series' }).click();
    await expect(answer(page, 'stale')).toContainText('changed since the page loaded');
    await expect(page.getByRole('textbox', { name: 'Draft description' })).toHaveValue('Typed before the refresh.');
    expect(await readEvent(data().root, eventId)).toEqual(moved);
    expect(await readAuthoredRecord(data().root, 'photo', FRESH.stale)).toBeNull();
    const refresh = page.getByRole('link', { name: 'Refresh and review again' });
    await expect(refresh).toHaveAttribute('href', `/curation/inbox?item=${eventId}#item`);
    await refresh.click();
    await waitForHydration(page);
    await expect(page.locator('header').getByText('Left for later', { exact: true })).toBeVisible();
});

test('clears a saved Decorative flag the curator unchecks, so the description gate holds the photo back', async ({ page }) => {
    await openInbox(page, eventOf(FRESH.decorative));
    await page.getByRole('checkbox', { name: /Decorative/ }).check();
    await page.getByRole('button', { name: 'Save edits' }).click();
    await expect(answer(page, 'done')).toHaveText(/^Saved your edits/);
    // A phone's buttons stay at the bottom edge, and the answer stands under them, on the screen (fc-10).
    await expect(answer(page, 'done')).toBeInViewport({ ratio: 1 });
    await openInbox(page, eventOf(FRESH.decorative));
    const box = page.getByRole('checkbox', { name: /Decorative/ });
    await expect(box).toBeChecked();
    await box.uncheck();
    await page.getByRole('button', { name: 'Save edits' }).click();
    await expect(answer(page, 'done')).toHaveText(/^Saved your edits/);
    expect((await readEvent(data().root, eventOf(FRESH.decorative)))?.edits?.description).toBeNull();
    await page.getByRole('combobox', { name: 'Series', exact: true }).selectOption(INBOX_SERIES.published.id);
    await page.getByRole('button', { name: 'Approve into draft' }).click();
    await expect(answer(page, 'done')).toContainText('no description yet');
    expect((await readAuthoredRecord(data().root, 'photo', FRESH.decorative))?.alt).toBeNull();
    // #13's description gate, as publish runs it, holds the photograph back.
    const validation = await validateWorkingLayer({ dataRoot: data().root });
    expect(validation.issues.filter((issue) => issue.code === 'description.required' && issue.record.id === FRESH.decorative)).toHaveLength(1);
});

test('stores the series it shows after a refused answer', async ({ page }) => {
    await openInbox(page, eventOf(FRESH.refused));
    const series = page.getByRole('combobox', { name: 'Series', exact: true });
    await series.selectOption(INBOX_SERIES.draft.id);
    const description = page.getByRole('textbox', { name: 'Draft description' });
    await description.fill('<b>Harbor</b>');
    await page.getByRole('button', { name: 'Approve into draft' }).click();
    // The refusal shows by the description field, which is marked and takes focus.
    await expect(description).toHaveAccessibleDescription(/markup/);
    await expect(description).toHaveAttribute('aria-invalid', 'true');
    await expect(description).toBeFocused();
    await expect(series).toHaveValue(INBOX_SERIES.draft.id);
    await page.getByRole('textbox', { name: 'Draft description' }).fill('Harbor wall, fixed after the refusal.');
    // Read before approving: an approved item no longer offers the suggestion.
    const shown = await series.inputValue();
    await page.getByRole('button', { name: 'Approve into draft' }).click();
    await expect(answer(page, 'done')).toBeVisible();
    expect((await readAuthoredRecord(data().root, 'series', shown))?.photoIds).toContain(FRESH.refused);
});

test('keeps the curator where they were after Save edits from the plain inbox URL, with the answer in view', async ({ page, isMobile }) => {
    // A phone's plain URL shows the list alone, so only a wide screen has an item to save there.
    test.skip(isMobile, 'a wide screen shows an item on the plain inbox URL');
    await openInbox(page);
    await expect(itemHeading(page, FRESH.unassigned)).toBeVisible();
    // #145: on a wide screen the window has no room to scroll at all, so no scroll into view can move it (A8's review).
    const room = () => page.evaluate(() => document.scrollingElement!.scrollHeight - window.innerHeight);
    expect(await room()).toBe(0);
    await page.getByRole('textbox', { name: 'Draft description' }).fill('A harbor wall, saved from the plain inbox URL.');
    const save = page.getByRole('button', { name: 'Save edits' });
    // On a wide screen the form scrolls on its own (#145), so its place is the one to keep.
    const form = page.getByRole('region', { name: 'Item details' });
    await save.scrollIntoViewIfNeeded();
    await form.evaluate((element) => element.scrollBy(0, 40));
    const before = await form.evaluate((element) => element.scrollTop);
    expect(before).toBeGreaterThan(0);
    await save.click();
    await expect(answer(page, 'done')).toHaveText(/^Saved your edits/);
    // The save named the item in the URL, and the refresh after it brought the same item back.
    await expect(page).toHaveURL(`${curatorOrigin()}/curation/inbox?item=${eventOf(FRESH.unassigned)}#item`);
    await expect(itemHeading(page, FRESH.unassigned)).toBeVisible();
    await expect.poll(() => form.evaluate((element) => element.scrollTop)).toBeCloseTo(before, 0);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(await room()).toBe(0);
    await expect(answer(page, 'done')).toBeInViewport();
    expect((await readEvent(data().root, eventOf(FRESH.unassigned)))?.edits?.description).toMatchObject({ text: 'A harbor wall, saved from the plain inbox URL.' });
});

test('approves "Leave unassigned" when no rules file suggests a series, from the plain inbox URL', async ({ page, isMobile }) => {
    // /curation/inbox with no item, as the header's Inbox link opens it. A wide screen shows the first item that needs judgment beside the list.
    await openInbox(page);
    if (isMobile) {
        // A phone shows the list alone, with no row marked current, since nothing is open; the curator opens the first.
        const rows = page.getByRole('list', { name: 'Needs a decision' }).getByRole('link');
        await expect(page.locator('#inbox-list a[aria-current]')).toHaveCount(0);
        await rows.first().click();
        await waitForHydration(page);
    } else {
        await expect(page).toHaveURL(`${curatorOrigin()}/curation/inbox`);
    }
    await expect(itemHeading(page, FRESH.unassigned)).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Series', exact: true })).toHaveValue('unassigned');
    await page.getByRole('button', { name: 'Approve, no series' }).click();
    // It moves on from there too, and says what it did.
    await expect(page).toHaveURL(`${curatorOrigin()}/curation/inbox?item=${eventOf(FRESH.reopen)}#item`);
    await waitForHydration(page);
    await expect(itemHeading(page, FRESH.reopen)).toBeFocused();
    await expect(arrival(page)).toHaveText(/^Approved arrival-unassigned\.jpg with no series\. It's in the draft, but publishing leaves it out until it's in a series\./);
    await arrivedOnTop(page);
    await expect(arrival(page).getByRole('link', { name: 'Put arrival-unassigned.jpg in a series' })).toHaveAttribute('href', `/curation/inbox?item=${eventOf(FRESH.unassigned)}#item`);
    expect((await readEvent(data().root, eventOf(FRESH.unassigned)))?.decisions.at(-1)).toMatchObject({ action: 'approve', seriesId: null });
    // Publish says so too, and its link leads to the photograph.
    await page.goto(`${curatorOrigin()}/curation/publish`);
    await page.getByRole('link', { name: 'Put it in a series' }).click();
    await expect(page.getByRole('list', { name: 'Approved, in no series' }).getByRole('link', { name: /arrival-unassigned\.jpg/ })).toBeVisible();
    // Left out on purpose, it's off Publish's count and that list, and found again under its own filter, which lists it again.
    await openInbox(page, eventOf(FRESH.unassigned));
    await page.getByRole('button', { name: 'Leave out on purpose' }).click();
    await expect(answer(page, 'done')).toHaveText(/^Left out on purpose\./);
    await page.goto(`${curatorOrigin()}/curation/publish`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Put it in a series' })).toHaveCount(0);
    await page.goto(`${curatorOrigin()}/curation/inbox?status=left-out`);
    await expect(page.getByRole('list', { name: 'Left out on purpose' }).getByRole('link', { name: /arrival-unassigned\.jpg/ })).toBeVisible();
    await openInbox(page, eventOf(FRESH.unassigned));
    await page.getByRole('button', { name: 'List it again' }).click();
    await expect(answer(page, 'done')).toHaveText(/^Back in Approved, in no series/);
});

test('clears a decorative flag on a reopened item, so the description gate holds the photo back', async ({ page }) => {
    await openInbox(page, eventOf(FRESH.reopen));
    await page.getByRole('combobox', { name: 'Series', exact: true }).selectOption(INBOX_SERIES.published.id);
    await page.getByRole('checkbox', { name: /Decorative/ }).check();
    await page.getByRole('button', { name: 'Approve into draft' }).click();
    await expect(page).toHaveURL(/\?item=evt_[0-9a-f]{24}#item$/);
    await expect(page).not.toHaveURL(new RegExp(eventOf(FRESH.reopen)));
    await expect(arrival(page)).toHaveText(/^Approved arrival-reopen\.jpg into Inbox fixture harbor, in the draft/);
    // The approval moved on to the next item; Reopen is on the approved one, and stays there once pressed.
    await page.getByRole('link', { name: 'Open arrival-reopen.jpg again' }).click();
    await waitForHydration(page);
    await page.getByRole('button', { name: 'Reopen' }).click();
    await expect(answer(page, 'done')).toHaveText('Reopened.');
    await expect(page).toHaveURL(`${curatorOrigin()}/curation/inbox?item=${eventOf(FRESH.reopen)}#item`);
    // The reopened form starts from the photo record and the series that holds it.
    await openInbox(page, eventOf(FRESH.reopen));
    await expect(page.getByRole('combobox', { name: 'Series', exact: true })).toHaveValue(INBOX_SERIES.published.id);
    const box = page.getByRole('checkbox', { name: /Decorative/ });
    await expect(box).toBeChecked();
    await box.uncheck();
    await page.getByRole('button', { name: 'Approve into draft' }).click();
    await expect(answer(page, 'done')).toContainText('no description yet');
    expect((await readAuthoredRecord(data().root, 'photo', FRESH.reopen))?.alt).toBeNull();
    const validation = await validateWorkingLayer({ dataRoot: data().root });
    expect(validation.issues.filter((issue) => issue.code === 'description.required' && issue.record.id === FRESH.reopen)).toHaveLength(1);
});

test('dismisses an unreadable file with a reason, then reopens it', async ({ page, isMobile }) => {
    const { events } = await listEvents(data().root);
    const failed = events.find((event) => event.type === 'processing-failure')!;
    await openInbox(page, failed.id);
    // Why, and what to do, on the first screen, not only in Source facts.
    await expect(page.getByText("This is a HEIC file, which the watcher doesn't read.")).toBeInViewport();
    await expect(page.getByText(/^The watcher reads JPEG, PNG and WebP\./)).toBeInViewport();
    await expect(page.getByRole('button', { name: 'Retry processing' })).toHaveCount(0);
    await page.getByText('Dismiss with a reason').click();
    await page.getByRole('textbox', { name: 'Reason' }).fill('An export from another app; the JPEG is already in.');
    await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect(answer(page, 'done')).toHaveText('Dismissed.');
    await expect(page.locator('header').getByText('Dismissed', { exact: true })).toBeVisible();
    // A wide screen lists it under Settled beside the item; a phone shows the item alone, so the list waits behind Back to inbox.
    if (isMobile) await expect(page.getByRole('heading', { name: 'Settled' })).toBeHidden();
    else await expect(page.getByRole('heading', { name: 'Settled' })).toBeVisible();
    await page.getByRole('button', { name: 'Reopen' }).click();
    await expect(answer(page, 'done')).toHaveText('Reopened.');
    expect((await readEvent(data().root, failed.id))?.status).toBe('failed');
});

test('shows a phone one item at a time, and Back to inbox or the browser Back returns to the row it came from', async ({ page, isMobile }) => {
    await openInbox(page);
    const list = page.locator('#inbox-list');
    if (!isMobile) {
        // A wide screen keeps the list beside the item, so it needs no way back.
        await expect(list).toBeVisible();
        await expect(page.locator('#item')).toBeVisible();
        await expect(page.getByRole('link', { name: 'Back to inbox' })).toBeHidden();
        return;
    }
    // The list alone, until an item is opened.
    await expect(list).toBeVisible();
    await expect(page.locator('#item')).toBeHidden();
    // Refresh reads the list again and stays on it: the item the server selects for a wide screen doesn't open.
    await page.getByRole('button', { name: 'Refresh inbox' }).click();
    await expect(page).toHaveURL(new RegExp(`^${curatorOrigin()}/curation/inbox\\??$`));
    await waitForHydration(page);
    await expect(list).toBeVisible();
    await expect(page.locator('#item')).toBeHidden();
    const row = list.getByRole('link').last();
    await row.scrollIntoViewIfNeeded();
    const scrolled = await page.evaluate(() => window.scrollY);
    expect(scrolled).toBeGreaterThan(0);
    const rowId = (await row.getAttribute('data-row')) ?? '';
    await row.click();
    // The URL rows already use for the item; the item alone, its heading focused.
    await expect(page).toHaveURL(`${curatorOrigin()}/curation/inbox?item=${rowId}#item`);
    await waitForHydration(page);
    await expect(list).toBeHidden();
    await expect(page.locator('#item-heading')).toBeFocused();
    await expect(page.locator('#item-heading')).toBeInViewport();
    // Back to inbox stays at the top while the form scrolls, so the way out is always one tap.
    const backLink = page.getByRole('link', { name: 'Back to inbox' });
    // With every fact open, the item is long enough to scroll well past its top.
    await page.getByText('More about this file').click();
    await page.evaluate(() => window.scrollTo(0, 1200));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(600);
    await expect(backLink).toBeInViewport({ ratio: 1 });
    expect((await backLink.boundingBox())?.y).toBe(0);
    expect((await backLink.boundingBox())?.height).toBeGreaterThanOrEqual(44);

    await backLink.click();
    await expect(page).toHaveURL(`${curatorOrigin()}/curation/inbox#row-${rowId}`);
    await waitForHydration(page);
    const back = page.locator(`#row-${rowId}`);
    await expect(back).toBeFocused();
    await expect(back).toBeInViewport();
    await expect(page.locator('#item')).toBeHidden();
    // Only the row it came back to reads as where the curator is: no other row is marked current.
    await expect(list.locator('a[aria-current]')).toHaveCount(0);
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - scrolled)).toBeLessThanOrEqual(2);

    // The browser's Back does the same.
    await back.click();
    await expect(page).toHaveURL(`${curatorOrigin()}/curation/inbox?item=${rowId}#item`);
    await waitForHydration(page);
    await expect(list).toBeHidden();
    await page.goBack();
    await expect(page).toHaveURL(`${curatorOrigin()}/curation/inbox#row-${rowId}`);
    await waitForHydration(page);
    await expect(page.locator(`#row-${rowId}`)).toBeFocused();
    await expect(page.locator(`#row-${rowId}`)).toBeInViewport();
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - scrolled)).toBeLessThanOrEqual(2);
});

// The walkthrough on 018ec79a found a phone in the light theme left at the top of the page; the curator lands the same in Dark and in Light.
for (const theme of ['dark', 'light'] as const) {
    test(`lands a phone's opened item at the top in the ${theme} theme, its heading focused`, async ({ page, isMobile }) => {
        test.skip(!isMobile, 'a wide screen shows the item beside the list');
        await page.evaluate((stored) => localStorage.setItem('theme', stored), theme);
        await openInbox(page);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        const row = page.locator('#inbox-list').getByRole('link').first();
        const rowId = (await row.getAttribute('data-row')) ?? '';
        // A full load of the row's URL, as a tap on it makes.
        await row.click();
        await expect(page).toHaveURL(`${curatorOrigin()}/curation/inbox?item=${rowId}#item`);
        await waitForHydration(page);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        // Through the load event too, so a late layout can't take the page back to the header.
        await page.waitForLoadState('load');
        await expect(page.locator('#item-heading')).toBeFocused();
        await expect.poll(() => page.evaluate(() => Math.round(document.getElementById('item')!.getBoundingClientRect().top))).toBe(0);
        expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
        expect((await page.getByRole('link', { name: 'Back to inbox' }).boundingBox())?.y).toBe(0);
    });
}

test('Decide later moves on to the next item too, and the last decision, from the plain inbox URL, shows the empty state', async ({ page, isMobile }) => {
    const { events } = await listEvents(data().root);
    const missing = events.find((event) => event.type === 'missing')!;
    const failed = events.find((event) => event.type === 'processing-failure')!;
    await openInbox(page, missing.id, { landed: true });
    // The active revision holds it, and the page says so.
    await expect(page.getByText('Still live')).toBeVisible();
    await pressWhileHeld(page, page.getByRole('button', { name: 'Decide later', exact: true }));
    await expect(page).toHaveURL(`${curatorOrigin()}/curation/inbox?item=${failed.id}#item`);
    await waitForHydration(page);
    await expect(page.getByRole('heading', { level: 2, name: path.posix.basename(FAILED_SOURCE) })).toBeFocused();
    const missingName = path.posix.basename(missing.derivedFacts.sourcePath);
    await expect(arrival(page)).toHaveText(`Left ${missingName} for later. Nothing in the draft changed.Open ${missingName} again`);
    await arrivedOnTop(page);
    // The last one, from /curation/inbox with no item: a wide screen shows it beside the list, a phone opens its row.
    await openInbox(page);
    if (isMobile) {
        await page.getByRole('list', { name: 'Needs a decision' }).getByRole('link').first().click();
        await waitForHydration(page);
    }
    await expect(page.getByRole('heading', { level: 2, name: path.posix.basename(FAILED_SOURCE) })).toBeVisible();
    await page.getByRole('button', { name: 'Decide later', exact: true }).click();
    // Nothing else needs a decision, so the inbox opens on its empty state and says so.
    await expect(page).toHaveURL(`${curatorOrigin()}/curation/inbox`);
    await waitForHydration(page);
    await expect(page.getByText('Nothing needs a decision right now.')).toBeFocused();
    await expect(answer(page, 'done')).toHaveText(`Left ${path.posix.basename(FAILED_SOURCE)} for later. Nothing in the draft changed.Open ${path.posix.basename(FAILED_SOURCE)} again`);
    // Said once: the focused line says nothing needs a decision.
    await expect(page.getByText('Nothing else needs a decision')).toHaveCount(0);
    await expect(summary(page)).toHaveText(/^0 of \d+ items need a decision/);
    await expect(page.getByRole('link', { name: `Open ${path.posix.basename(FAILED_SOURCE)} again` })).toBeVisible();
    for (const id of [missing.id, failed.id]) expect((await readEvent(data().root, id))?.status).toBe('deferred');
});

/** #118: the replacement item the Confirm test opens, which #17's test below goes on from. */
let replacementId: string | null = null;

test('confirms a replacement from the page into the draft only, and the boundary turns away a replayed Confirm (#118)', async ({ page, request }) => {
    const root = data().root;
    const eventId = await openReplacementItem(data());
    replacementId = eventId;
    const file = path.posix.basename(REPLACED_SOURCE);
    const base = (await readActivePointer(root))?.revisionId ?? null;
    const pinned = async () => (await readAuthoredRecord(root, 'photo', REPLACED))?.assetRevision;
    const confirm = page.getByRole('button', { name: 'Use the new version' });

    // Never confirmed: Confirm is live, in the primary place, and the hint says what Decide later and Confirm each do.
    await openInbox(page, eventId);
    await expect(page.getByRole('heading', { level: 2, name: file })).toBeVisible();
    await expect(confirm).toBeEnabled();
    await expect(page.locator('#primary-unavailable')).toHaveText(REPLACEMENT_HINT.keeps);
    await expectMinTargetSize(confirm);

    // The page's own post, replayed without the session, then from another site with it: the boundary refuses both
    // before the action runs, and nothing is written.
    const sent = await capturePost(page, () => confirm.click());
    const before = { event: await readEvent(root, eventId), pinned: await pinned(), catalog: layers() };
    expect((await replay(request, sent, curatorOrigin())).status()).toBe(401);
    expect((await replay(page.request, sent, 'https://attacker.example')).status()).toBe(403);
    expect({ event: await readEvent(root, eventId), pinned: await pinned(), catalog: layers() }).toEqual(before);

    // Confirmed from the page, by keyboard: the draft takes the new bytes, and nothing public changes.
    await openInbox(page, eventId);
    await pressWhileHeld(page, confirm);
    await expect(answer(page, 'done')).toHaveText(DONE_ANSWER.confirm);
    expect(await pinned()).toBe(REPLACEMENT_REVISION);
    expect(await readEvent(root, eventId)).toMatchObject({ status: 'approved', reviewedBy: 'curator:web' });
    expect(layers()).toEqual(before.catalog);
    expect((await readActivePointer(root))?.revisionId ?? null).toBe(base);
    // The refresh took Confirm away, so its answer holds the focus.
    await expect(confirm).toHaveCount(0);
    await expect(page.locator('[role="status"]:has([data-state="done"])')).toBeFocused();
});

test('says what a replacement\'s draft holds before and after Reopen and Decide later, once it was confirmed (#17)', async ({ page }) => {
    const root = data().root;
    // Confirmed from the page by the test above.
    const eventId = replacementId ?? (await openReplacementItem(data()));
    const earlier = data().revisionOf(REPLACED);
    const file = path.posix.basename(REPLACED_SOURCE);
    const base = (await readActivePointer(root))?.revisionId ?? null;
    const hint = page.locator('#primary-unavailable');
    const pinned = async () => (await readAuthoredRecord(root, 'photo', REPLACED))?.assetRevision;
    // `curation confirm`, as the CLI runs it, for the rounds after the page's first confirm.
    const confirm = async () => {
        const shown = (await readEvent(root, eventId))!;
        expect(await confirmReplacement({ root, eventId, expectedVersion: shown.version, expectedBase: base, actor: 'curator:cli' })).toMatchObject({ ok: true });
    };
    // A photos edit of the record's assetRevision, outside the inbox.
    const edit = async (assetRevision: string) => {
        const record = (await readAuthoredRecord(root, 'photo', REPLACED))!;
        await writeAuthoredRecord({ ...record, assetRevision }, { expectedVersion: record.version, root });
    };
    const reopen = async (message: string) => {
        await openInbox(page, eventId);
        await page.getByRole('button', { name: 'Reopen' }).click();
        await expect(answer(page, 'done')).toHaveText(message);
    };
    /** What Decide later did, on the page it opened: the next item's strip, or the empty state's answer. */
    const decidedLater = async (text: string) => {
        await page.getByRole('button', { name: 'Decide later', exact: true }).click();
        await expect(page).not.toHaveURL(new RegExp(eventId));
        await waitForHydration(page);
        await expect(page.locator('[data-state="done"]').filter({ hasText: `Left ${file} for later.` })).toHaveText(`${text}Open ${file} again`);
    };

    // An item the test above didn't confirm, as when this one runs alone, is confirmed first.
    if ((await readEvent(root, eventId))?.status !== 'approved') await confirm();
    // Confirmed: in the draft only, and nothing on the item offers or recommends Decide later, or a series or description.
    expect(await pinned()).toBe(REPLACEMENT_REVISION);
    await openInbox(page, eventId);
    await expect(page.locator('header').getByText('New version chosen', { exact: true })).toBeVisible();
    await expect(page.locator('#item').getByText('Approved', { exact: true })).toHaveCount(0);
    await expect(page.getByText('The draft uses the new version. What visitors see stays the same until you publish.')).toBeVisible();
    await expect(page.getByText(/^Live on the site/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Use the new version' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Decide later', exact: true })).toHaveCount(0);
    await expect(page.getByText(/choose Decide later|series or description/)).toHaveCount(0);
    await expect(page.getByText('Reopen it to leave the new version out of the draft. Decide later then puts the earlier version back.')).toBeVisible();

    // Reopened: the draft still uses the new version, and the item says before the click that Decide later puts the earlier one back.
    await reopen('Reopened. The draft still uses the new version until you decide.');
    await expect(hint).toHaveText('The draft uses the new version, as you chose earlier. Decide later puts the earlier version back in the draft. Nothing is published until you publish.');
    await decidedLater(`Left ${file} for later. The draft is back on the earlier version of this photograph, and the next publish uses that one.`);
    expect(await pinned()).toBe(earlier);

    // A photos edit puts the new version in the draft with no confirm of this item: Decide later keeps it, and says the next publish uses it.
    await reopen('Reopened.');
    await edit(REPLACEMENT_REVISION);
    await openInbox(page, eventId);
    await expect(hint).toHaveText('The draft already uses the new version, so Decide later keeps it there, and the next publish uses it. Nothing is published until you publish.');
    await decidedLater(`Left ${file} for later. The draft already uses the new version of this photograph, so the next publish uses it too.`);
    expect(await pinned()).toBe(REPLACEMENT_REVISION);

    // Confirmed again from the earlier version, reopened, then the draft moves to a third version: the page knows Decide later
    // would refuse, so it shows it disabled, with the hint, in its own words, as its reason, every time.
    await edit(earlier);
    await reopen('Reopened.');
    await confirm();
    await reopen('Reopened. The draft still uses the new version until you decide.');
    const third = `sha256-${'c'.repeat(64)}`;
    await edit(third);
    const moved = "This photograph's draft moved to another version after you chose the new one, so Decide later can't tell which one to put back. Set its version with photos edit, or dismiss this item.";
    for (let attempt = 0; attempt < 2; attempt += 1) {
        await openInbox(page, eventId);
        await expect(hint).toHaveText(moved);
        const before = await readEvent(root, eventId);
        const later = page.getByRole('button', { name: 'Decide later', exact: true });
        await expect(later).toBeDisabled();
        await expect(later).toHaveAccessibleDescription(moved);
        // Confirm can still work, so it's live, and the hint about Decide later isn't its description.
        await expect(page.getByRole('button', { name: 'Use the new version' })).toBeEnabled();
        await expect(page.getByRole('button', { name: 'Use the new version' })).not.toHaveAccessibleDescription(moved);
        // Said once, and nothing to refresh.
        await expect(page.getByText(moved)).toHaveCount(1);
        await expect(page.getByRole('link', { name: 'Refresh and review again' })).toHaveCount(0);
        expect(await readEvent(root, eventId)).toEqual(before);
        expect(await pinned()).toBe(third);
    }
});

test('binds a missing photograph to the file found at its last path, and the item waits for the watcher (#118)', async ({ page }) => {
    const root = data().root;
    const { missingId, linkedId, path: at } = await openBindItems(data());
    await openInbox(page, missingId);
    await page.getByText('Bind to the file that replaces it').click();
    const form = page.getByRole('form', { name: 'Bind' });
    const linked = form.getByRole('radio', { name: `${at}, the new file at its last path` });
    await expect(linked).toBeChecked();
    const field = form.getByRole('combobox', { name: 'Library path' });
    const bind = form.getByRole('button', { name: 'Bind', exact: true });
    await expectMinTargetSize(form.locator('label:has(input[type="radio"]), button'));
    await expectNoA11yViolations(page, { include: 'form[aria-label="Bind"]' });

    // A typed path outside the library is refused by its field, which takes focus, and nothing is written.
    await field.fill('../outside.jpg');
    await expect(form.getByRole('radio', { name: 'Another file in the library' })).toBeChecked();
    const before = { event: await readEvent(root, missingId), decisions: pendingDecisions() };
    await bind.click();
    const refused = "That isn't a path inside the library. Type it from the library's top folder, such as harbor/landscape.jpg. Nothing was saved.";
    await expect(form.getByText(refused)).toBeVisible();
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(field).toBeFocused();
    expect({ event: await readEvent(root, missingId), decisions: pendingDecisions() }).toEqual(before);

    // The linked file, by keyboard: the answer says it waits for the watcher, never that it's done.
    await linked.check();
    await pressWhileHeld(page, bind);
    await expect(answer(page, 'done')).toHaveText(bindAnswer(at, false));
    await expect(answer(page, 'done')).toHaveAttribute('data-tone', 'change');
    expect(pendingDecisions()).toEqual([expect.objectContaining({ type: 'bind', path: at, photoId: before.event!.photoId, merge: LINKED })]);
    expect(await readEvent(root, missingId)).toMatchObject({ status: 'open', version: before.event!.version + 1 });
    // The refresh: the bind waits, so the item stays open, with nothing more to bind or archive, and the answer holds the focus.
    await expect(page.getByText('Bind waiting', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Bind', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Archive', exact: true })).toHaveCount(0);
    await expect(page.locator('[role="status"]:has([data-state="done"])')).toBeFocused();
    // And the new photograph's item says the bind makes it this one's new version, so it isn't approved meanwhile.
    await openInbox(page, linkedId);
    await expect(page.getByRole('button', { name: 'Approve into draft' })).toBeDisabled();
});

test('archives a missing photograph only with a reason and a second confirm, as a takedown at the next publish, and the boundary turns away a replayed Archive (#118)', async ({ page, request }) => {
    const root = data().root;
    const eventId = await openArchiveItem(data());
    const file = path.posix.basename((await readEvent(root, eventId))!.derivedFacts.sourcePath);
    const series = async () => (await readAuthoredRecord(root, 'series', INBOX_SERIES.published.id))?.photoIds;
    const state = async () => ({ event: await readEvent(root, eventId), series: await series(), decisions: pendingDecisions(), catalog: layers() });
    expect(await series()).toContain(ARCHIVED);
    const before = await state();
    const base = (await readActivePointer(root))?.revisionId ?? null;

    /** Opens Archive, gives it `reason`, and goes to its second step. A reason typed before and not sent is still there, with Archive open. */
    const toSecondStep = async (reason: string, { kept }: { kept: boolean }) => {
        await openInbox(page, eventId);
        const field = page.getByRole('textbox', { name: 'Reason for archiving' });
        if (kept) await expect(field).toHaveValue(reason);
        else {
            await page.getByText('Archive and take it down').click();
            await field.fill(reason);
        }
        await page.getByRole('button', { name: 'Archive', exact: true }).click();
        await expect(page.getByText(archiveQuestion(file))).toBeFocused();
    };

    // It says plainly what it is, and needs a reason before it asks again.
    await openInbox(page, eventId);
    await page.getByText('Archive and take it down').click();
    await expect(page.getByText(ARCHIVE_TAKEDOWN)).toBeVisible();
    const archive = page.getByRole('button', { name: 'Archive', exact: true });
    await archive.click();
    await expect(page.locator('#archive-reason-error')).toHaveText('Archiving needs a reason.');
    // Said in the live region too, since the field may already hold focus.
    await expect(page.getByRole('form', { name: 'Archive' }).locator('xpath=..').getByRole('status')).toHaveText('Archiving needs a reason.');
    await expect(page.getByRole('textbox', { name: 'Reason for archiving' })).toBeFocused();
    await expect(page.getByRole('button', { name: 'Yes, archive it' })).toHaveCount(0);

    // The page's own post, replayed without the session, then from another site with it: refused, and nothing written.
    await toSecondStep('Gone for good: the file was lost.', { kept: false });
    await expectMinTargetSize(page.getByRole('form', { name: 'Archive' }).getByRole('button'));
    await expectNoA11yViolations(page, { include: 'form[aria-label="Archive"]' });
    const sent = await capturePost(page, () => page.getByRole('button', { name: 'Yes, archive it' }).click());
    expect((await replay(request, sent, curatorOrigin())).status()).toBe(401);
    expect((await replay(page.request, sent, 'https://attacker.example')).status()).toBe(403);
    expect(await state()).toEqual(before);

    // Cancel sends nothing, and puts focus back on Archive.
    await toSecondStep('Gone for good: the file was lost.', { kept: true });
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('button', { name: 'Archive', exact: true })).toBeFocused();
    expect(await state()).toEqual(before);

    // Archived, by keyboard: out of the draft's series, with the archive decision waiting for the watcher, and nothing public yet.
    await page.getByRole('button', { name: 'Archive', exact: true }).press('Enter');
    await expect(page.getByText(archiveQuestion(file))).toBeFocused();
    await pressWhileHeld(page, page.getByRole('button', { name: 'Yes, archive it' }));
    await expect(answer(page, 'done')).toContainText(DONE_ANSWER.archive);
    expect(await series()).not.toContain(ARCHIVED);
    expect(await readEvent(root, eventId)).toMatchObject({ status: 'approved', decisions: expect.arrayContaining([expect.objectContaining({ action: 'archive', reason: 'Gone for good: the file was lost.', by: 'curator:web' })]) });
    expect(pendingDecisions()).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'archive', photoId: ARCHIVED })]));
    expect(layers()).toEqual(before.catalog);
    expect((await readActivePointer(root))?.revisionId ?? null).toBe(base);
    await expect(page.locator('header').getByText('Archived', { exact: true })).toBeVisible();
    await expect(page.locator('[role="status"]:has([data-state="done"])')).toBeFocused();
});

/** Every public page and API the approved criterion names, by path, on `web`. */
function publicPaths(): string[] {
    return ['/', '/work', `/work/${INBOX_SERIES.published.slug}`, `/work/${INBOX_SERIES.draft.slug}`, '/gallery', '/api/photos', '/api/catalog/active', '/api/catalog/photos'];
}

async function withRequest<T>(origin: string, run: (request: APIRequestContext) => Promise<T>): Promise<T> {
    const request = await httpRequest.newContext({ baseURL: origin });
    try {
        return await run(request);
    } finally {
        await request.dispose();
    }
}

test('discloses no unpublished photograph on any public page or API, and serves none of its bytes', async () => {
    const secrets = undisclosed(data());
    await withRequest(webOrigin(), async (request) => {
        for (const pathname of publicPaths()) {
            for (const headers of [{}, { RSC: '1' }] as Record<string, string>[]) {
                const response = await request.get(pathname, { headers, maxRedirects: 5 });
                const body = await response.text();
                for (const secret of secrets) expect(body, `${pathname} ${JSON.stringify(headers)} holds ${secret}`).not.toContain(secret);
                // No curator control reaches a public page either.
                expect(body, pathname).not.toContain('Curation inbox');
                expect(body, pathname).not.toContain('/api/curation/');
            }
        }
        for (const photoId of Object.values(FRESH)) {
            const revision = data().revisionOf(photoId);
            const set = `${photoId}/${revision}/${data().catalog.profileId}`;
            for (const pathname of [
                `/media/${set}/w800.webp`,
                `/media/${set}/w1920.avif`,
                `/api/curation/media/${set}/w400.webp`,
                `/api/curation/media/${set}/w800.webp`,
                `/_next/image?url=${encodeURIComponent(`/media/${set}/w800.webp`)}&w=800&q=75`,
                `/assets/photos/${FRESH_SOURCES[photoId]}`,
            ]) {
                const response = await request.get(pathname, { maxRedirects: 0 });
                expect(response.status(), pathname).toBeGreaterThanOrEqual(400);
                expect((await response.body()).length < 200, `${pathname} answered with a body`).toBe(true);
            }
        }
        expect((await request.get(`/assets/photos/${FAILED_SOURCE}`)).status()).toBe(404);
        // Nor does web serve the curator at all.
        for (const pathname of ['/curation', '/curation/inbox']) expect((await request.get(pathname, { maxRedirects: 0 })).status(), pathname).toBe(404);
    });
    // Home serves the published photographs, so the check above isn't passing on an empty site.
    await withRequest(webOrigin(), async (request) => {
        expect(await (await request.get('/')).text()).toContain(PUBLISHED_IDS[0]);
    });
});
