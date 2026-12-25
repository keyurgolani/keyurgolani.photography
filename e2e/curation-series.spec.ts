import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { request as httpRequest, type APIRequestContext, type Page } from '@playwright/test';
import { publish } from '../lib/catalog/publish';
import { createTestCatalog } from '../lib/catalog/testing';
import type { AuthoredPhoto, AuthoredSeries, AuthoredSite } from '../lib/catalog/types';
import { readActivePointer, readAuthoredRecord } from '../lib/catalog/working-layer';
import { writeAuthoredRecord } from '../lib/catalog/working-layer-writer';
import { startCatalogServer, READY_TIMEOUT, type CatalogServer } from './support/catalogServer';
import { signIn, startCuratorServer, type CuratorServer } from './support/curatorServer';
import { expectFocusRingVisible, expectRingNotClipped } from './support/focus';
import { holdNextPost } from './support/holdPost';
import { recordLive } from './support/liveRecord';
import { checkSurface } from './support/surface';
import { waitForHydration } from './support/hydration';
import { expectMinTargetSize } from './support/targets';
import { expect, test } from './support/test';
import { keepWatcherAlive } from './support/watcher';

// #150: the curator's Series screen on #1's projects. Each project's worker builds its own published fixture, two
// published series and two approved photographs in none, then serves it twice from the harness's build: once as the
// curator and once as `web`. The spec makes a series, renames it and writes its statement, answers refresh to a form a
// write overtook, renames the published series and sees that in the draft Preview (2a). Then, by keyboard, it adds a
// photograph to that series, moves it, sets the cover and the opening photograph, adds a chapter, and reorders Work
// (2b), and sees the new order in the draft Preview. `web` shows none of it until a publish, and all of the published
// series' changes once the Publish screen publishes them.

test.describe.configure({ mode: 'serial' });

const HOOK_TIMEOUT = 2 * READY_TIMEOUT + 60_000;
const HARBOR = { id: 'ser_e2e-series-harbor', slug: 'series-harbor', title: 'Series fixture harbor' } as const;
const COAST = { id: 'ser_e2e-series-coast', slug: 'series-coast', title: 'Series fixture coast' } as const;
/** 2b's chapter, typed with the spaces `photos sequence chapter add` trims. */
const CHAPTER = 'Fixture chapter at the harbor mouth';
const RENAMED = { title: 'Series fixture harbor, retitled in the draft', statement: 'A statement written in the curator for the e2e fixture. Not real copy.' } as const;
const NEW = { id: 'ser_night-ferries', title: 'Night ferries', renamed: 'Night ferries, renamed', statement: 'Ferries crossing after dark.\n\nA second paragraph for the fixture. Not real copy.', shortStatement: 'Ferries crossing after dark.' } as const;

interface Fixture {
    root: string;
    library: string;
    /** The fixture's photographs, by index: Harbor holds 0 to 2, Coast 3, and 4 and 5 are approved and in no series. */
    photos: string[];
    cleanup(): void;
}

let fixture: Fixture | undefined;
let curator: CuratorServer | undefined;
let web: CatalogServer | undefined;

test.beforeAll(async () => {
    test.setTimeout(HOOK_TIMEOUT);
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-series-'));
    const root = path.join(temp, 'data');
    const library = path.join(temp, 'library');
    fs.mkdirSync(library);
    const catalog = await createTestCatalog({ root, seed: 150, withAssets: true, photos: 6, series: [{ ...HARBOR, photos: 3 }, { ...COAST, photos: 1 }] });
    const outcome = await publish({ dataRoot: root, actor: 'e2e', reason: 'series fixture', confirmLaunch: true, logger: { log: () => undefined } });
    if (outcome.outcome !== 'PUBLISHED') throw new Error(`The series fixture didn't publish: ${outcome.outcome}: ${outcome.message}`);
    // The watcher's heartbeat, kept fresh, so the Inbox this spec opens shows no watcher warning (#14).
    const watcher = await keepWatcherAlive(root);
    fixture = {
        root,
        library,
        photos: catalog.photos.map((photo) => photo.id),
        cleanup: () => {
            watcher.stop();
            fs.rmSync(temp, { recursive: true, force: true });
        },
    };
    // E2E_CURATION_PORT pins two ports per worker, for a machine that hands out ranges.
    const base = Number(process.env.E2E_CURATION_PORT);
    const pinned = Number.isInteger(base) && base > 0 ? base + 2 * test.info().parallelIndex : undefined;
    curator = await startCuratorServer(root, pinned, { library });
    web = await startCatalogServer(root, pinned === undefined ? undefined : pinned + 1, { library });
});

test.afterAll(async () => {
    test.setTimeout(HOOK_TIMEOUT);
    await curator?.stop();
    await web?.stop();
    fixture?.cleanup();
});

const data = () => {
    if (!fixture) throw new Error('The series fixture was not made');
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

const record = async (id: string) => (await readAuthoredRecord(data().root, 'series', id)) as AuthoredSeries;
const siteRecord = async () => (await readAuthoredRecord(data().root, 'site', 'site')) as AuthoredSite;
/** The answer the last action gave, in the form's polite status region. */
const answer = (page: Page, state: 'done' | 'stale' | 'invalid' | 'busy') => page.getByRole('status').locator(`[data-state="${state}"]`);

async function open(page: Page, pathname: string) {
    await page.goto(`${curatorOrigin()}${pathname}`);
    await waitForHydration(page);
}

async function withRequest<T>(origin: string, run: (request: APIRequestContext) => Promise<T>): Promise<T> {
    const request = await httpRequest.newContext({ baseURL: origin });
    try {
        return await run(request);
    } finally {
        await request.dispose();
    }
}

/** 2b: the answer a section of a series' page, or of the Series screen, gave its last action, in its own status region. */
const answerIn = (page: Page, section: string, state: 'done' | 'stale' | 'invalid' | 'busy') => page.getByRole('region', { name: section }).getByRole('status').locator(`[data-state="${state}"]`);

/** The photo IDs a series page lists, in its order: each entry's link is `photo-<photoId>`. */
const entryOrder = (page: Page) => page.locator('main a[id^="photo-"]').evaluateAll((links) => links.map((link) => link.id.slice('photo-'.length)));

/** Where each title first shows in a page's text, so a test can say which comes first on Work. */
const before = (text: string, first: string, second: string) => text.indexOf(first) >= 0 && text.indexOf(second) > text.indexOf(first);

/** Every public page and API a series' copy could reach, on `web`. */
const PUBLIC_PATHS = ['/', '/work', `/work/${HARBOR.slug}`, `/work/${COAST.slug}`, '/work/night-ferries', '/gallery', '/api/photos', '/api/catalog/active'];

/** Each public path's body, as a document and as an RSC payload. */
async function publicBodies(): Promise<{ pathname: string; status: number; body: string }[]> {
    return withRequest(webOrigin(), async (request) => {
        const bodies: { pathname: string; status: number; body: string }[] = [];
        for (const pathname of PUBLIC_PATHS) {
            for (const headers of [{}, { RSC: '1' }] as Record<string, string>[]) {
                const response = await request.get(pathname, { headers, maxRedirects: 5 });
                bodies.push({ pathname, status: response.status(), body: await response.text() });
            }
        }
        return bodies;
    });
}

// Every curator page needs a session, so each test signs in through the login form first.
test.beforeEach(async ({ page }) => {
    if (!curator) throw new Error('The curator server did not start');
    await signIn(page, curator.origin, curator.passphrase);
});

test('the header leads to Series, which lists the working layer and passes the #1 checks', async ({ page, isMobile }) => {
    await open(page, '/curation/inbox');
    await expect(page.getByRole('region', { name: 'Watcher' })).toHaveCount(0);
    const screens = page.getByRole('navigation', { name: 'Curation' });
    await screens.getByRole('link', { name: 'Series' }).click();
    await expect(page).toHaveURL(`${curatorOrigin()}/curation/series`);
    await waitForHydration(page);
    await expect(screens.getByRole('link', { name: 'Series' })).toHaveAttribute('aria-current', 'page');
    await expect(screens.getByRole('link', { name: 'Inbox' })).not.toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { level: 1, name: 'Series' })).toBeVisible();
    const list = page.getByRole('list', { name: 'Series' });
    await expect(list.getByRole('listitem')).toHaveCount(2);
    await expect(list.getByRole('listitem').first()).toContainText('Published');
    await expect(list.getByRole('listitem').first()).toContainText('3 photographs');
    await expect(list.getByRole('link', { name: HARBOR.title })).toHaveAttribute('href', `/curation/series/${HARBOR.id}`);
    await expect(page.locator('main')).not.toContainText(/ser_/);
    // From the keyboard, as a keyboard user would, so the focus ring shows where focus goes.
    await page.keyboard.press('Tab');
    await checkSurface(page, { controls: [list.getByRole('link'), page.getByLabel('Title', { exact: true }), page.getByLabel(/Web address/), page.getByRole('button', { name: 'Make series' })] });
    // View site shows only where the header has room for it.
    const header = page.locator('header').locator('a:visible, button:visible');
    await expect(header).toHaveCount(isMobile ? 6 : 7);
    await expectMinTargetSize(header);
});

test('makes a series, then renames it and writes its statement, each saved to the draft only', async ({ page }) => {
    const before = await readActivePointer(data().root);
    await open(page, '/curation/series');
    // A refusal by the field, with focus there and the text kept.
    await page.getByLabel('Title', { exact: true }).fill(NEW.title);
    await page.getByLabel(/Web address/).fill('work');
    await page.getByRole('button', { name: 'Make series' }).click();
    await expect(page.getByText('The site keeps /work for its own pages. Choose another web address. Nothing was written.')).toBeVisible();
    await expect(page.getByLabel(/Web address/)).toBeFocused();
    await expect(page.getByLabel(/Web address/)).toHaveAttribute('aria-invalid', 'true');
    await page.getByLabel(/Web address/).fill('');

    // By keyboard, with the button focusable and saying it can't act while the action is out.
    const make = page.getByRole('button', { name: 'Make series' });
    await make.focus();
    const held = await holdNextPost(page, '/curation/series');
    await page.keyboard.press('Enter');
    await held.sent;
    const making = page.getByRole('button', { name: 'Making…' });
    await expect(making).toHaveAttribute('aria-disabled', 'true');
    await expect(making).toBeFocused();
    await held.release();
    await expect(answer(page, 'done')).toHaveText(new RegExp(`^Made ${NEW.title}, a draft\\. Nothing is public until you publish\\.`));
    await expect(page.locator('[role="status"]:has([data-state="done"])')).toBeFocused();
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('');
    const row = page.getByRole('list', { name: 'Series' }).getByRole('listitem').filter({ hasText: NEW.title });
    await expect(row).toContainText('Draft');
    await expect(row).toContainText('No photographs');
    await expect(row).toContainText('Not in Work order');
    expect(await record(NEW.id)).toMatchObject({ version: 1, slug: 'night-ferries', title: NEW.title, visibility: 'draft', photoIds: [] });

    // On to its page from the answer.
    await answer(page, 'done').getByRole('link', { name: `Open ${NEW.title}` }).click();
    await expect(page).toHaveURL(`${curatorOrigin()}/curation/series/${NEW.id}`);
    await waitForHydration(page);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(NEW.title);
    await expect(page.getByRole('navigation', { name: 'Curation' }).getByRole('link', { name: 'Series' })).toHaveAttribute('aria-current', 'page');
    await page.keyboard.press('Tab');
    await checkSurface(page, {
        controls: [page.getByRole('link', { name: 'All series' }), page.getByLabel('Title', { exact: true }), page.getByLabel('Statement', { exact: true }), page.getByLabel('Short statement'), page.getByRole('button', { name: 'Save' })],
    });
    // A choice's target is its whole label, as the Inbox's sequence slots are, and the radio carries the ring.
    await expectMinTargetSize(page.locator('main label:has(input[type="radio"])'));
    for (const radio of await page.getByRole('radio').all()) {
        await expectFocusRingVisible(radio);
        await expectRingNotClipped(radio);
    }

    await page.getByLabel('Title', { exact: true }).fill(NEW.renamed);
    await page.getByLabel('Statement', { exact: true }).fill(NEW.statement);
    await page.getByLabel('Short statement').fill(NEW.shortStatement);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(answer(page, 'done')).toHaveText('Saved to the draft. Nothing is public until you publish.');
    await expect(page.locator('[role="status"]:has([data-state="done"])')).toBeFocused();
    // The refresh after it opens the page on what was stored.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(NEW.renamed);
    await expect(page.locator('input[name="version"]')).toHaveValue('2');
    expect(await record(NEW.id)).toMatchObject({ version: 2, title: NEW.renamed, statement: NEW.statement, shortStatement: NEW.shortStatement, visibility: 'draft', photoIds: [], slug: 'night-ferries' });
    // Nothing published: the active revision is the one the fixture made.
    expect(await readActivePointer(data().root)).toEqual(before);
});

test('answers refresh to a form a write overtook, and writes nothing', async ({ page }) => {
    await open(page, `/curation/series/${HARBOR.id}`);
    // `photos edit` saves it while the page is open.
    const shown = await record(HARBOR.id);
    await writeAuthoredRecord({ ...shown, shortStatement: 'Saved from the command line while the page was open.' }, { expectedVersion: shown.version, root: data().root });
    const overtaken = await record(HARBOR.id);
    await page.getByLabel('Title', { exact: true }).fill('A title that never lands');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(answer(page, 'stale')).toContainText('This series changed since the page loaded, so nothing was written.');
    await expect(page.locator('[role="status"]:has([data-state="stale"])')).toBeFocused();
    expect(await record(HARBOR.id)).toEqual(overtaken);
    await answer(page, 'stale').getByRole('link', { name: 'Refresh' }).click();
    await waitForHydration(page);
    await expect(page.getByLabel('Short statement')).toHaveValue('Saved from the command line while the page was open.');
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue(HARBOR.title);
    // What was typed isn't lost to the refresh: it's offered above its field, and one press puts it back there.
    const typed = page.getByRole('group', { name: 'The title typed before the series changed' });
    await expect(typed).toContainText('A title that never lands');
    await page.keyboard.press('Tab');
    await checkSurface(page, { controls: [typed.getByRole('button')] });
    await typed.getByRole('button', { name: /^Use these words\s*: title$/ }).click();
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('A title that never lands');
    await expect(page.getByLabel('Title', { exact: true })).toBeFocused();
    await expect(typed).toHaveCount(0);
    expect(await record(HARBOR.id)).toEqual(overtaken);
});

test('renames the published series and writes its statement, and the draft Preview shows both', async ({ page }) => {
    await open(page, `/curation/series/${HARBOR.id}`);
    await page.getByLabel('Title', { exact: true }).fill(RENAMED.title);
    await page.getByLabel('Statement', { exact: true }).fill(RENAMED.statement);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(answer(page, 'done')).toHaveText('Saved to the draft. Nothing is public until you publish.');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(RENAMED.title);

    // /curation/preview opens the draft as it compiles now.
    await page.goto(`${curatorOrigin()}/curation/preview`);
    await expect(page).toHaveURL(new RegExp(`^${curatorOrigin()}/curation/preview/rev_[0-9a-f]{64}$`));
    const draft = new URL(page.url()).pathname.split('/').at(-1);
    await page.goto(`${curatorOrigin()}/curation/preview/${draft}/site/work/${HARBOR.slug}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(RENAMED.title);
    await expect(page.getByText(RENAMED.statement)).toBeVisible();
    await page.goto(`${curatorOrigin()}/curation/preview/${draft}/site/work`);
    await expect(page.locator('main')).toContainText(RENAMED.title);
    // The new series is a draft with no photographs and no place in Work order, so the draft site doesn't show it either.
    await expect(page.locator('main')).not.toContainText(NEW.title);
});

test('orders the published series by keyboard: adds a photograph, moves it, sets the cover and opening photograph, and adds a chapter', async ({ page }) => {
    const live = await readActivePointer(data().root);
    const [first, second, third, , added] = data().photos;
    await open(page, `/curation/series/${HARBOR.id}`);
    const sequence = page.getByRole('list', { name: 'Photographs in order' });
    await expect(sequence.getByRole('listitem')).toHaveCount(3);
    await expect(sequence.getByRole('listitem').first()).toContainText('1. fixture-0001.jpg');
    await expect(sequence.getByRole('listitem').first()).toContainText('Cover');
    // The curator-only route's thumbnail, never the original.
    await expect(sequence.locator('img').first()).toHaveAttribute('src', /^\/api\/curation\/media\/.+\/w400\.webp$/);
    await expect(page.locator('main')).not.toContainText(/\b(?:ph|ser|ch)_/);
    const add = page.getByRole('form', { name: 'Add a photograph' });
    await page.keyboard.press('Tab');
    await checkSurface(page, { controls: [sequence.getByRole('button'), add.getByLabel('Photograph'), add.getByLabel('Position'), add.getByRole('button', { name: 'Add' })] });

    // Add the approved photograph in no series, at the end, from the keyboard.
    await add.getByLabel('Photograph').selectOption({ label: 'fixture-0005.jpg' });
    await add.getByRole('button', { name: 'Add' }).focus();
    await page.keyboard.press('Enter');
    await expect(answerIn(page, 'Sequence', 'done')).toHaveText(/^Added fixture-0005\.jpg at position 4 of 4\. Nothing is public until you publish\./);
    await expect(sequence.getByRole('listitem')).toHaveCount(4);
    await expect(page.locator('[role="status"]:has([data-state="done"])')).toBeFocused();
    expect((await record(HARBOR.id)).photoIds).toEqual([first, second, third, added]);

    // Move it up twice: focus stays on its Move up, on its new row, so the second press moves it on. Its name carries its place, so it's found by its row.
    await expect(sequence.getByRole('button', { name: 'Move up: 4. fixture-0005.jpg' })).toBeVisible();
    const up = sequence.locator(`[data-photo="${added}"] [data-control="up"]`);
    await up.focus();
    await page.keyboard.press('Enter');
    await expect(sequence.getByRole('listitem').nth(2)).toContainText('3. fixture-0005.jpg');
    await expect(up).toBeFocused();
    await page.keyboard.press('Space');
    await expect(sequence.getByRole('listitem').nth(1)).toContainText('2. fixture-0005.jpg');
    await expect(answerIn(page, 'Sequence', 'done')).toHaveText(/^Moved fixture-0005\.jpg to position 2 of 4\./);
    await expect(up).toBeFocused();
    await expect(up).toHaveAccessibleName('Move up: 2. fixture-0005.jpg');
    await expectFocusRingVisible(up);
    expect((await record(HARBOR.id)).photoIds).toEqual([first, added, second, third]);

    // The cover, with a focal point typed as two percentages.
    const cover = page.getByRole('form', { name: 'Cover' });
    await cover.getByLabel('Cover photograph').selectOption({ label: '2. fixture-0005.jpg' });
    await cover.getByRole('radio', { name: 'At the point below' }).check();
    await cover.getByLabel('Across, %').fill('30');
    await cover.getByLabel('Down, %').fill('60');
    await cover.getByRole('button', { name: 'Set cover' }).click();
    await expect(answerIn(page, 'Cover and opening photograph', 'done')).toHaveText(/^fixture-0005\.jpg is the cover now, with its focal point 30% across and 60% down\. Nothing is public until you publish\./);
    expect((await record(HARBOR.id)).cover).toEqual({ photoId: added, focalPoint: { x: 0.3, y: 0.6 } });

    // The opening photograph.
    const opening = page.getByRole('form', { name: 'Opening photograph' });
    await opening.getByLabel('Opening photograph').selectOption({ label: '3. fixture-0002.jpg' });
    await opening.getByRole('button', { name: 'Set opening photograph' }).click();
    await expect(answerIn(page, 'Cover and opening photograph', 'done')).toHaveText(/^fixture-0002\.jpg is the opening photograph now\./);
    expect((await record(HARBOR.id)).openingPhotoId).toBe(second);

    // A chapter, its title cleaned as the CLI cleans it.
    const chapter = page.getByRole('form', { name: 'Add a chapter' });
    await chapter.getByLabel('Chapter title').fill(`  ${CHAPTER}  `);
    await chapter.getByLabel('Starts at').selectOption({ label: '2. fixture-0005.jpg' });
    await chapter.getByRole('button', { name: 'Add chapter' }).click();
    await expect(answerIn(page, 'Chapters', 'done')).toHaveText(new RegExp(`^Added the chapter ${CHAPTER}, starting at fixture-0005\\.jpg\\.`));
    await expect(page.getByRole('list', { name: 'Chapters' })).toContainText(CHAPTER);
    await expect(sequence.getByRole('listitem').nth(1)).toContainText(`Starts the chapter ${CHAPTER}`);
    expect((await record(HARBOR.id)).chapters).toEqual([{ id: expect.stringMatching(/^ch_/), title: CHAPTER, startPhotoId: added }]);
    await page.keyboard.press('Tab');
    await checkSurface(page, { controls: [cover.getByRole('button'), opening.getByRole('button'), page.getByRole('list', { name: 'Chapters' }).getByRole('button'), chapter.getByRole('button')] });
    // Nothing published: the active revision is the one the fixture made.
    expect(await readActivePointer(data().root)).toEqual(live);
});

test('says what a move did at the screen edge, sends a press in another section after it, and puts both back', async ({ page }) => {
    const start = await record(HARBOR.id);
    const [, , third] = data().photos;
    await page.setViewportSize({ width: page.viewportSize()!.width, height: 560 });
    await open(page, `/curation/series/${HARBOR.id}`);
    const sequence = page.getByRole('list', { name: 'Photographs in order' });
    const up = sequence.locator(`[data-photo="${third}"] [data-control="up"]`);
    // The move is held on its way while the cover is set, so without a wait the cover would go with the version before it.
    const held = await holdNextPost(page, `/curation/series/${HARBOR.id}`);
    await up.focus();
    await page.keyboard.press('Enter');
    await held.sent;
    // It shows at its new place at once.
    await expect(up).toHaveAccessibleName('Move up: 3. fixture-0003.jpg');
    const cover = page.getByRole('form', { name: 'Cover' });
    await cover.getByLabel('Cover photograph').selectOption({ label: '1. fixture-0001.jpg' });
    await cover.getByRole('button', { name: 'Set cover' }).click();
    await held.release();
    await expect(answerIn(page, 'Cover and opening photograph', 'done')).toHaveText(/^fixture-0001\.jpg is the cover now/);
    expect(await record(HARBOR.id)).toMatchObject({ cover: { photoId: start.photoIds[0] }, photoIds: [start.photoIds[0], start.photoIds[1], third, start.photoIds[2]] });
    await page.getByRole('button', { name: 'Put it back: fixture-0005.jpg was the cover before, with a focal point of its own' }).click();
    await expect(answerIn(page, 'Cover and opening photograph', 'done')).toHaveText(/^fixture-0005\.jpg is the cover now/);
    await page.getByRole('button', { name: 'Put it back: fixture-0003.jpg was at position 4 before' }).click();
    const said = answerIn(page, 'Sequence', 'done');
    await expect(said).toHaveText(/^Put fixture-0003\.jpg back at position 4 of 4\./);
    // Four writes later, all the owner set is as it was, the focal point and the chapter's own ID with it.
    const { cover: startCover, openingPhotoId, chapters, photoIds } = start;
    expect(await record(HARBOR.id)).toMatchObject({ version: start.version + 4, cover: startCover, openingPhotoId, chapters, photoIds });

    // The list runs past the screen, and what a press did is on it all the same, clear of the row.
    const down = sequence.locator(`[data-photo="${start.photoIds[0]}"] [data-control="down"]`);
    await down.focus();
    await page.keyboard.press('Enter');
    await expect(said).toHaveText(/^Moved fixture-0001\.jpg to position 2 of 4\./);
    await expect(said).toBeInViewport({ ratio: 1 });
    await expect(down).toBeFocused();
    await expect(down).toBeInViewport({ ratio: 1 });
    expect((await down.boundingBox())!.y + (await down.boundingBox())!.height).toBeLessThanOrEqual((await said.boundingBox())!.y);
    await said.getByRole('button', { name: /^Put it back: / }).click();
    await expect(said).toHaveText(/^Put fixture-0001\.jpg back at position 1 of 4\./);
    await expect(said).toBeInViewport({ ratio: 1 });
    expect((await record(HARBOR.id)).photoIds).toEqual(start.photoIds);
});

for (const [where, height] of [['the page scrolls', 560], ['there is nothing to scroll', 4000]] as const) {
    test(`moves one photograph on with presses in one spot, where ${where}`, async ({ page }) => {
        const start = await record(HARBOR.id);
        const last = start.photoIds.at(-1)!;
        // On a phone a row with notes is taller, so where the page can't scroll the next press may land beside a button and do nothing.
        await page.setViewportSize({ width: height === 560 ? page.viewportSize()!.width : 1280, height });
        await open(page, `/curation/series/${HARBOR.id}`);
        const up = page.getByRole('list', { name: 'Photographs in order' }).locator(`[data-photo="${last}"] [data-control="up"]`);
        await up.evaluate((button) => button.scrollIntoView({ block: 'center' }));
        const box = (await up.boundingBox())!;
        // A hand that stays where it is, each press as soon as the last one shows.
        for (let place = start.photoIds.length - 1; place > 0; place -= 1) {
            await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
            await expect(up).toHaveAccessibleName(new RegExp(`^Move up: ${place}\\. `));
            if (height === 560) expect(Math.abs((await up.boundingBox())!.y - box.y)).toBeLessThanOrEqual(1);
        }
        const said = answerIn(page, 'Sequence', 'done');
        await expect(said).toHaveText(/ to position 1 of 4\./);
        await expect.poll(async () => (await record(HARBOR.id)).photoIds[0]).toBe(last);
        await said.getByRole('button', { name: /^Put it back: / }).click();
        await expect(said).toHaveText(/ back at position 4 of 4\./);
        expect((await record(HARBOR.id)).photoIds).toEqual(start.photoIds);
    });
}

test('sends a photograph to a position from its number by keyboard, and puts it back', async ({ page }) => {
    const start = await record(HARBOR.id);
    await open(page, `/curation/series/${HARBOR.id}`);
    const sequence = page.getByRole('list', { name: 'Photographs in order' });
    const last = sequence.locator(`[data-photo="${start.photoIds[3]}"]`);
    const number = last.locator('[data-control="place"]');
    await expect(number).toHaveAccessibleName('4. fixture-0003.jpg: move to a position');
    await number.focus();
    await page.keyboard.press('Enter');
    const form = page.getByRole('form', { name: 'Move 4. fixture-0003.jpg to a position' });
    await expect(form.getByLabel('Move to position')).toBeFocused();
    await checkSurface(page, { controls: [form.getByRole('button'), form.getByRole('spinbutton')] });
    // The place it has is selected, so typing replaces it.
    await page.keyboard.type('9');
    await page.keyboard.press('Enter');
    await expect(form.getByText('Type a position from 1 to 4.')).toBeVisible();
    await form.getByLabel('Move to position').fill('1');
    await page.keyboard.press('Enter');
    await expect(answerIn(page, 'Sequence', 'done')).toHaveText(/^Moved fixture-0003\.jpg to position 1 of 4\./);
    await expect(number).toBeFocused();
    await expect(number).toHaveAccessibleName('1. fixture-0003.jpg: move to a position');
    await expect(number).toBeInViewport({ ratio: 1 });
    await page.getByRole('button', { name: 'Put it back: fixture-0003.jpg was at position 4 before' }).click();
    await expect(answerIn(page, 'Sequence', 'done')).toHaveText(/^Put fixture-0003\.jpg back at position 4 of 4\./);
    expect((await record(HARBOR.id)).photoIds).toEqual(start.photoIds);
});

test('changes a placed photograph\'s words in its row, keeps them through a reload, and puts them back', async ({ page }) => {
    const [first] = data().photos;
    const photo = async () => (await readAuthoredRecord(data().root, 'photo', first)) as AuthoredPhoto;
    const start = await photo();
    await open(page, `/curation/series/${HARBOR.id}`);
    const row = page.locator(`[data-photo="${first}"]`);
    const name = row.locator('[data-control="name"]');
    await name.focus();
    await page.keyboard.press('Enter');
    await expect(name).toHaveAttribute('aria-expanded', 'true');
    const title = row.getByRole('textbox', { name: /^Title: / });
    await title.fill('A fixture title');
    // The page is left before it's saved, and what was typed is there again.
    await page.reload();
    await waitForHydration(page);
    await expect(row).toContainText('Words not saved yet');
    await name.click();
    await expect(title).toHaveValue('A fixture title');
    await row.getByRole('textbox', { name: /^Caption: / }).fill('A fixture caption. Not real copy.');
    await row.getByRole('textbox', { name: /^Location: / }).fill('A fixture place');
    await page.keyboard.press('Tab');
    await checkSurface(page, { controls: [row.getByRole('button'), row.getByRole('textbox')] });
    await row.getByRole('button', { name: /^Save words/ }).click();
    await expect(answerIn(page, 'Sequence', 'done')).toHaveText(/^Saved the words of A fixture title to the draft\. Nothing is public until you publish\./);
    await expect(name).toBeFocused();
    await expect(name).toHaveText('A fixture title');
    await expect(row).not.toContainText('Words not saved yet');
    expect(await photo()).toMatchObject({ version: start.version + 1, title: 'A fixture title', caption: 'A fixture caption. Not real copy.', location: 'A fixture place', alt: start.alt });
    await page.getByRole('button', { name: 'Put it back: A fixture title had other words before' }).click();
    await expect(answerIn(page, 'Sequence', 'done')).toHaveText(/^Put the words of .+ back as they were\./);
    const { version, ...after } = await photo();
    const { version: was, ...before } = start;
    expect(version).toBe(was + 2);
    expect(after).toEqual(before);
});

test('describes the photographs without a description one after another, and loses nothing typed to a reload, Skip, a lost answer or a second tab (round five)', async ({ page, context }) => {
    const { root } = data();
    const photo = async (id: string) => (await readAuthoredRecord(root, 'photo', id)) as AuthoredPhoto;
    const held = (await record(HARBOR.id)).photoIds.slice(0, 2);
    const start = await Promise.all(held.map(photo));
    for (const one of start) await writeAuthoredRecord({ ...one, alt: null }, { expectedVersion: one.version, root });
    const [first, second] = held;

    await open(page, `/curation/series/${HARBOR.id}`);
    await expect(page.locator(`[data-photo="${first}"]`)).toContainText('No description');
    const heard = await recordLive(page, '[data-page-announcer], [data-view-announcer]');
    await page.getByRole('link', { name: 'Describe the 2 without a description' }).click();
    await expect(page).toHaveURL(`${curatorOrigin()}/curation/series/${HARBOR.id}?describe=1`);
    const form = page.getByRole('form', { name: /^Words of / });
    const description = form.getByRole('textbox', { name: /^Description: / });
    await expect(page.getByText('1 of 2', { exact: true })).toBeVisible();
    await expect(description).toBeFocused();
    await expect(description).toBeInViewport();
    // The same address but for its query, and still said, once (#266).
    await expect.poll(heard).toEqual(['Descriptions']);
    await form.locator('summary').click();
    await page.keyboard.press('Tab');
    await checkSurface(page, { controls: [form.getByRole('button'), form.getByRole('textbox')] });
    // Chromium gives a summary no role, so the names check above can't read its own words.
    await expectMinTargetSize(form.locator('summary'));
    await expectFocusRingVisible(form.locator('summary'));
    await expectRingNotClipped(form.locator('summary'));

    // Skipped half written, and read again: it's there once this one comes round.
    await description.fill('Half a sentence.');
    await form.getByRole('button', { name: /^Skip: / }).click();
    await expect(page).toHaveURL(new RegExp(`\\?describe=${second}$`));
    await expect(description).toHaveValue('');
    await description.fill('A second fixture description.');
    await page.reload();
    await waitForHydration(page);
    await expect(description).toHaveValue('A second fixture description.');
    // A save the server made, whose answer never came, is written once.
    await page.route('**/curation/series/**', async (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        await route.fetch();
        await route.abort();
    });
    await form.getByRole('button', { name: /^Save and next: / }).click();
    await expect.poll(async () => (await photo(second)).alt).toMatchObject({ kind: 'described', text: 'A second fixture description.' });
    await expect(form.getByRole('button', { name: /^Save and next: / })).toBeVisible();
    await expect(description).toHaveValue('A second fixture description.');
    await page.unroute('**/curation/series/**');
    const written = (await photo(second)).version;
    await page.reload();
    await waitForHydration(page);
    await expect(description).toHaveValue('A second fixture description.');
    await form.getByRole('button', { name: /^Save and next: / }).click();
    await expect(page.getByRole('heading', { name: '1 still has no description' })).toBeFocused();
    expect((await photo(second)).version).toBe(written);

    // A second tab describes the first meanwhile: this one writes over nothing, and offers what was typed here.
    await page.getByRole('button', { name: 'Describe the one without a description' }).click();
    await expect(description).toHaveValue('Half a sentence.');
    const other = await context.newPage();
    await open(other, `/curation/series/${HARBOR.id}?describe=1`);
    const theirs = other.getByRole('textbox', { name: /^Description: / });
    await expect(theirs).toHaveValue('');
    await theirs.fill('Written in the other tab.');
    await other.getByRole('button', { name: /^Save and next: / }).click();
    await expect(other.getByRole('heading', { name: 'No photograph here is waiting for a description' })).toBeFocused();
    await other.close();
    await form.getByRole('button', { name: /^Save and next: / }).click();
    await page.getByRole('link', { name: 'Refresh' }).click();
    await expect(description).toHaveValue('Written in the other tab.');
    await form.getByRole('button', { name: /^Use these words/ }).click();
    await expect(description).toHaveValue('Half a sentence.');
    await form.getByRole('button', { name: /^Save and next: / }).click();
    await expect(page.getByRole('heading', { name: 'No photograph here is waiting for a description' })).toBeFocused();
    expect((await photo(first)).alt).toMatchObject({ kind: 'described', text: 'Half a sentence.' });

    // Back leaves the view, whatever it went through.
    await page.goBack();
    await expect(page.getByRole('heading', { level: 1, name: RENAMED.title })).toBeVisible();
    for (const one of start) await writeAuthoredRecord({ ...one, version: (await photo(one.id)).version }, { expectedVersion: (await photo(one.id)).version, root });
});

test('reorders Work from the Series screen by keyboard, and the draft Preview shows the new order', async ({ page }) => {
    const [first, second, third, , added] = data().photos;
    await open(page, '/curation/series');
    const work = page.getByRole('list', { name: 'Work order' });
    await expect(work.getByRole('listitem')).toHaveText([new RegExp(`^1\\. ${RENAMED.title}`), new RegExp(`^2\\. ${COAST.title}`)]);
    await page.keyboard.press('Tab');
    await checkSurface(page, { controls: [work.getByRole('button'), page.getByRole('button', { name: 'Save featured' })] });
    const up = work.locator(`[data-series="${COAST.id}"] [data-control="up"]`);
    await expect(up).toHaveAccessibleName(`Move up: 2. ${COAST.title}`);
    await up.focus();
    await page.keyboard.press('Enter');
    await expect(answerIn(page, 'Work order', 'done')).toHaveText(new RegExp(`^Moved ${COAST.title} to place 1 of 2 in Work order\\. Nothing is public until you publish\\.`));
    await expect(work.getByRole('listitem').first()).toContainText(COAST.title);
    await expect(up).toBeFocused();
    await expect(up).toHaveAttribute('aria-disabled', 'true');
    expect((await siteRecord()).seriesOrder).toEqual([COAST.id, HARBOR.id]);

    await page.goto(`${curatorOrigin()}/curation/preview`);
    await expect(page).toHaveURL(new RegExp(`^${curatorOrigin()}/curation/preview/rev_[0-9a-f]{64}$`));
    const draft = new URL(page.url()).pathname.split('/').at(-1);
    await page.goto(`${curatorOrigin()}/curation/preview/${draft}/site/work`);
    expect(before(await page.locator('main').innerText(), COAST.title, RENAMED.title)).toBe(true);
    await page.goto(`${curatorOrigin()}/curation/preview/${draft}/site/work/${HARBOR.slug}`);
    await expect.poll(() => entryOrder(page)).toEqual([first, added, second, third]);
    await expect(page.getByRole('heading', { level: 3, name: CHAPTER })).toBeVisible();
});

test('shows visitors none of it until a publish, and the published series\' change once the Publish screen publishes', async ({ page }) => {
    for (const { pathname, body } of await publicBodies()) {
        for (const secret of [NEW.title, NEW.renamed, NEW.shortStatement, RENAMED.title, RENAMED.statement, CHAPTER]) expect(body, `${pathname} holds ${secret}`).not.toContain(secret);
        // 2b's added photograph is in no published series yet.
        expect(body, pathname).not.toContain(data().photos[4]);
        // No curator control reaches a public page either.
        expect(body, pathname).not.toContain('/curation/series');
    }
    await withRequest(webOrigin(), async (request) => {
        expect((await request.get('/work/night-ferries')).status()).toBe(404);
        // Nor does web serve the curator at all.
        for (const pathname of ['/curation/series', `/curation/series/${HARBOR.id}`]) expect((await request.get(pathname, { maxRedirects: 0 })).status(), pathname).toBe(404);
        // The published title is still what visitors get, and the published Work order.
        expect(await (await request.get(`/work/${HARBOR.slug}`)).text()).toContain(HARBOR.title);
        expect(before(await (await request.get('/work')).text(), HARBOR.title, COAST.title)).toBe(true);
    });

    await open(page, '/curation/publish');
    const bar = page.locator('main form[data-sticky-bar]');
    await bar.locator('button[value="validate"]').click();
    await expect(page.locator('#result-heading')).toHaveText('Ready to publish');
    await bar.locator('button[value="publish"]').click();
    await expect(page.locator('#result-heading')).toHaveText(/^Revision \d+ is live$/, { timeout: 20_000 });

    await withRequest(webOrigin(), async (request) => {
        const harbor = await (await request.get(`/work/${HARBOR.slug}`)).text();
        expect(harbor).toContain(RENAMED.title);
        expect(harbor).toContain(RENAMED.statement);
        // 2b: the photograph added, the chapter, and the new Work order.
        expect(harbor).toContain(`id="photo-${data().photos[4]}"`);
        expect(harbor).toContain(CHAPTER);
        expect(before(await (await request.get('/work')).text(), COAST.title, RENAMED.title)).toBe(true);
        // The new series is still a draft, so the publish took it nowhere.
        expect((await request.get('/work/night-ferries')).status()).toBe(404);
        expect(await (await request.get('/work')).text()).not.toContain(NEW.renamed);
    });
});

test('deletes a series only once it holds no photographs, and Publish then takes a public one off the site', async ({ page, context }) => {
    // Coast holds one photograph, so its page says why not.
    await open(page, `/curation/series/${COAST.id}`);
    const section = page.getByRole('region', { name: 'Delete this series' });
    await expect(section).toContainText("It holds 1 photograph, so it can't be deleted.");
    await expect(section.getByRole('button')).toHaveCount(0);
    await page.getByRole('list', { name: 'Photographs in order' }).getByRole('button', { name: /^Remove/ }).click();
    await expect.poll(async () => (await record(COAST.id)).photoIds).toEqual([]);

    // Asked once, by keyboard, and Cancel goes back to its button.
    const open1 = section.getByRole('button', { name: 'Delete series' });
    await open1.focus();
    await page.keyboard.press('Enter');
    const question = section.getByRole('group', { name: new RegExp(`^Delete the series ${COAST.title}\\?`) });
    await expect(question).toContainText(`Visitors go on seeing it until you publish. Then its page, /work/${COAST.slug}, is gone.`);
    await checkSurface(page, { controls: [question.getByRole('button')] });
    await question.getByRole('button', { name: 'Cancel' }).click();
    await expect(open1).toBeFocused();

    // Another tab adds a photograph meanwhile: nothing is deleted, and it says why.
    const empty = await record(COAST.id);
    await open1.click();
    await writeAuthoredRecord({ ...empty, photoIds: [data().photos[5]] } as never, { expectedVersion: empty.version, root: data().root });
    await question.getByRole('button', { name: 'Yes, delete it' }).click();
    await expect(answerIn(page, 'Delete this series', 'stale')).toContainText("This series holds 1 photograph now, so it wasn't deleted. Nothing was written. Refresh to see it.");
    expect((await record(COAST.id)).visibility).toBe('published');
    const again = await record(COAST.id);
    await writeAuthoredRecord({ ...again, photoIds: [] } as never, { expectedVersion: again.version, root: data().root });

    const work = (await siteRecord()).seriesOrder;
    expect(work).toContain(COAST.id);
    // A second tab holds words nobody saved.
    const other = await context.newPage();
    await open(other, `/curation/series/${COAST.id}`);
    await other.getByLabel('Short statement').fill('Typed in the other tab.');

    await open(page, `/curation/series/${COAST.id}`);
    await open1.click();
    await question.getByRole('button', { name: 'Yes, delete it' }).click();
    const gone = page.getByRole('heading', { level: 1, name: `${COAST.title} was deleted` });
    await expect(gone).toBeFocused();
    await expect(page.getByRole('main')).toContainText('It leaves the site when you publish. Until then visitors still see it. No photograph was deleted.');
    expect((await siteRecord()).seriesOrder).toEqual([HARBOR.id]);
    await other.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(answer(other, 'stale')).toContainText('This series was deleted, so nothing was written.');
    await answer(other, 'stale').getByRole('link', { name: 'Refresh' }).click();
    await expect(other.getByRole('group', { name: 'The short statement typed here and not saved' })).toContainText('Typed in the other tab.');
    await other.close();

    // Put back, it's in its place again, and the page that follows says so where the button was read.
    const putBack = page.getByRole('button', { name: 'Put it back' });
    await open(page, `/curation/series/${COAST.id}`);
    await checkSurface(page, { controls: [putBack] });
    await putBack.click();
    await expect(page.getByText(`${COAST.title} is back in the draft, on Work. Nothing is public until you publish.`)).toBeFocused();
    expect((await siteRecord()).seriesOrder).toEqual(work);
    expect((await record(COAST.id)).visibility).toBe('published');
    const deleteIt = async () => {
        await open(page, `/curation/series/${COAST.id}`);
        await open1.click();
        await question.getByRole('button', { name: 'Yes, delete it' }).click();
        await expect(gone).toBeFocused();
    };
    await deleteIt();
    // And from its row on Publish.
    await open(page, '/curation/publish');
    await page.getByRole('button', { name: new RegExp(`^Put it back\\s*: ${COAST.title}$`) }).click();
    await expect(page.locator('#reverted-notice')).toContainText(`${COAST.title} is back in the draft, on Work.`);
    await expect(page.locator('#reverted-notice')).toBeFocused();
    expect((await siteRecord()).seriesOrder).toEqual(work);
    await deleteIt();

    await page.getByRole('link', { name: 'All series' }).click();
    const list = page.getByRole('list', { name: 'Series', exact: true });
    await expect(list.getByRole('listitem').filter({ hasText: RENAMED.title })).toHaveCount(1);
    await expect(list.getByRole('listitem').filter({ hasText: COAST.title })).toHaveCount(0);

    // Visitors keep it until Publish, which says so in plain words.
    await withRequest(webOrigin(), async (request) => expect((await request.get(`/work/${COAST.slug}`)).status()).toBe(200));
    await open(page, '/curation/publish');
    await expect(page.getByText(`You deleted ${COAST.title}, so it leaves the site`)).toBeVisible();
    const bar = page.locator('main form[data-sticky-bar]');
    await bar.locator('button[value="validate"]').click();
    await expect(page.locator('#result-heading')).toHaveText('Ready to publish');
    await bar.locator('button[value="publish"]').click();
    await expect(page.locator('#result-heading')).toHaveText(/^Revision \d+ is live$/, { timeout: 20_000 });
    await withRequest(webOrigin(), async (request) => {
        expect((await request.get(`/work/${COAST.slug}`)).status()).toBe(404);
        expect(await (await request.get('/work')).text()).not.toContain(COAST.title);
    });
    await open(page, `/curation/series/${COAST.id}`);
    await expect(page.getByRole('main')).toContainText("It's gone from the draft and the site.");
    await expect(putBack).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Open History' })).toBeVisible();
});

test("a series that isn't there keeps the curator's header and leads back to the list", async ({ page }) => {
    const response = await page.goto(`${curatorOrigin()}/curation/series/ser_gone`);
    // The page's own answer to a signed-in curator. Without a session it is the site's 404 (requireCurator).
    expect(response?.status()).toBe(200);
    await waitForHydration(page);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText("That series isn't here");
    await expect(page.getByRole('navigation', { name: 'Curation' })).toBeVisible();
    await page.getByRole('link', { name: 'All series' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Series' })).toBeVisible();
});
