import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import sharp from 'sharp';
import { makeCuratorSecrets, type TestCuratorSecrets } from '../../test/helpers/curatorSecrets';
import { retryOnAddrInUse } from '../../test/helpers/ports';
import { HOME_OPENING, HOME_ORDER, HOME_PHOTO_IDS, HOME_SERIES } from '../support/catalog-home';
import { authoredRecordDir, readAuthoredRecord } from '../../lib/catalog/working-layer';
import { writeAuthoredRecord } from '../../lib/catalog/working-layer-writer';
import { watcherStatusFile } from '../../lib/identity/heartbeat';
import { createInboxFixture, INBOX_SERIES, openInboxItems, type InboxFixture } from '../support/curation-inbox';
import { failImage } from '../support/failImage';
import { publishHomeFixture } from '../support/homeFixture';
import { compare, completeHiddenSegments, failures, readPaint, walk, type Allowance, type Comparison, type Walk } from './computed';
import { INBOX_HYDRATION_TIMEOUT, waitForInboxForms } from '../../test/helpers/inboxReady';

// Dark is the site as the base has it, exactly. This loads the same page states from two builds, the base
// (PARITY_BASE_DIR) and the head, on the same fixtures, a dark device and reduced motion. The base was `next` before
// the five themes (be35250a) until v2.1.0, whose three rounds of polish changed Dark on purpose, page by page, with the
// owner's yes to each, as the fourth and fifth rounds (#310, #316) did after it. It's `next` with all five in now, so the gate holds Dark
// to the polished site, and no departure is named against it.
//
// The gate is computed style (the lead's ruling, 2026-10-29; spec §10; test/helpers/parityWalk.ts). The base doesn't render
// the same pixels twice: its own photographs, the intro's ripples and a focus ring's edge differ from one load to the
// next, so a pixel gate flakes on the base itself. What Dark is made of can be compared exactly instead:
// 1. Tokens: every custom property the base resolves on :root and body must resolve the same in the head's Dark. New
//    tokens are allowed, and listed.
// 2. Elements: every element under body (and in the curator's preview frame), matched by a path of tag and
//    nth-of-type, with its ::before, ::after, ::placeholder and ::marker: paint, backgrounds, borders and radii, type and
//    its decoration, crop, clipping and stacking, compositing, SVG paint, visibility and display, all exact (parityWalk.ts
//    lists them), and its box exact, every delta logged. A missing or extra element fails, by path. The theme control is
//    left out with its subtree, and the slot that holds only it is compared by style alone. A wait that times out fails
//    the row, so a head that doesn't hydrate fails.
// At 1440, 1024 and 390, in all three of Dark's routes: System on a dark device and today's stored `dark`, each
// against the base on its stored `dark`, and no JavaScript against the base without it. Home's intro has a fourth:
// motion allowed, on a paused clock run to a fixed point in its loading phase, where the grain and the ripples are.
// The gate also walks hover and focus on the nav links, Home's controls (their hover only with motion allowed), About's
// links, and the Inbox's rows and buttons.
// F12's note, the Inbox's no-JavaScript line, is in a <noscript>, which the walk skips (NOTE_PAGES): a missing note
// fails, and it must paint as Publish's no-JavaScript line, but for its centring, its margin-inline (the gutter) and its
// line-height (the loading label's).
// Self-tests inject a change into the head that must fail the gate: Home's scrim and --gah-ink 1/255 off, the glass
// blur at 13px, a photograph's opacity at .96 and its corners square, About's link labels underlined red, a hovered
// nav link white, the intro's grain at .12 and a hovered Home control, both with motion allowed, the Viewer's bar
// tint gone, and in the no-JavaScript Inbox, F12's note with 1 px of padding or its colour 1/255 off, its margin-inline
// 1 px off the gutter or its line-height 0.1 px off the label's, 1 px more margin under the loading label, and no note.
//
// What the gate can't see is raster only: how the browser draws a blur, a resample or an antialiased edge. The pixel
// report covers that, as an artefact, not a gate: two passes over every shot at 1x and 2x, each in its own fresh load
// with its style in before first paint (chrome with every photograph taken out, or a checkerboard under glass; then
// the photographs alone), the base against itself beside the head against the base.
// The visitor pages, the 404 and the error page; the curator signed out and in, and its 503. The
// Viewer's offline notice and ViewerUnavailable are pairs like any other.

const BASE = process.env.PARITY_BASE_DIR;
const HEAD = process.cwd();
const OUT = path.join(HEAD, 'test-results', 'parity');
/** For the pixel report: a photograph's own step up to 12/255 is invisible. The Inbox's 56 px thumbnails step up to
 * 9/255 against themselves in the base. */
const PHOTO_STEP = 12;
const VIEWPORTS = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } } as const;
/** The gate walks a third width too (spec §13 P3-14): the 40rem to 64rem bands that 1440 and 390 never show. The pixel report stays at two. */
const GATE_VIEWPORTS = { desktop: VIEWPORTS.desktop, tablet: { width: 1024, height: 768 }, phone: VIEWPORTS.phone } as const;
/**
 * Motion allowed runs on a fake clock, paused from before the load, so both builds see the same time: the page loads
 * and decodes with no time passing, then the clock runs `at` ms in one go. After the act, every CSS animation and
 * transition is put at a fixed point, a finite one at its end and an endless one at its start, since they run on the
 * real clock (Home's slow zoom would otherwise be caught mid-way). `hold` walks the intro inside its loading phase.
 */
interface Motion {
    at: number;
    hold?: boolean;
}
const CLOCK_START = Date.UTC(2026, 0, 1);
/**
 * Home's intro at its first frame, the grain up and the first ripple at its start. A later point isn't the same in
 * both builds: React commits a ripple on the real clock, so a ripple's animation starts a few fake ms apart.
 */
const LOADING: Motion = { at: 0, hold: true };
/** Home past its intro, its badge landed and done lingering: the exit's 6 s bound, then the badge's 3 s. */
const SETTLED: Motion = { at: 12_000 };
/**
 * Home with JavaScript is on that paused clock under reduced motion too, so none of its timers fires on its own between
 * the load and the walk, in either build: the badge's linger, the chrome's idle and fade, the loading bounds. On the real
 * clock they did (A12's CI, runs 42210528925 and 42233383736): the badge wait could pass in the one commit where the
 * badge has landed and its linger hasn't started yet, so one build was walked with the badge lingering (opacity 1) and
 * the other after it (0); and in home-chrome the chrome recedes 4 s after the act. Paused, the linger starts and holds
 * until the clock runs past it, BADGE_LINGER_MS (HeroReveal's), and a revealed chrome stays up through the walk. A longer
 * linger in HeroReveal leaves the badge lingering, and the badge wait then times out and fails the row. Only the gate's
 * walks are pinned. The pixel report, an artefact and not a gate, stays on the real clock: its paint wait is two
 * requestAnimationFrame calls, which the paused clock never runs (39c8f7a4 pinned it too, and every Home pair with a
 * pixel report hung to the test timeout in CI).
 */
const BADGE_LINGER_MS = 3000;
const SCALES = [1, 2] as const;
// Rows go to a file as they're measured: a failed test restarts the worker, which would drop rows held in memory.
// build.ts, the global setup, starts it empty.
const ROWS = path.join(OUT, 'dark-parity.rows');
const record = (row: string) => fs.appendFileSync(ROWS, `${row}\n`);
const RECTS = path.join(OUT, 'dark-parity.rects');

// One worker, in order, and soft checks, so one page's difference never skips the others.
// In CI a missing base is a broken job, not a skip: a skipped spec would leave the Themes job green.
if (!BASE && process.env.CI) throw new Error('PARITY_BASE_DIR is required in CI (the Themes job sets it).');
test.skip(!BASE, 'Set PARITY_BASE_DIR to a built checkout of the base; CI\'s Themes job does.');

// --- Servers -----------------------------------------------------------------------------------------------------

const pinned = (process.env.PARITY_PORTS ?? '').split(',').map(Number).filter(Boolean);


interface Server {
    origin: string;
    stop: () => Promise<void>;
}

type Env = Record<string, string>;

/**
 * `next start` from `tree`'s build on 127.0.0.1, with `env`, answering `status` on `ready`. A pinned `port` is used
 * as it is. With none, it takes a free one, and a fresh one if a server finds its port taken (test/helpers/ports.ts),
 * so `env` can be a builder for the env of whichever port it lands on.
 */
function serve(tree: string, port: number | null, env: Env | ((port: number) => Env), ready: string, status = 200): Promise<Server> {
    const on = (listen: number) => serveOn(tree, listen, typeof env === 'function' ? env(listen) : env, ready, status);
    return port === null ? retryOnAddrInUse(on) : on(port);
}

async function serveOn(tree: string, port: number, env: Env, ready: string, status: number): Promise<Server> {
    const kept = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('PHOTOGRAPHY_') && !name.startsWith('CURAT') && name !== 'SITE_URL'));
    const child: ChildProcess = spawn(process.execPath, [path.join(tree, 'node_modules', 'next', 'dist', 'bin', 'next'), 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
        cwd: tree,
        env: { ...kept, NODE_ENV: 'production', ALLOW_PROVISIONAL_COPY: '1', NEXT_TELEMETRY_DISABLED: '1', ...env },
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout?.on('data', (chunk) => (output += chunk));
    child.stderr?.on('data', (chunk) => (output += chunk));
    const kill = (signal: NodeJS.Signals) => {
        try {
            if (child.pid) process.kill(-child.pid, signal);
        } catch {
            // Gone already.
        }
    };
    process.once('exit', () => kill('SIGKILL'));
    const stop = () =>
        new Promise<void>((resolve) => {
            if (child.exitCode !== null || child.signalCode !== null) return resolve();
            const force = setTimeout(() => kill('SIGKILL'), 5000);
            child.once('exit', () => {
                clearTimeout(force);
                resolve();
            });
            kill('SIGTERM');
        });
    const origin = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
        if (child.exitCode !== null) break;
        const got = await fetch(`${origin}${ready}`).then((response) => response.status, () => 0);
        if (got === status) return { origin, stop };
        await new Promise((resolve) => setTimeout(resolve, 300));
    }
    await stop();
    throw new Error(`${tree} on ${port} never answered ${status} on ${ready}:\n${output}`);
}

// --- Shots and diffs ---------------------------------------------------------------------------------------------

type Box = { x: number; y: number; w: number; h: number };
interface Shot {
    /** Pass 1: the page with every photograph taken out (opacity 0, so the layout stays), and slides without their images. */
    chrome: string;
    /** Pass 2: the photographs alone, every other layer painting nothing. */
    photo: string;
    /** Every theme control or toggle on the page, the curator's preview frame's included, in page pixels. */
    controls: Box[];
    /** Every photograph's box, the same way. */
    photos: Box[];
    /** Each photograph's compositing, from pass 2's load (D2). */
    styles: string[];
}
interface Pair {
    /** The page, as `name` in the table. */
    name: string;
    url: string;
    /** After the load: reveal Home's chrome, scroll to the sequence, open the Viewer, hover or focus a photograph. */
    act?: (page: Page) => Promise<void>;
    /**
     * In the head's loads without JavaScript only, after the load: a self-test's change to the DOM that CSS can't make
     * (F12's note taken out, NOTE_PAGES). A gate pair has none.
     */
    headNoJsAct?: (page: Page) => Promise<void>;
    /** Home's intro, at its settled frame: under reduced motion the intro never plays, and the badge fades in where it lands. */
    intro?: boolean;
    /** A signed-in curator page. */
    session?: boolean;
    /**
     * Home with the photograph after the opening one failing to load, so Next from the keyboard brings the failure
     * notice with Retry and Skip. Since #4's opening walk (v2.0.0) a failed opening moves on instead of showing it.
     */
    failNext?: boolean;
    /** A page that never hydrates (the 503). */
    bare?: boolean;
    /** Glass over the photographs (Home's SiteNav): pass 1 paints each photo as a checkerboard (D1). */
    glass?: boolean;
    /** CSS for the head's shots only: the self-test's deliberate change. */
    headStyle?: string;
    /** Selectors whose boxes go in the report's second table, unrounded, from every shot (the code review's H2.3). */
    measure?: string[];
    /** Motion allowed, on the fake clock, in every route of this page. */
    motion?: Motion;
    /** A hover or focus state: the gate walks it, and the pixel report leaves it out. */
    gateOnly?: boolean;
    /** The page this is a state of, whose allowances it takes. */
    stateOf?: string;
}

let browser: Browser;

/** Pass 1's style: no photograph's pixels, and a slide's image off, so whatever is drawn over or around a photograph composites over the same ground in both builds. */
const NO_PHOTOS = 'img,picture,canvas,video{opacity:0!important}[class$="_slide"],[class*="_slide "]{background-image:none!important}';
/**
 * Pass 1 on a page with glass over its photographs (D1): each photo's box is the same fixed checkerboard in both
 * builds instead, so a blur or a saturate over it shows. The image keeps its box and draws only its background.
 */
const CHECKER = 'repeating-conic-gradient(#000 0 25%,#fff 0 50%) 0 0/8px 8px';
const CHECKERED_PHOTOS = `img,video{object-position:-100000px -100000px!important;background:${CHECKER}!important;opacity:1!important}picture,canvas{opacity:0!important}[class$="_slide"],[class*="_slide "]{background:${CHECKER}!important}`;
/**
 * Pass 2's style: nothing paints but the photographs. Every other layer stays in place, visible and focusable, so the
 * page's acts (a hover, a focus, the lightbox's Enter) work the same in both passes; it only paints nothing: no ink,
 * ground, rule, shadow, ring or glass. Filters stay, since a photo's own compositing is under test (D2).
 */
const ONLY_PHOTOS =
    'body *:not(img):not(video):not(canvas),body *::before,body *::after{color:transparent!important;-webkit-text-fill-color:transparent!important;' +
    'background:transparent!important;border-color:transparent!important;box-shadow:none!important;outline-color:transparent!important;' +
    'text-shadow:none!important;text-decoration-color:transparent!important;caret-color:transparent!important;' +
    'backdrop-filter:none!important;-webkit-backdrop-filter:none!important}';

type PassName = 'chrome' | 'photo';
interface PassShot {
    file: string;
    controls: Box[];
    photos: Box[];
    /** Each photograph's own opacity, filter and blend, and every ancestor's opacity and filter, in DOM order (D2). */
    styles: string[];
}

/**
 * One fresh load of `pair`, settled (D3): `css` (a pass's style, the head's own) is in from before first paint,
 * through an init script in every frame, never toggled on a live page. Then hydration, fonts, every image loaded and
 * decoded, and every finite animation done. `stored` is the theme in localStorage, or '' for none (System). Without
 * JavaScript nothing waits on the page's scripts, and an act that needs them does nothing, in both builds alike.
 * `pin` puts Home on the paused clock for the gate's walk (BADGE_LINGER_MS's note).
 */
async function open(
    origin: string,
    stored: string,
    pair: Pair,
    viewport: { width: number; height: number },
    scale: number,
    css: string,
    { js = true, session, motion = pair.motion, pin = false, head = false }: { js?: boolean; session?: string; motion?: Motion; pin?: boolean; head?: boolean } = {},
) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: scale, colorScheme: 'dark', reducedMotion: motion ? 'no-preference' : 'reduce', javaScriptEnabled: js });
    // Home's timers, held still (BADGE_LINGER_MS's note).
    const homeClock = pin && !motion && js && pair.url === '/';
    if (motion || homeClock) {
        await context.clock.install({ time: CLOCK_START });
        await context.clock.pauseAt(CLOCK_START + 1);
    }
    if (session) await context.addCookies(JSON.parse(session).map((cookie: { name: string; value: string }) => ({ ...cookie, url: origin })));
    await context.addInitScript(({ value, sheet }) => {
        try {
            if (value) localStorage.setItem('theme', value);
        } catch {
            // No storage.
        }
        if (!sheet) return;
        // An adopted sheet needs no <head>, so it's in before the parser writes one, and nothing the page does removes it.
        const style = new CSSStyleSheet();
        style.replaceSync(sheet);
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, style];
    }, { value: stored, sheet: css });
    const page = await context.newPage();
    if (pair.failNext) await page.route(`**/media/${HOME_ORDER[(HOME_ORDER.indexOf(HOME_OPENING) + 1) % HOME_ORDER.length]}/**`, (route) => route.abort());
    // Every wait polls from here, so it works without JavaScript too (the page then runs none of our timers or
    // handlers), and every one that times out is named in `timedOut`: the gate fails a row on any, never passes it.
    const timedOut: string[] = [];
    const until = async (name: string, check: () => Promise<boolean>, ms: number) => {
        const deadline = Date.now() + ms;
        while (Date.now() < deadline) {
            if (await check().catch(() => false)) return;
            await page.waitForTimeout(100);
        }
        timedOut.push(name);
    };
    // The page and the curator's preview frame: every image that's going to load has (a lazy one far out of view, or not
    // rendered, won't), and its fonts are in. With JavaScript, every image is decoded too: loaded isn't painted, and a
    // photo still decoding can draw a row short.
    const settleImages = async () => {
        await until('images and fonts', () => page.evaluate(() => {
            const docs = [document, ...[...document.querySelectorAll('iframe')].flatMap((frame) => (frame.contentDocument ? [frame.contentDocument] : []))];
            return docs.every((doc) => doc.fonts.status === 'loaded' && [...doc.images].every((image) => {
                if (image.complete) return true;
                const box = image.getBoundingClientRect();
                const view = doc.defaultView!;
                // Chrome loads a lazy image within 1,250 px of the viewport; one further out never loads, in either build. Nor
                // does one that isn't rendered: the Inbox's small copy by the description, which only a phone shows.
                return image.loading === 'lazy' && (image.getClientRects().length === 0 || box.bottom < -1000 || box.top > view.innerHeight + 1000);
            }));
        }), 20_000);
        if (js) await until('image decode', () => page.evaluate(async () => {
            const docs = [document, ...[...document.querySelectorAll('iframe')].flatMap((frame) => (frame.contentDocument ? [frame.contentDocument] : []))];
            await Promise.all(docs.flatMap((doc) => [...doc.images].filter((image) => image.complete).map((image) => image.decode().catch(() => undefined))));
            return true;
        }), 10_000);
    };
    await page.goto(`${origin}${pair.url}`, { waitUntil: pair.intro && js && !motion ? 'domcontentloaded' : 'load' });
    if (js && !pair.bare) await until('hydration', () => page.locator('html[data-hydrated]').count().then((n) => n > 0), 30_000);
    await until('fonts', () => page.evaluate(() => document.fonts.status === 'loaded'), 10_000);
    if (motion && js) {
        // Everything in before the clock moves, so the intro's loading ends at the same time on it in both builds.
        await settleImages();
        if (motion.at > 0) await context.clock.runFor(motion.at);
        // The grain up and Home's root in its loading phase, not revealing, in both builds.
        if (motion.hold) {
            await until("Home's intro in its loading phase", async () => (await page.locator('[class*="grainOverlay"]').count()) === 1 && (await page.locator('main[data-home-intro="loading"]').count()) === 1, 5000);
        }
    }
    if (homeClock) {
        // Lingering holds on the paused clock, so this can't pass early; then the clock runs past the linger, and stops.
        await until("Home's badge lingering", () => page.locator('[data-home-badge][data-landed][data-lingering]').count().then((n) => n > 0), 20_000);
        await context.clock.runFor(BADGE_LINGER_MS);
    }
    if (js && pair.url === '/' && !motion?.hold) await until("Home's badge", () => page.locator('[data-home-badge][data-landed]:not([data-lingering])').count().then((n) => n > 0), 20_000);
    // Without JavaScript a state act is left out: its row then compares the page at rest, as another pair does, and no
    // act abandoned at 3 s can still be pressing keys during the walk.
    if (js) await pair.act?.(page);
    else if (!pair.gateOnly) await Promise.race([pair.act?.(page).catch(() => undefined), page.waitForTimeout(3000)]);
    if (!js && head) await pair.headNoJsAct?.(page);
    await settleImages();
    // A photograph opened before its own file is in stands on the series page's copy, over its blur (StoryViewer.tsx).
    // Once the file is in, that copy is covered, and whether there was one, and at which width, hangs on the line's
    // speed, in either build. So it goes before the walk, from a photograph that's in; the blur under it stays compared.
    if (js) {
        await page.evaluate(() => {
            for (const image of document.querySelectorAll<HTMLImageElement>('[data-surface="viewer"] img')) {
                if (image.complete && image.naturalWidth > 0) image.style.backgroundImage = image.style.backgroundImage.replace(/^url\("https?:[^"]*"\), /, '');
            }
        });
    }
    if (motion && js) {
        await page.evaluate(() => {
            for (const animation of document.getAnimations()) {
                if (animation.effect?.getComputedTiming().iterations === Number.POSITIVE_INFINITY) {
                    animation.pause();
                    animation.currentTime = 0;
                } else animation.finish();
            }
        });
    }
    // Every finite animation and transition done (reduced motion fades Home's badge in once loading ends). With motion
    // allowed they're at their fixed points already.
    await until('animations', () => page.evaluate(() => document.getAnimations().every((animation) => animation.effect?.getComputedTiming().iterations === Number.POSITIVE_INFINITY || animation.playState !== 'running')), 5000);
    await page.waitForTimeout(600);
    return { context, page, timedOut };
}

/** One pass's capture, from its own fresh load: the shot, the controls' and photographs' boxes, and the photos' compositing. */
async function load(origin: string, stored: string, pair: Pair, viewport: { width: number; height: number }, scale: number, tag: string, pass: PassName, session?: string): Promise<PassShot> {
    const head = !tag.startsWith('base');
    const css = [
        pass === 'chrome' ? (pair.glass ? CHECKERED_PHOTOS : NO_PHOTOS) : ONLY_PHOTOS,
        pair.headStyle && head ? pair.headStyle : '',
    ].join('');
    const { context, page } = await open(origin, stored, pair, viewport, scale, css, { session });
    // The control in the page and in any same-origin frame: the theme control.
    // Every photograph's box, unrounded. And each photograph's own compositing, with its ancestors'.
    const { controls, photos, styles } = await page.evaluate(() => {
        const boxes: { x: number; y: number; w: number; h: number }[] = [];
        const photoBoxes: typeof boxes = [];
        const compositing: string[] = [];
        const visit = (doc: Document, dx: number, dy: number) => {
            const view = doc.defaultView!;
            for (const el of doc.querySelectorAll('[data-theme-control], nav button, header button')) {
                if (!el.matches('[data-theme-control]') && !/^Switch to/.test((el.textContent ?? '').trim())) continue;
                const box = el.getBoundingClientRect();
                if (box.width === 0) continue;
                // Out to the whole pixels it touches: a box at x 16.5 also paints part of pixel 16 and of pixel 72.
                const [left, top] = [Math.floor(box.left + dx), Math.floor(box.top + dy)];
                boxes.push({ x: left, y: top, w: Math.ceil(box.right + dx) - left, h: Math.ceil(box.bottom + dy) - top });
            }
            for (const el of doc.querySelectorAll('img, picture, canvas, video, [class$="_slide"], [class*="_slide "]')) {
                const box = el.getBoundingClientRect();
                if (box.width > 0) photoBoxes.push({ x: box.left + dx, y: box.top + dy, w: box.width, h: box.height });
            }
            for (const el of doc.querySelectorAll('img, picture, canvas, video')) {
                const own = view.getComputedStyle(el);
                const chain: string[] = [];
                for (let node = el.parentElement; node; node = node.parentElement) {
                    const style = view.getComputedStyle(node);
                    if (style.opacity !== '1' || style.filter !== 'none') chain.push(`${node.tagName.toLowerCase()} opacity ${style.opacity} filter ${style.filter}`);
                }
                compositing.push(`${el.tagName.toLowerCase()} ${(el as HTMLImageElement).alt ?? ''}: opacity ${own.opacity}, filter ${own.filter}, blend ${own.mixBlendMode}${chain.length ? `; ${chain.join('; ')}` : ''}`);
            }
            for (const frame of doc.querySelectorAll('iframe')) {
                const inner = frame.contentDocument;
                const at = frame.getBoundingClientRect();
                if (inner) visit(inner, dx + at.x + frame.clientLeft, dy + at.y + frame.clientTop);
            }
        };
        visit(document, window.scrollX, window.scrollY);
        return { controls: boxes, photos: photoBoxes, styles: compositing };
    });
    if (pass === 'chrome') {
        for (const selector of pair.measure ?? []) {
            const box = await page.locator(selector).first().evaluate((el) => {
                const r = el.getBoundingClientRect();
                return `${r.x} ${r.y} ${r.width} ${r.height}`;
            }).catch(() => 'absent');
            fs.appendFileSync(RECTS, `| ${pair.name} | ${viewport.width} ${scale}x | ${tag} | \`${selector}\` | ${box} |\n`);
        }
    }
    // Two frames, so what the last wait changed is painted.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const file = path.join(OUT, `${pair.name}-${viewport.width}-${scale}x-${tag}-${pass}.png`);
    await page.screenshot({ path: file, fullPage: pair.session === true && pair.url.includes('publish') });
    await context.close();
    return { file, controls, photos, styles };
}

async function shoot(origin: string, stored: string, pair: Pair, viewport: { width: number; height: number }, scale: number, tag: string, session?: string): Promise<Shot> {
    const chrome = await load(origin, stored, pair, viewport, scale, tag, 'chrome', session);
    const photo = await load(origin, stored, pair, viewport, scale, tag, 'photo', session);
    // The controls from both loads: pass 2 hides them, but a mask from either covers both captures.
    return { chrome: chrome.file, photo: photo.file, controls: [...chrome.controls, ...photo.controls], photos: photo.photos, styles: photo.styles };
}

interface Diff {
    /** Pass 1: pixels differing anywhere outside the controls' boxes. Must be 0. */
    count: number;
    /** The largest channel step among them. */
    maxStep: number;
    /** Pass 2: the largest channel step inside the photographs' boxes. At most PHOTO_STEP. */
    photoStep: number;
    /** Where the chrome differs. */
    box: string;
    /** Photographs whose compositing differs between the two builds (D2): must be none. */
    styles: string[];
}

type Region = { x0: number; y0: number; x1: number; y1: number };

/** Two same-sized captures, raw. */
async function pixels(left: string, right: string) {
    const [a, b] = await Promise.all([left, right].map((file) => sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true })));
    return a.info.width === b.info.width && a.info.height === b.info.height ? { a, b, width: a.info.width, height: a.info.height } : null;
}

/** Pass 1 compares the whole frame exactly, but the controls' boxes (±2 CSS px); pass 2 only the photographs' boxes, by their largest step. */
async function diff(a: Shot, b: Shot, scale: number, name: string): Promise<Diff> {
    const device = (pad: number) => (box: Box): Region => ({ x0: (box.x - pad) * scale, y0: (box.y - pad) * scale, x1: (box.x + box.w + pad) * scale, y1: (box.y + box.h + pad) * scale });
    const masks = [...a.controls, ...b.controls].map(device(2));
    // A photograph's edge row or column, where it covers a pixel only in part, blends with whatever is under it, and
    // the resampler lands it up to 99/255 apart from one load to the next. Pass 1 holds that pixel's chrome exact;
    // pass 2 counts only the pixels a photograph covers whole, in to the whole pixels inside its box.
    const photos = [...a.photos, ...b.photos].map((box): Region => ({ x0: Math.ceil(box.x * scale), y0: Math.ceil(box.y * scale), x1: Math.floor((box.x + box.w) * scale), y1: Math.floor((box.y + box.h) * scale) }));
    const inside = (boxes: Region[], x: number, y: number) => boxes.some((m) => x >= m.x0 && x < m.x1 && y >= m.y0 && y < m.y1);
    const step = (left: Buffer, right: Buffer, i: number) => Math.max(Math.abs(left[i] - right[i]), Math.abs(left[i + 1] - right[i + 1]), Math.abs(left[i + 2] - right[i + 2]));

    const chrome = await pixels(a.chrome, b.chrome);
    const photo = await pixels(a.photo, b.photo);
    const styles = a.styles.length === b.styles.length ? a.styles.flatMap((line, index) => (line === b.styles[index] ? [] : [`${line} against ${b.styles[index]}`])) : [`${a.styles.length} photographs against ${b.styles.length}`];
    if (!chrome || !photo) return { count: Number.POSITIVE_INFINITY, maxStep: 255, photoStep: 255, box: 'the two captures differ in size', styles };

    let count = 0;
    let maxStep = 0;
    let x0 = chrome.width, y0 = chrome.height, x1 = -1, y1 = -1;
    const mark = new Uint8Array(chrome.width * chrome.height * 3);
    for (let y = 0; y < chrome.height; y++) {
        for (let x = 0; x < chrome.width; x++) {
            const i = (y * chrome.width + x) * 3;
            mark[i] = mark[i + 1] = mark[i + 2] = Math.round((chrome.a.data[i] + chrome.a.data[i + 1] + chrome.a.data[i + 2]) / 9);
            const d = step(chrome.a.data, chrome.b.data, i);
            if (d === 0 || inside(masks, x, y)) continue;
            count++;
            maxStep = Math.max(maxStep, d);
            mark[i] = 255;
            mark[i + 1] = mark[i + 2] = 0;
            x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
        }
    }
    if (count > 0) await sharp(Buffer.from(mark), { raw: { width: chrome.width, height: chrome.height, channels: 3 } }).png().toFile(path.join(OUT, `${name}-chrome-diff.png`));

    let photoStep = 0;
    for (let y = 0; y < photo.height; y++) {
        for (let x = 0; x < photo.width; x++) {
            if (!inside(photos, x, y) || inside(masks, x, y)) continue;
            photoStep = Math.max(photoStep, step(photo.a.data, photo.b.data, (y * photo.width + x) * 3));
        }
    }
    const css = (v: number) => Math.round(v / scale);
    return { count, maxStep, photoStep, box: count ? `x ${css(x0)} to ${css(x1)}, y ${css(y0)} to ${css(y1)}` : '', styles };
}

// --- Pages -------------------------------------------------------------------------------------------------------

const series = `/work/${HOME_SERIES.slug}`;
const revealChrome = async (page: Page) => {
    const { width, height } = page.viewportSize()!;
    await page.mouse.move(width / 2, height / 2);
    await page.mouse.move(width / 2 + 40, height / 2 + 10);
};
/** Scrolls `target`'s top to 80 px under the viewport's, to a whole pixel, so both builds land on the same offset. */
const scrollToWhole = (target: Locator) =>
    target.evaluate((element) => window.scrollTo(0, Math.max(0, Math.round(element.getBoundingClientRect().top + window.scrollY) - 80)));
/** Focuses without the browser's own scroll, which picks its offset mid layout and can land a fraction apart. */
const focusInPlace = async (target: Locator) => {
    await target.evaluate((element) => (element as HTMLElement).focus({ preventScroll: true }));
    // The ring draws only on :focus-visible: a shot without it would compare nothing.
    expect(await target.evaluate((element) => element.matches(':focus-visible')), 'the focused element shows its ring').toBe(true);
};
const toSequence = (page: Page) => scrollToWhole(page.locator('#series-sequence'));
/** A primary nav link other than the current page's. */
const navLink = (page: Page) => page.locator('nav[aria-label="Primary"] ul a:not([aria-current])').first();
/** Hovers `target`, which must be there: a state act on nothing would compare nothing. */
const hoverOn = async (target: Locator) => {
    await expect(target, 'the hovered element is there').toBeVisible();
    await target.hover();
};
/**
 * A key press first, so the focus that follows is :focus-visible, as a keyboard visitor's is. Where focusing it then
 * doesn't show the ring (the Inbox), it's reached by Tab, as a keyboard visitor does.
 */
const keyboardFocus = async (page: Page, target: Locator) => {
    await page.keyboard.press('Tab');
    await target.evaluate((element) => (element as HTMLElement).focus({ preventScroll: true }));
    for (let presses = 0; presses < 80 && !(await target.evaluate((element) => element === document.activeElement && element.matches(':focus-visible'))); presses++) {
        await page.keyboard.press('Tab');
    }
    const state = await target.evaluate((element) => ({
        ring: element.matches(':focus-visible'),
        focused: element === document.activeElement,
        active: `${document.activeElement?.tagName.toLowerCase()} ${document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent?.trim().slice(0, 40) ?? ''}`,
    }));
    expect(state.ring, `the focused element shows its ring (focused ${state.focused}, focus on ${state.active})`).toBe(true);
};
const homeNext = (page: Page) => page.getByRole('button', { name: 'Next photograph' });
const homeEnter = (page: Page) => page.getByRole('link', { name: /^Enter the series/ });
/** The base may still call it Retry. */
const homeRetry = (page: Page) => page.getByRole('button', { name: /^(Retry|Try again)$/ });
/** Next from the keyboard onto the photograph failNext fails, which both builds answer with the notice, Retry and Skip. */
const failNextFromKeyboard = async (page: Page) => {
    await revealChrome(page);
    await keyboardFocus(page, homeNext(page));
    await page.keyboard.press('Enter');
    await expect(homeRetry(page), 'the failure notice is up').toBeVisible();
};
const aboutLink = (page: Page) => page.locator('main article a').first();
/**
 * The Inbox streams in after hydration, behind its loading state: an act before the list is in would focus a row that
 * the list then replaces, leaving focus on the body. React's inline script shows the list before the Inbox hydrates,
 * and html[data-hydrated] is the shell's, so the act also waits for the Inbox's own forms: none still waiting at the
 * submit gate, and each one claimed by React. The base (v1.2.0) has no gate, so that half holds there at once, and
 * the React half is the wait in both builds.
 */
const inboxIn = async (page: Page, { timeout = INBOX_HYDRATION_TIMEOUT }: { timeout?: number } = {}) => {
    await expect(page.locator('main ul a[data-row]').first(), 'the Inbox list is in').toBeVisible();
    await expect(page.getByText('Loading the inbox'), "the Inbox's loading state is gone").toBeHidden();
    // Bounded, and named when it fails (test/helpers/inboxReady.ts): a form that never hydrates fails the pair, never a
    // walk of a page that isn't there yet.
    await waitForInboxForms(page, { timeout });
};
const inboxRow = (page: Page) => page.locator('main ul a[data-row]').first();
const inboxRefresh = (page: Page) => page.getByRole('button', { name: 'Refresh inbox' });
/** The cover's image fails, as a broken file would (its WebP retry too), and the cover keeps its box with the missing-image edge. */
const failCover = async (page: Page) => {
    await failImage(page, 'main figure a img', page.locator('main figure [data-photo="unavailable"]'));
    await expect(page.locator('main figure [data-photo="unavailable"]')).toHaveCount(1);
};

/**
 * #178's offline move: the browser goes offline, and Next from the keyboard, with focus on the page, says so by the
 * controls and stays where it is.
 */
const offlineNext = async (page: Page) => {
    await page.context().setOffline(true);
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('[data-viewer-offline]'), 'the offline notice is up').toBeVisible();
};
/** A photograph ID in shape that no fixture publishes. */
const UNPUBLISHED = 'ph_00000000-0000-4000-8000-000000000999';
/**
 * #178's ViewerUnavailable: a move inside the Viewer onto a photograph the served revision doesn't have, as one a
 * publish took away mid-visit would be. The parity servers can't publish mid-run, so the move is the router's own
 * replace, the one a Next press makes, through Next's public router instance (window.next.router), to an ID no fixture
 * has: the intercepted route's not-found, in the shell.
 */
const unavailableMove = async (page: Page) => {
    const moved = await page.evaluate((href) => {
        const router = (window as { next?: { router?: { replace: (to: string, options: { scroll: boolean }) => void } } }).next?.router;
        if (!router) return false;
        router.replace(href, { scroll: false });
        return true;
    }, `${series}/photo/${UNPUBLISHED}`);
    expect(moved, "Next's router is on the page, as window.next.router").toBe(true);
    await expect(page.locator('[data-viewer-unavailable-heading]'), 'ViewerUnavailable is up, its heading focused').toBeFocused();
};

const VISITOR: Pair[] = [
    { name: 'home-intro', url: '/', intro: true, glass: true },
    { name: 'home-rest', url: '/', glass: true },
    { name: 'home-chrome', url: '/', act: revealChrome, glass: true },
    { name: 'work', url: '/work' },
    { name: 'series', url: series },
    { name: 'series-sequence', url: series, act: toSequence },
    // A thumbnail and the cover whose image fails: each holds its box and its missing-image edge (#124's review, M2).
    {
        name: 'thumbnail-fallback',
        url: series,
        act: async (page) => {
            await toSequence(page);
            await failImage(page, 'section[aria-labelledby="series-sequence"] ol li a img', page.locator('[data-photo="unavailable"]'));
            await expect(page.locator('[data-photo="unavailable"]')).toHaveCount(1);
        },
    },
    { name: 'cover-fallback', url: series, act: (page) => failCover(page) },
    // A focused Work entry. The ring is the title link's, inset on its ::after over the whole entry (#171).
    {
        name: 'work-focus',
        url: '/work',
        stateOf: 'work',
        act: async (page) => {
            await page.keyboard.press('Shift');
            await focusInPlace(page.getByRole('main').locator('ul > li a').first());
        },
    },
    {
        name: 'thumbnail-hover',
        url: series,
        act: async (page) => {
            await toSequence(page);
            await page.locator('section[aria-labelledby="series-sequence"] ol li a').first().hover();
        },
    },
    {
        name: 'thumbnail-focus',
        url: series,
        act: async (page) => {
            // A key press first, so the focus that follows is :focus-visible, as a keyboard visitor's is. Before the scroll:
            // it lands on the skip link, which takes the page back to its top until the phone's menu is off its place.
            await page.keyboard.press('Tab');
            await toSequence(page);
            await focusInPlace(page.locator('section[aria-labelledby="series-sequence"] ol li a').first());
        },
    },
    { name: 'cover-hover', url: series, act: (page) => page.locator('main figure a').first().hover() },
    {
        name: 'cover-focus',
        url: series,
        act: async (page) => {
            await page.keyboard.press('Tab');
            await scrollToWhole(page.locator('main figure a').first());
            await focusInPlace(page.locator('main figure a').first());
        },
    },
    // A failed cover under hover and focus: its mark is today's 1 px ring, with no mat (#124's review, D1).
    {
        name: 'cover-fallback-hover',
        url: series,
        act: async (page) => {
            await failCover(page);
            await page.locator('main figure a').first().hover();
        },
    },
    {
        name: 'cover-fallback-focus',
        url: series,
        act: async (page) => {
            await failCover(page);
            await page.keyboard.press('Tab');
            await scrollToWhole(page.locator('main figure a').first());
            await focusInPlace(page.locator('main figure a').first());
        },
    },
    { name: 'viewer', url: `${series}/photo/${HOME_OPENING}` },
    // The Viewer's other states (#126's review, L2): another photograph, zoomed, a print that fails, and the modal
    // opened from a series, with its ::backdrop. The modal's styles load with its shell, not the series page
    // (components/viewer/viewerShellLoader.ts), so the open modal is checked against today's too.
    { name: 'viewer-second', url: `${series}/photo/${HOME_PHOTO_IDS[1]}` },
    {
        name: 'viewer-zoomed',
        url: `${series}/photo/${HOME_OPENING}`,
        act: async (page) => {
            await page.locator('[data-surface="viewer"] > header').getByRole('button', { name: 'Zoom' }).click();
            await expect(page.locator('[data-zoomed]')).toHaveCount(1);
        },
    },
    {
        name: 'viewer-missing',
        url: `${series}/photo/${HOME_OPENING}`,
        act: async (page) => {
            await failImage(page, '[data-viewer-current] img', page.locator('[data-surface="viewer"] [data-photo="unavailable"]'));
            await expect(page.locator('[data-surface="viewer"] [data-photo="unavailable"]')).toHaveCount(1);
        },
    },
    {
        name: 'viewer-modal',
        url: series,
        act: async (page) => {
            await page.locator('main figure a').first().click();
            await expect(page.getByRole('dialog')).toBeVisible();
        },
    },
    // #178's two states that need a move: offline, and onto a photograph that isn't there, on the page and in the modal.
    { name: 'viewer-offline', gateOnly: true, url: `${series}/photo/${HOME_OPENING}`, act: offlineNext },
    { name: 'viewer-unavailable', gateOnly: true, url: `${series}/photo/${HOME_OPENING}`, act: unavailableMove },
    {
        name: 'viewer-modal-unavailable',
        gateOnly: true,
        url: series,
        act: async (page) => {
            await page.locator('main figure a').first().click();
            await expect(page.getByRole('dialog')).toBeVisible();
            await unavailableMove(page);
        },
    },
    // The same modal from the sequence's first slot, the other way in (#126's Delta 1, L1').
    {
        name: 'viewer-modal-sequence',
        url: series,
        act: async (page) => {
            await toSequence(page);
            await page.locator('section[aria-labelledby="series-sequence"] ol li a').first().click();
            await expect(page.locator('dialog[data-surface="viewer"]')).toBeVisible();
        },
    },
    { name: 'about', url: '/about' },
    { name: '404', url: '/no-such-page', measure: ['nav [class*="monogram"]', 'nav [class*="_end"]', '[data-theme-control], nav button'] },
    // Hover and focus (the review's Delta 2, item 3), walked by the gate only.
    { name: 'nav-link-hover', url: '/work', gateOnly: true, stateOf: 'work', act: (page) => hoverOn(navLink(page)) },
    { name: 'nav-link-focus', url: '/work', gateOnly: true, stateOf: 'work', act: (page) => keyboardFocus(page, navLink(page)) },
    { name: 'about-nav-link-hover', url: '/about', gateOnly: true, stateOf: 'about', act: (page) => hoverOn(navLink(page)) },
    { name: 'about-link-hover', url: '/about', gateOnly: true, stateOf: 'about', act: (page) => hoverOn(aboutLink(page)) },
    { name: 'about-link-focus', url: '/about', gateOnly: true, stateOf: 'about', act: (page) => keyboardFocus(page, aboutLink(page)) },
    {
        name: 'home-control-focus',
        url: '/',
        gateOnly: true,
        glass: true,
        act: async (page) => {
            await revealChrome(page);
            await keyboardFocus(page, homeNext(page));
        },
    },
    // "Enter the series" and the failure notice: the states this PR's tokens reach (the code review's M3).
    {
        name: 'home-enter-hover',
        url: '/',
        gateOnly: true,
        glass: true,
        act: async (page) => {
            await revealChrome(page);
            await hoverOn(homeEnter(page));
        },
    },
    {
        name: 'home-enter-focus',
        url: '/',
        gateOnly: true,
        glass: true,
        act: async (page) => {
            await revealChrome(page);
            await keyboardFocus(page, homeEnter(page));
        },
    },
    {
        name: 'home-failure',
        url: '/',
        gateOnly: true,
        glass: true,
        failNext: true,
        act: async (page) => {
            await failNextFromKeyboard(page);
        },
    },
    {
        name: 'home-failure-hover',
        url: '/',
        gateOnly: true,
        glass: true,
        failNext: true,
        stateOf: 'home-failure',
        act: async (page) => {
            await failNextFromKeyboard(page);
            await hoverOn(homeRetry(page));
        },
    },
    // The controls' hover is only with motion allowed and a fine pointer.
    {
        name: 'home-control-hover',
        url: '/',
        gateOnly: true,
        glass: true,
        motion: SETTLED,
        act: async (page) => {
            await revealChrome(page);
            await hoverOn(homeNext(page));
        },
    },
];
const CURATOR: Pair[] = [
    { name: 'signin', url: '/curation/login' },
    {
        name: 'inbox',
        url: '/curation/inbox',
        session: true,
        measure: ['header [class*="monogram"]', 'header [class*="wordmark"]', 'header [class*="headerEnd"]', 'header'],
    },
    { name: 'publish', url: '/curation/publish', session: true },
    { name: 'inbox-row-hover', url: '/curation/inbox', session: true, gateOnly: true, stateOf: 'inbox', act: async (page) => {
        await inboxIn(page);
        await hoverOn(inboxRow(page));
    } },
    { name: 'inbox-row-focus', url: '/curation/inbox', session: true, gateOnly: true, stateOf: 'inbox', act: async (page) => {
        await inboxIn(page);
        await keyboardFocus(page, inboxRow(page));
    } },
    { name: 'inbox-button-hover', url: '/curation/inbox', session: true, gateOnly: true, stateOf: 'inbox', act: async (page) => {
        await inboxIn(page);
        await hoverOn(inboxRefresh(page));
    } },
    { name: 'inbox-button-focus', url: '/curation/inbox', session: true, gateOnly: true, stateOf: 'inbox', act: async (page) => {
        await inboxIn(page);
        await keyboardFocus(page, inboxRefresh(page));
    } },
];

const SIDES = ['top', 'right', 'bottom', 'left'] as const;
const EDGE = SIDES.flatMap((side) => [`border-${side}-color`, `border-${side}-width`, `border-${side}-style`]);

// --- F12's note: the Inbox's no-JavaScript line ------------------------------------------------------------------

/**
 * F12 (v2.0.0): without JavaScript the Inbox never leaves its loading state, so a <noscript> line after the status
 * region says what needs JavaScript (app/curation/inbox/loading.tsx, styled by its NOTE_STYLE attribute). The walk
 * skips NOSCRIPT with its subtree (test/helpers/parityWalk.ts), so the note's one trace in the comparison is the body,
 * whose flow holds it, and every no-JavaScript cell of the Inbox's pairs checks the note itself (noteCheck):
 * a. It must be there, or the cell fails.
 * b. It paints as Publish's own no-JavaScript line (publish.module.css's .reason) does on Publish's no-JavaScript
 *    screen in the head: NOTE_HOLD, each exactly. Three departures are sanctioned by name, each pinned to what it
 *    follows and listed (the coordinator's ruling B, no product change): text-align, center at every width, with
 *    Publish's own alignment not held, since .reason is right-aligned on a wide screen and left on a phone
 *    (publish.module.css's max-width: 767px blocks); margin-inline, each side the head's --site-gutter at that width, read live in the same load; and line-height,
 *    the loading label's, read in the same load. Anything else they take fails.
 * The body around it is compared as every other box is.
 */
const NOTE_PAGES = (pair: Pair) => pair.name === 'inbox' || pair.stateOf === 'inbox';
/** The note, by its place: the <noscript> straight after the loading state's status region (InboxLoading.test.tsx). */
const INBOX_NOTE = '[role="status"] + noscript > p';
/** Publish's no-JavaScript line, the one <noscript> in its action bar's form (PublishScreen.tsx's ActionBar). */
const PUBLISH_NO_JS_LINE = '[data-sticky-bar] > noscript > p';
/** What the note holds to Publish's line, exactly. */
const NOTE_HOLD = [
    'font-size', 'letter-spacing', 'font-weight', 'color',
    'margin-top', 'margin-bottom',
    ...SIDES.map((side) => `padding-${side}`),
    ...EDGE,
];
/** Each side of the note's margin-inline, pinned to the gutter instead. */
const HORIZONTAL_MARGIN = ['margin-right', 'margin-left'];
/** What's read of both: the hold, and the three sanctioned departures. */
const NOTE_PAINT = [...NOTE_HOLD, ...HORIZONTAL_MARGIN, 'line-height', 'text-align'];
/**
 * The label the note sits under: the LoadingState's span (components/site/LoadingState.tsx), the text's own box. It and
 * its status box both inherit body's unitless 1.6, at the same label size, and neither sets its own; the span is the
 * line the note's lines sit under.
 */
const INBOX_LABEL = '[role="status"]:has(+ noscript > p) > span';
const PUBLISH_PAIR = CURATOR.find((pair) => pair.name === 'publish')!;
const PUBLISH_LINE = `Publish's no-JavaScript line (.reason, ${PUBLISH_NO_JS_LINE})`;

/** The note as the head's no-JavaScript Inbox lays it out and paints it, read in the walk's own load. */
interface NoteRead {
    paint: Record<string, string>;
    /** The head's --site-gutter where the note is, in px, or null where the token isn't set. */
    gutter: string | null;
    /** The loading label's computed line-height, or null where there's no label. */
    labelLineHeight: string | null;
}

/** The note in `page`, or null where there's none, with the gutter and the label's line-height it's pinned to. */
async function readNote(page: Page): Promise<NoteRead | null> {
    const [paint] = await page.evaluate(readPaint, [{ selector: INBOX_NOTE, properties: NOTE_PAINT }]);
    if (paint === null) return null;
    const box = await page.evaluate(({ note, label }) => {
        const element = document.querySelector(note);
        if (element === null) return null;
        const style = getComputedStyle(element);
        // The gutter, resolved to px where the note resolves it: a probe in the note's own parent, out of the flow and
        // unseen, given margin-left: var(--site-gutter), the property the note's margin is, so it resolves and rounds as
        // the note's margin does. A custom property computes as its declared text (clamp(...)), so the token itself is
        // read only to see it's set: unset, the probe's margin would fall to 0 and match a note with none. The probe goes
        // again at once, and the walk is done before it comes.
        let gutter: string | null = null;
        if (style.getPropertyValue('--site-gutter').trim() !== '') {
            const probe = document.createElement('div');
            probe.style.cssText = 'position:absolute;visibility:hidden;margin-left:var(--site-gutter)';
            element.parentElement!.append(probe);
            gutter = getComputedStyle(probe).marginLeft;
            probe.remove();
        }
        const under = document.querySelector(label);
        return {
            gutter,
            labelLineHeight: under === null ? null : getComputedStyle(under).lineHeight,
        };
    }, { note: INBOX_NOTE, label: INBOX_LABEL });
    return box && { ...box, paint };
}

/**
 * The Inbox fixture publishes its catalog, so Publish has nothing pending, shows the live site, and renders no action
 * bar and so no no-JavaScript line (publish-facts.ts's `bar: null`, PublishScreen.tsx's ActionBar). The coordinator's
 * ruling A: for the one Publish load that reads the line, the working layer holds one pending edit, a title change on
 * REFERENCE_SERIES, made through the working layer's own writer, as a curator's save is. Nothing is published, and
 * nothing on the page is pressed. Around it, the data root is held to the fixture as the run built it (inboxBuilt):
 * - before the edit, it must be byte-identical to it, or nothing is edited, and the line says an earlier run may have
 *   left an edit behind;
 * - after the load, in a `finally`, the record is put back through the same writer, and then its folder is restored
 *   exactly. The writer only adds versions: each write links a new v<N>.json, and keeps the newest KEEP_VERSIONS (2),
 *   unlinking older ones (lib/storage/document.ts's pruneVersions). So the put-back leaves two new version files and
 *   unlinks the fixture's own. The new ones are moved out to a scratch folder, and any the writer pruned is copied
 *   back from a byte copy taken before the edit, so the folder is the fixture's again, file for file. Then the whole
 *   data root must be byte-identical to the fixture as built again: anything else new, changed or gone fails.
 * Every file is compared by its SHA-256, and every folder by its name, except the watcher heartbeat that
 * keepWatcherAlive() rewrites every 30 s, with its staging temps (HEARTBEAT_NAMES).
 * The edit is visible to every reader of the data root while it stands, the base's server's too, which shares it, so
 * the run must have one worker and run in order: a parallel run fails at once.
 * The published series, since only a visible change is pending: a draft series never reaches the compiled catalog
 * (lib/catalog/compile.ts), so an edit to it leaves the draft the live revision, and Publish with no bar again. It
 * stands for that one load only: noteCheck() runs after the cell's head walk has closed its context, and gate()
 * walks each size's base before its routes, so no walk of either build is ever made while it stands.
 */
const REFERENCE_SERIES = INBOX_SERIES.published;
const REFERENCE_TITLE = `${REFERENCE_SERIES.title}, edited for F12's reference`;
/** Publish's action bar, which must be the form that holds the line. */
const PUBLISH_BAR = '[data-sticky-bar]';
/** The heartbeat, relative to the data root, and its atomic write's `.<name>.<pid>.<uuid>.tmp` (lib/storage/atomicWrite.ts). */
const HEARTBEAT_NAMES = (relative: string, heartbeat: string) =>
    relative === heartbeat || (path.posix.dirname(relative) === path.posix.dirname(heartbeat) && relative.startsWith(`${path.posix.dirname(heartbeat)}/.${path.posix.basename(heartbeat)}.`) && relative.endsWith('.tmp'));
/** The Inbox fixture's data root as the run built it, at the end of the curator's beforeAll: every path to its folder mark or its bytes' SHA-256. */
let inboxBuilt: Map<string, string> | undefined;

/** Every folder and file under `root`, by its path relative to it, but the heartbeat's. */
function snapshotTree(root: string): Map<string, string> {
    const heartbeat = path.relative(root, watcherStatusFile(root)).split(path.sep).join('/');
    const tree = new Map<string, string>();
    const visit = (dir: string, relative: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
            const at = relative ? `${relative}/${entry.name}` : entry.name;
            if (HEARTBEAT_NAMES(at, heartbeat)) continue;
            const full = path.join(dir, entry.name);
            if (entry.isSymbolicLink()) tree.set(at, `symlink to ${fs.readlinkSync(full)}`);
            else if (entry.isDirectory()) {
                tree.set(at, 'folder');
                visit(full, at);
            } else if (entry.isFile()) tree.set(at, `file ${createHash('sha256').update(fs.readFileSync(full)).digest('hex')}`);
            else tree.set(at, 'neither a file nor a folder');
        }
    };
    visit(root, '');
    return tree;
}

/** What differs between two snapshots, path by path, or nothing. */
function treeChanges(before: Map<string, string>, after: Map<string, string>): string[] {
    const lines: string[] = [];
    for (const [at, was] of before) {
        const now = after.get(at);
        if (now === undefined) lines.push(`${at} is gone`);
        else if (now !== was) lines.push(`${at} changed`);
    }
    for (const at of after.keys()) if (!before.has(at)) lines.push(`${at} is new`);
    return lines;
}

/**
 * Runs `load` with REFERENCE_SERIES's title edited in the working layer, and puts the data root back exactly (the note
 * above). Its value, or null where nothing ran, and the failing lines for the data root, if any.
 */
async function withReferenceEdit<T>(load: () => Promise<T>): Promise<{ value: T | null; problems: string[] }> {
    // One worker, in order: while the edit stands, any other row reading either server would see it. Playwright
    // exposes fullyParallel on the config only, not on a project, so parity.config.ts sets neither on its project.
    const { config } = test.info();
    if (config.workers > 1 || config.fullyParallel) {
        throw new Error(`F12's reference edit needs one worker, in order (workers ${config.workers}, fullyParallel ${config.fullyParallel}): the edit is visible to any other row reading the head's server at the same time.`);
    }
    const where = `F12's reference edit (${REFERENCE_SERIES.id}'s title, for Publish's no-JavaScript line)`;
    if (!inbox || !inboxBuilt) return { value: null, problems: [`${where}: the Inbox fixture's data root was never snapshotted, so nothing was edited`] };
    const { root } = inbox;
    const built = inboxBuilt;
    const before = treeChanges(built, snapshotTree(root));
    if (before.length > 0) return { value: null, problems: [`${where}: the data root isn't the fixture as built, so nothing was edited; an earlier run may have left an edit behind: ${before.join('; ')}`] };
    const record = await readAuthoredRecord(root, 'series', REFERENCE_SERIES.id);
    if (record === null) return { value: null, problems: [`${where}: the fixture has no such series record, so nothing was edited`] };
    const dir = authoredRecordDir(root, 'series', REFERENCE_SERIES.id);
    // The folder's own files, byte for byte, before anything is written: what the restore puts back.
    const aside = fs.mkdtempSync(path.join(temp, 'f12-reference-'));
    const kept = fs.readdirSync(dir).filter((name) => fs.statSync(path.join(dir, name)).isFile());
    for (const name of kept) fs.copyFileSync(path.join(dir, name), path.join(aside, `kept-${name}`), fs.constants.COPYFILE_EXCL);
    const problems: string[] = [];
    let version = record.version;
    try {
        version = (await writeAuthoredRecord({ ...structuredClone(record), title: REFERENCE_TITLE }, { expectedVersion: version, root })).version;
        return { value: await load(), problems };
    } finally {
        try {
            if (version !== record.version) version = (await writeAuthoredRecord({ ...structuredClone(record) }, { expectedVersion: version, root })).version;
        } catch (error) {
            problems.push(`${where}: the put-back through the writer failed: ${error instanceof Error ? error.message : String(error)}`);
        }
        // The folder exactly as it was: the versions written here moved out, newest first, and any the writer pruned copied back.
        for (const name of fs.readdirSync(dir).filter((entry) => !kept.includes(entry)).sort().reverse()) {
            fs.renameSync(path.join(dir, name), path.join(aside, `written-${name}`));
        }
        for (const name of kept) if (!fs.existsSync(path.join(dir, name))) fs.copyFileSync(path.join(aside, `kept-${name}`), path.join(dir, name), fs.constants.COPYFILE_EXCL);
        const after = treeChanges(built, snapshotTree(root));
        if (after.length > 0) problems.push(`${where}: the data root isn't the fixture as built after the put-back: ${after.join('; ')}`);
    }
}

/**
 * Publish's no-JavaScript line in the head, on its no-JavaScript screen, signed in, with REFERENCE_SERIES's edit
 * pending (withReferenceEdit). Never with a pair's headStyle, so a self-test's change to the note can't change its
 * model with it. The reference counts only where the bar is the form and holds the line: anything else is a failing
 * line, named with the screen's heading, and the hold never passes on it.
 */
async function publishNoJsLine(origin: string, viewport: { width: number; height: number }, session?: string) {
    const { value, problems } = await withReferenceEdit(async () => {
        const { context, page, timedOut } = await open(origin, '', PUBLISH_PAIR, viewport, 1, '', { js: false, session, pin: true, head: true });
        try {
            const [paint] = await page.evaluate(readPaint, [{ selector: PUBLISH_NO_JS_LINE, properties: NOTE_PAINT }]);
            const screen = await page.evaluate((bar) => ({
                bar: document.querySelector(bar)?.localName ?? null,
                heading: document.querySelector('main h1')?.textContent?.trim() ?? null,
                theme: document.documentElement.getAttribute('data-theme'),
            }), PUBLISH_BAR);
            return { paint, timedOut, ...screen };
        } finally {
            await context.close();
        }
    });
    const reference: string[] = [];
    if (value && (value.bar !== 'form' || value.paint === null)) {
        reference.push(`${PUBLISH_LINE}: not on Publish's no-JavaScript screen in the head (its bar ${value.bar === null ? 'absent' : `a ${value.bar}, not a form`}, its heading ${JSON.stringify(value.heading)}), so F12's note has nothing to hold to`);
    }
    return {
        paint: value && reference.length === 0 ? value.paint : null,
        timedOut: value?.timedOut ?? [],
        theme: value?.theme ?? null,
        problems: [...problems, ...reference],
    };
}

/**
 * The style hold (b): each of NOTE_HOLD that differs from Publish's line is a failing line. The three sanctioned
 * departures are each listed where they're what they follow, and fail where they aren't: text-align center at every
 * width, whatever Publish's is; margin-left and margin-right each the gutter, read live (`gutter`); line-height the loading label's (`label`).
 */
function holdNote(note: NoteRead, model: Record<string, string>): { failing: string[]; sanctioned: string[] } {
    const paint = note.paint;
    const failing = NOTE_HOLD.filter((property) => paint[property] !== model[property]).map(
        (property) => `F12's note ${property}: ${paint[property]}, where ${PUBLISH_LINE} has ${model[property]}`,
    );
    const sanctioned: string[] = [];
    const sides = `margin-left ${paint['margin-left']} and margin-right ${paint['margin-right']}`;
    if (note.gutter === null) failing.push(`F12's note margin-inline: ${sides}, where the head's --site-gutter isn't set, so there's nothing to pin it to`);
    else if (HORIZONTAL_MARGIN.every((property) => paint[property] === note.gutter)) {
        sanctioned.push(`F12's note's margin-inline, sanctioned: ${sides}, the head's --site-gutter here, where ${PUBLISH_LINE} has ${model['margin-left']} and ${model['margin-right']}`);
    } else failing.push(`F12's note margin-inline: ${sides}, where the head's --site-gutter here is ${note.gutter}`);
    if (note.labelLineHeight === null) failing.push(`F12's note line-height: ${paint['line-height']}, where there's no loading label (${INBOX_LABEL}) to pin it to`);
    else if (paint['line-height'] === note.labelLineHeight) {
        sanctioned.push(`F12's note's line-height, sanctioned: ${paint['line-height']}, the loading label's, where ${PUBLISH_LINE} has ${model['line-height']}`);
    } else failing.push(`F12's note line-height: ${paint['line-height']}, where the loading label it sits under has ${note.labelLineHeight}`);
    // Pinned to center, and Publish's alignment isn't held: .reason's follows the width (right, then left on a phone).
    if (paint['text-align'] === 'center') sanctioned.push("F12's note's text-align, sanctioned: center, centred under the loading label; Publish's line's alignment isn't held");
    else failing.push(`F12's note text-align must be center, at every width: it's ${paint['text-align']}`);
    return { failing, sanctioned };
}

/** One no-JavaScript Inbox cell's note: the lines it adds. */
interface NoteCheck {
    structural: string[];
    styles: string[];
    sanctioned: string[];
    timedOut: string[];
}

/** F12's note in one no-JavaScript Inbox cell (NOTE_PAGES's a and b), Publish's line read from `origin`, the head. */
async function noteCheck(head: Walked2, origin: string, viewport: { width: number; height: number }, session?: string): Promise<NoteCheck> {
    const model = await publishNoJsLine(origin, viewport, session);
    const check: NoteCheck = { structural: [...model.problems], styles: [], sanctioned: [], timedOut: model.timedOut.map((wait) => `${wait} (head, Publish's no-JavaScript screen)`) };
    if (model.paint !== null && model.theme !== 'dark') check.styles.push(`Publish's no-JavaScript screen painted ${model.theme ?? 'nothing'}, not dark`);
    const note = head.note;
    if (!note) {
        check.structural.push(`F12's note (${INBOX_NOTE}): not in the head's no-JavaScript Inbox`);
        return check;
    }
    // Painted as Publish's line, where the reference is there: its absence, or a data root that wasn't the fixture's, is
    // already a failing line (publishNoJsLine), and the hold never passes without it.
    if (model.paint === null) {
        if (check.structural.length === 0) check.structural.push(`${PUBLISH_LINE}: not read, so F12's note has nothing to hold to`);
        return check;
    }
    const held = holdNote(note, model.paint);
    check.styles.push(...held.failing);
    check.sanctioned.push(...held.sanctioned);
    return check;
}

/** A cell's comparison with its note's lines in it, where judge() counts and prints them. */
function withNote(comparison: Comparison, note: NoteCheck | null): Comparison {
    if (!note) return comparison;
    comparison.structural.push(...note.structural);
    comparison.styles.push(...note.styles);
    comparison.sanctioned.push(...note.sanctioned);
    return comparison;
}

/** Shoots `pair` from both, at every size and scale, and pins the diff; and, with `legacy`, the head on the preview's stored `charcoal`. */
const row = (label: string, size: string, width: number, scale: number, d: Diff) =>
    record(`| ${label} | ${size} ${width} | ${scale}x | ${d.count} | ${d.maxStep} | ${d.photoStep} | ${d.styles.length} | ${d.box} |`);

// --- The gate: computed style ------------------------------------------------------------------------------------

const STYLE_ROWS = path.join(OUT, 'dark-styles.rows');
const STYLE_DETAILS = path.join(OUT, 'dark-styles.details');

/** A walk of `pair` in one build: every element's computed style and box, and the tokens, from a fresh settled load. */
/**
 * The gate's named allowances (spec §10): a departure of Dark from the base, sanctioned by name, with why. None since the
 * base moved to `next` with the polish in, v2.1.0's, the fourth round's and the fifth's. Name one here for a change that means to
 * move Dark in a small way, and move the base (PARITY_BASE in .github/workflows/ci.yml) for one that changes whole pages.
 */
const ALLOWANCES: Allowance[] = [];
/** A state's own allowances, and those of the page it's a state of. On one of the gate's routes, or on any when it's left out. */
const allowancesFor = (pair: Pair, width: number, route?: string) =>
    ALLOWANCES.filter(
        (entry) =>
            (entry.page === pair.name || entry.page === pair.stateOf) &&
            (entry.width === undefined || entry.width === width) &&
            (route === undefined || entry.routes === undefined || entry.routes.includes(route)),
    );

/**
 * The box allowances for `pair` at `width` on `route`, by the paths they resolved to in the base's walk: the most a box
 * may move, and the exact move a box must make. A subtree allowance covers the element and every path under it. A path
 * that two allowances name (a state's own and its page's) takes the larger move.
 */
function geometryFor(pair: Pair, width: number, route: string, base: Walk): { allowances: Record<string, number>; shifts: Record<string, readonly [number, number]> } {
    const allowances: Record<string, number> = {};
    const shifts: Record<string, readonly [number, number]> = {};
    for (const entry of allowancesFor(pair, width, route).filter((candidate) => base.resolved[candidate.selector])) {
        const root = base.resolved[entry.selector];
        const paths = entry.subtree ? base.elements.map((element) => element.path).filter((path) => path === root || path.startsWith(`${root}>`)) : [root];
        for (const path of paths) {
            if (entry.maxDelta !== undefined) allowances[path] = Math.max(allowances[path] ?? 0, entry.maxDelta);
            if (entry.shift) shifts[path] = [entry.shift.x, entry.shift.y];
        }
    }
    return { allowances, shifts };
}

interface Walked2 {
    walk: Walk;
    /** The waits that timed out on this load: any fails the row. */
    timedOut: string[];
    /** What painted: `<html data-theme>` once the page settled. */
    theme: string | null;
    /** Next's error shell: `<html id="__next_error__">` with nothing in its body but scripts, an empty hidden div and the site's early copy. */
    shell: boolean;
    /** F12's note, read in the head's no-JavaScript Inbox loads (NOTE_PAGES), null where it's missing; left out of every other load. */
    note?: NoteRead | null;
}

/**
 * The gate's own check that the head painted Dark (the remap's review, L1): until Black's layer lands, Black computes
 * the same styles as Dark, so a route sent to `black` would otherwise pass every comparison. Its failing lines, or none.
 * One page carries no theme: the error page with no JavaScript, which is Next's own error shell, an
 * `<html id="__next_error__">` that never renders the root layout, holding the copy the site sends ahead (EarlyHtml). A
 * missing theme passes only when both builds serve that shell, and the comparison with the base is the check there. Any
 * other page with no theme fails.
 */
const paintsDark = (walked: Walked2, base?: Walked2): string[] =>
    walked.theme === 'dark' || (walked.theme === null && walked.shell && base?.theme === null && base.shell) ? [] : [`painted ${walked.theme ?? 'nothing'}, not dark`];

/** A walk of `pair` in one build: every element's computed style and box, and the tokens, from a fresh settled load. */
async function styles(
    origin: string,
    stored: string,
    pair: Pair,
    viewport: { width: number; height: number },
    tag: string,
    { js = true, session, motion, stripTheme = false }: { js?: boolean; session?: string; motion?: Motion; stripTheme?: boolean } = {},
): Promise<Walked2> {
    const head = !tag.startsWith('base');
    const css = pair.headStyle && head ? pair.headStyle : '';
    // The head's own walk alone: a warm-up of either build stays at rest.
    const { context, page, timedOut } = await open(origin, stored, pair, viewport, 1, css, { js, session, motion, pin: true, head: tag === 'head' });
    try {
        const selectors = allowancesFor(pair, viewport.width).map((entry) => entry.selector);
        // The self-test's page with its theme taken off, to show a missing theme fails anywhere but the error shell.
        if (stripTheme) await page.evaluate(() => document.documentElement.removeAttribute('data-theme'));
        const painted = await page.evaluate(() => ({
            theme: document.documentElement.getAttribute('data-theme'),
            shell:
                document.documentElement.id === '__next_error__' &&
                // Next's shell holds its scripts, some inline, one empty hidden div for its Suspense markers, and the
                // page the site sends ahead of the scripts (EarlyHtml), which brings its own styles. Nothing else in it
                // may carry text.
                [...document.body.children].every(
                    (child) =>
                        child.localName === 'script' ||
                        (child.localName === 'div' && child.hasAttribute('hidden') && child.textContent?.trim() === '') ||
                        child.matches('div[lang]:has(> style:first-child):has(> main:last-child)'),
                ) &&
                [...document.body.childNodes].every((node) => node.nodeType !== Node.TEXT_NODE || node.textContent?.trim() === ''),
        }));
        // Without JavaScript, React's late segments wait at the end of the body. Where they go is content no-JS never
        // shows, so they're put there in both builds, and the walk compares the page as it's built, not how its payload
        // split (the Inbox's rows stream one by one). 
        if (!js) await page.evaluate(completeHiddenSegments);
        const walked = await walk(page, selectors);
        // F12's note, in the same load as the walk, so its box is the one the body holds (NOTE_PAGES).
        const note = !js && head && NOTE_PAGES(pair) ? await readNote(page) : undefined;
        return { walk: walked, timedOut, ...painted, note };
    } finally {
        await context.close();
    }
}

/** Records one comparison, its failing lines and every box delta, and returns the failing lines. */
function judge(label: string, width: number, c: Comparison, timedOut: string[] = []): string[] {
    const failing = [...failures(c), ...timedOut.map((wait) => `a wait timed out: ${wait}`)];
    fs.appendFileSync(STYLE_ROWS, `| ${label} | ${width} | ${c.structural.length} | ${c.styles.length} | ${c.tokens.length} | ${c.geometry.length} | ${c.deltas.length} | ${+c.largest.toFixed(3)} | ${timedOut.length ? timedOut.join(', ') : ''} | ${c.added.length} |\n`);
    const section = (title: string, lines: string[]) => (lines.length ? `\n#### ${title}\n\n${lines.map((line) => `- \`${line}\``).join('\n')}\n` : '');
    const details =
        section('Structure', c.structural) +
        section('Styles', c.styles) +
        section('Tokens', c.tokens) +
        section('Boxes over their allowance', c.geometry) +
        section('Every box delta', c.deltas) +
        section('Waits that timed out', timedOut) +
        section('Tokens new in the head', c.added) +
        section('Sanctioned departures', c.sanctioned);
    if (details) fs.appendFileSync(STYLE_DETAILS, `\n### ${label}, ${width}\n${details}`);
    return failing;
}

/**
 * Waits, up to 30 s, until `origin`'s About carries its portrait's LQIP, and says whether it did. The server encodes it
 * last, after every variant, in the background (lib/siteConfig/portraitVariants.ts), so one just started can serve
 * About, and Home's intro, which shows the portrait too, without it for a while after the warm-up's load. A failed
 * test starts the worker again, and the servers with it, so the next pair would walk one build with the LQIP and the
 * other without it (B3's CI, and B1's). A wait that runs out fails the gate's rows, as any other wait does. Each fetch
 * gets 5 s, so a hung one can't hold the wait past its 30.
 */
async function portraitWarm(origin: string): Promise<boolean> {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
        const html = await fetch(`${origin}/about`, { signal: AbortSignal.timeout(5_000) }).then((response) => response.text(), () => '');
        if (html.includes('data:image/webp;base64,')) return true;
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return false;
}

/**
 * The properties the gate sanctions for `pair` at `width` on `route`, by the path each allowance resolved to in the base's
 * walk. The route is required, so no caller can take an allowance limited to other routes.
 * A path that two allowances name takes both their properties: a state takes its page's too, as work-focus does
 * work's `position` on the entry box its own ring departure names (B3's CI).
 */
function sanctionedFor(pair: Pair, width: number, base: Walk, route: string): Record<string, string[]> {
    const sanctioned: Record<string, string[]> = {};
    for (const entry of allowancesFor(pair, width, route).filter((candidate) => candidate.properties && base.resolved[candidate.selector])) {
        const path = base.resolved[entry.selector];
        sanctioned[path] = [...new Set([...(sanctioned[path] ?? []), ...entry.properties!])];
    }
    return sanctioned;
}

/**
 * The gate, at each size: Dark in the head against the base, element by element, in all three of Dark's routes.
 * System on a dark device and today's stored `dark` against the base on its stored `dark`; no JavaScript against the
 * base without it. A wait that times out in either build fails the row, and a head with JavaScript that doesn't
 * hydrate fails it too (its hydration wait is one of them). Home's intro has a fourth route: motion allowed, held in
 * its loading phase, System against the base's stored `dark`, where the grain and the ripples are.
 */
async function gate(pair: Pair, origins: { base: string; head: string }, cookies?: { base: string; head: string }, { portrait = false }: { portrait?: boolean } = {}) {
    // One throwaway load in each build first: a server derives some things on first ask (About's portrait LQIP), so
    // the first walk of a page could catch one build before it has them.
    for (const [origin, session] of [[origins.base, cookies?.base], [origins.head, cookies?.head]] as const) {
        await styles(origin, 'dark', pair, VIEWPORTS.desktop, 'warm-up', { session });
    }
    // On the visitor site, every page waits for the portrait's LQIP in both builds, since a restarted worker can come
    // to any of them first.
    const [baseWarm, headWarm] = portrait ? await Promise.all([portraitWarm(origins.base), portraitWarm(origins.head)]) : [true, true];
    const unwarmed = [...(baseWarm ? [] : ['portrait LQIP (base)']), ...(headWarm ? [] : ['portrait LQIP (head)'])];
    for (const [size, viewport] of Object.entries(GATE_VIEWPORTS)) {
        const base = await styles(origins.base, 'dark', pair, viewport, 'base', { session: cookies?.base });
        const baseNoJs = await styles(origins.base, '', pair, viewport, 'base', { js: false, session: cookies?.base });
        for (const [route, stored, js, against] of [
            ['System on a dark device', '', true, base],
            ['a stored `dark`', 'dark', true, base],
            ['no JavaScript', '', false, baseNoJs],
        ] as const) {
            const head = await styles(origins.head, stored, pair, viewport, 'head', { js, session: cookies?.head });
            // F12's note, in every no-JavaScript cell of the Inbox's pairs: its presence and its hold.
            const note = route === 'no JavaScript' && NOTE_PAGES(pair) ? await noteCheck(head, origins.head, viewport, cookies?.head) : null;
            const { allowances, shifts } = geometryFor(pair, viewport.width, route, against.walk);
            const sanctioned = sanctionedFor(pair, viewport.width, against.walk, route);
            const timedOut = [...unwarmed, ...against.timedOut.map((wait) => `${wait} (base)`), ...head.timedOut.map((wait) => `${wait} (head)`), ...(note?.timedOut ?? [])];
            const comparison = withNote(compare(against.walk, head.walk, allowances, sanctioned, shifts), note);
            const failing = [...judge(`${pair.name}, ${route}`, viewport.width, comparison, timedOut), ...paintsDark(head, against)];
            expect.soft(failing, `${pair.name} at ${size} ${viewport.width}, ${route}: computed style against the base`).toEqual([]);
        }
        if (pair.intro) {
            const route = 'motion allowed, in the loading phase';
            const against = await styles(origins.base, 'dark', pair, viewport, 'base', { motion: LOADING });
            const head = await styles(origins.head, '', pair, viewport, 'head', { motion: LOADING });
            const timedOut = [...unwarmed, ...against.timedOut.map((wait) => `${wait} (base)`), ...head.timedOut.map((wait) => `${wait} (head)`)];
            const failing = [...judge(`${pair.name}, ${route}`, viewport.width, compare(against.walk, head.walk), timedOut), ...paintsDark(head, against)];
            expect.soft(failing, `${pair.name} at ${size} ${viewport.width}, ${route}: computed style against the base`).toEqual([]);
        }
    }
}

/**
 * The gate (`gate`, computed style), then the pixel report (both passes, at every size and scale): not a gate, since
 * the base doesn't render the same pixels twice, but recorded, with the base against itself, for what only pixels show.
 */
function parity(group: string, pairs: Pair[], origins: () => { base: string; head: string }, options: { legacy?: boolean; session?: () => { base: string; head: string }; portrait?: boolean } = {}) {
    for (const pair of pairs) {
        test(`${group}: ${pair.name}`, async () => {
            const { base, head } = origins();
            const cookies = pair.session ? options.session!() : undefined;
            await gate(pair, { base, head }, cookies, { portrait: options.portrait });
            if (pair.gateOnly) return;
            for (const [size, viewport] of Object.entries(VIEWPORTS)) {
                for (const scale of SCALES) {
                    const name = `${pair.name}-${viewport.width}-${scale}x`;
                    const before = await shoot(base, 'dark', pair, viewport, scale, 'base', cookies?.base);
                    row(`${pair.name}, the base against itself`, size, viewport.width, scale, await diff(before, await shoot(base, 'dark', pair, viewport, scale, 'base-again', cookies?.base), scale, `${name}-base-against-itself`));
                    row(pair.name, size, viewport.width, scale, await diff(before, await shoot(head, 'dark', pair, viewport, scale, 'head', cookies?.head), scale, name));
                    if (options.legacy && scale === 1) {
                        row(`${pair.name}, head on stored \`charcoal\``, size, viewport.width, 1, await diff(before, await shoot(head, 'charcoal', pair, viewport, scale, 'head-legacy-charcoal', cookies?.head), scale, `${name}-legacy-charcoal`));
                    }
                }
            }
        });
    }
}

/** The base checkout's commit, for the report. */
function baseCommit(): string {
    const head = spawnSync('git', ['rev-parse', '--short=8', 'HEAD'], { cwd: BASE, encoding: 'utf8' });
    return head.status === 0 ? head.stdout.trim() : String(BASE);
}

// --- Fixtures and rounds -----------------------------------------------------------------------------------------

let temp = '';
let siteConfig = '';
let library = '';
let visitorRoot = '';
let inbox: InboxFixture | undefined;
let secrets: TestCuratorSecrets | undefined;
const port = (index: number): number | null => pinned[index] ?? null;

test.beforeAll(async () => {
    fs.mkdirSync(OUT, { recursive: true });
    temp = fs.mkdtempSync(path.join(os.tmpdir(), 'themes-parity-'));
    siteConfig = path.join(temp, 'site-config');
    library = path.join(temp, 'library');
    fs.mkdirSync(siteConfig);
    fs.mkdirSync(library);
    const written = spawnSync(process.execPath, [path.join(HEAD, 'node_modules', 'tsx', 'dist', 'cli.mjs'), 'e2e/support/write-site-config.ts', siteConfig], { cwd: HEAD, encoding: 'utf8' });
    if (written.status !== 0) throw new Error(`write-site-config failed: ${written.stderr}`);
    visitorRoot = path.join(temp, 'visitor');
    await publishHomeFixture(visitorRoot);
    browser = await chromium.launch();
});

test.afterAll(async () => {
    await browser?.close();
    await inbox?.cleanup();
    secrets?.cleanup();
    // Nothing is deleted on a machine with a Trash: the run's fixtures go there. CI's runner is thrown away whole.
    const trash = path.join(os.homedir(), '.Trash');
    try {
        if (temp && fs.existsSync(trash)) fs.renameSync(temp, path.join(trash, `${path.basename(temp)}-${Date.now()}`));
        else if (temp && process.env.CI) fs.rmSync(temp, { recursive: true, force: true });
    } catch {
        // On another volume than the Trash (EXDEV): it stays where it is.
    }
    const read = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
    fs.writeFileSync(
        path.join(OUT, 'dark-parity.md'),
        [
            '# Dark against the base',
            '',
            `Base: \`${baseCommit()}\`.`,
            '',
            '## The gate: computed style',
            '',
            "Every element under body (and in the curator's preview frame), matched by tag and nth-of-type, its ::before and ::after, and the custom properties on :root and body, in the head's Dark against the base, at 1440, 1024 and 390, in Dark's three routes, with Home's intro also in its loading phase with motion allowed, and hover and focus on the nav links, Home's controls, About's links and the Inbox's rows and buttons. The theme control is left out with its subtree. Structure, styles, base tokens, any box that moved and any wait that timed out fail; every box delta and the tokens new in the head are listed below.",
            '',
            '| Page, route | Width | Structure | Styles | Tokens | Boxes over allowance | Box deltas | Largest delta (px) | Waits timed out | New tokens |',
            '|---|---|---|---|---|---|---|---|---|---|',
            read(STYLE_ROWS).trimEnd(),
            '',
            read(STYLE_DETAILS) ? `## The gate's details\n${read(STYLE_DETAILS)}` : '',
            '',
            '## The pixel report (not a gate)',
            '',
            `Chrome (pass 1, every photograph taken out, or a checkerboard on a page with glass): pixels differing outside the theme controls' boxes. Photo (pass 2, only the photographs): the largest channel step inside their boxes; up to ${PHOTO_STEP} is invisible in a photograph. Compositing: photographs whose opacity, filter or blend (or an ancestor's) differ. The base against itself shows what the base doesn't repeat.`,
            '',
            '| Page | Viewport | Scale | Chrome pixels | Chrome max step | Photo max step | Compositing diffs | Where (chrome) |',
            '|---|---|---|---|---|---|---|---|',
            read(ROWS).trimEnd(),
            read(RECTS) ? `\n## Boxes, unrounded (x y width height, CSS px)\n\n| Page | Viewport | Shot | Selector | Box |\n|---|---|---|---|---|\n${read(RECTS)}` : '',
        ].join('\n'),
    );
});

test.describe('the visitor site', () => {
    const servers: Server[] = [];
    let visitor = { base: '', head: '' };

    // Both builds on the published Home fixture, so every visitor pair is the catalog site in both.
    test.beforeAll(async () => {
        const catalog = { PHOTOGRAPHY_LIBRARY_DIR: library, PHOTOGRAPHY_SITE_CONFIG_DIR: siteConfig, PHOTOGRAPHY_DATA_DIR: visitorRoot };
        const [a, b] = [port(0), port(1)];
        const started = await Promise.all([serve(BASE!, a, catalog, '/api/ready'), serve(HEAD, b, catalog, '/api/ready')]);
        servers.push(...started);
        visitor = { base: started[0].origin, head: started[1].origin };
    });

    test.afterAll(async () => {
        await Promise.all(servers.map((server) => server.stop()));
    });

    parity('visitor', VISITOR, () => visitor, { legacy: true, portrait: true });

    // Once, for the record (R2-P2-2): with the scrim on a layer of its own in both builds, does Home's old raster step
    // with its chrome show?
    test('diagnosis: Home with its chrome, with the scrim on its own layer', async () => {
        const pair: Pair = {
            name: 'home-chrome-will-change',
            url: '/',
            act: async (page) => {
                await page.addStyleTag({ content: '[class*=vignette]{will-change:transform}' });
                await revealChrome(page);
            },
        };
        const viewport = VIEWPORTS.desktop;
        const result = await diff(await shoot(visitor.base, 'dark', pair, viewport, 1, 'base'), await shoot(visitor.head, 'dark', pair, viewport, 1, 'head'), 1, 'home-chrome-will-change');
        row('home-chrome, the scrim on its own layer (diagnosis)', 'desktop', 1440, 1, result);
        test.info().annotations.push({ type: 'diagnosis', description: `${result.count} pixels differ, max step ${result.maxStep}` });
    });

    // The gate sees what it claims to: each of these, injected into the head, must fail it. Recorded, and asserted.
    const hoverNavLink = (page: Page) => page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Work', exact: true }).hover();
    for (const [name, url, headStyle, act, motion, ...rest] of [
        ["Home's scrim, +1 on one channel", '/', '[class*="vignette"]{background:linear-gradient(90deg,rgb(9 10 9/.9) 0%,rgb(9 10 9/.46) 38%,rgb(9 10 9/.08) 70%)!important}', revealChrome, undefined],
        ['the glass blur at 13px', '/', 'nav[data-glass]{backdrop-filter:blur(13px)!important}', revealChrome, undefined],
        ["a photograph's opacity at .96", '/work', 'main img{opacity:.96!important}', undefined, undefined],
        ['--gah-ink, +1 on one channel', '/work', ':root{--gah-ink:#f4f6f6!important}', undefined, undefined],
        // The radius is the frame's, the photo's material (spec §2), so the cover's frame on a series page.
        ["a photograph's corners square", series, '[class*="coverFrame"]{border-radius:0!important}', undefined, undefined],
        // About's own link labels, under main, and not the nav's (#122's Delta 3 nit): only the labels may differ.
        ["About's link underlines red", '/about', 'main a [class*="label"]{text-decoration-color:red!important}', undefined, undefined, { within: '>main:nth-of-type(', property: 'text-decoration-color' }],
        ['a hovered nav link white', '/work', 'nav a:hover{color:#fff!important}', hoverNavLink, undefined],
        ["the intro's grain at .12, with motion allowed", '/', '[class*="grainTexture"]{opacity:.12!important}', undefined, LOADING],
        ["Home's control hover, with motion allowed", '/', '[class*="_button"]:hover{color:#fff!important;background:rgb(255 0 0/.5)!important}', async (page: Page) => {
            await revealChrome(page);
            await hoverOn(homeNext(page));
        }, SETTLED],
        // Work's title link, whose ::after is the whole entry's target: a paint of its own at rest must be seen as itself.
        ["Work's title link's ::after painting at rest", '/work', 'main ul li h2 a::after{background:rgb(255 0 0/.5)!important}', undefined, undefined, { seen: '::after background-color: ' }],
        ["Work's title link's border", '/work', 'main ul li h2 a{border-bottom:1px solid!important}', undefined, undefined, { seen: ' border-bottom-width: ' }],
        // The Viewer's own theme tokens ride its module (themes PR 4): one leaking into Dark must fail it.
        ["the Viewer's bar tint gone", `${series}/photo/${HOME_OPENING}`, '[data-surface="viewer"]{--cc-chrome:#0000!important}', undefined, undefined],
        ["the Viewer heading's title red", `${series}/photo/${HOME_OPENING}`, '[data-surface="viewer"] header h1 > span{color:rgb(255 0 0)!important}', undefined, undefined, { seen: '>span:nth-of-type(1) color: ' }],
        // #178's two states, reached by a move: a change to each must be seen there.
        ["the offline notice's edge red", `${series}/photo/${HOME_OPENING}`, '[data-viewer-offline]{border-color:rgb(255 0 0)!important}', offlineNext, undefined, { seen: ' border-top-color: ' }],
        ["ViewerUnavailable's words in the full ink", `${series}/photo/${HOME_OPENING}`, '[data-viewer-unavailable]>p{color:var(--cc-ink)!important}', unavailableMove, undefined, { seen: ' color: ' }],
    ] as const) {
        const only = rest[0] && 'within' in rest[0] ? (rest[0] as { within: string; property: string }) : null;
        const seen = rest[0] && 'seen' in rest[0] ? (rest[0] as { seen: string }).seen : null;
        test(`self-test: ${name} in the head fails the gate`, async () => {
            const pair: Pair = {
                name: `self-test, ${name}`,
                url,
                headStyle,
                act,
                motion,
                ...(url === '/work' && { stateOf: 'work' }),
            };
            const viewport = VIEWPORTS.desktop;
            const [base, head] = [await styles(visitor.base, 'dark', pair, viewport, 'base'), await styles(visitor.head, 'dark', pair, viewport, 'head')];
            // Both on a stored `dark`, the gate's route of that name.
            const comparison = compare(base.walk, head.walk, {}, sanctionedFor(pair, viewport.width, base.walk, 'a stored `dark`'));
            judge(pair.name, viewport.width, comparison, [...base.timedOut, ...head.timedOut]);
            // Seen as the change itself, in a style or a token, on loads that settled.
            expect(comparison.styles.length + comparison.tokens.length, `${name}: the computed-style gate sees it`).toBeGreaterThan(0);
            if (seen) expect(comparison.styles.filter((line) => line.includes(seen)).length, `${name}: seen as ${seen}`).toBeGreaterThan(0);
            if (only) {
                // Seen where it was put, and nowhere else.
                expect(comparison.styles.filter((line) => line.includes(only.property)).length, `${name}: seen as ${only.property}`).toBeGreaterThan(0);
                expect(comparison.styles.filter((line) => !line.includes(only.within)), `${name}: seen only under ${only.within}`).toEqual([]);
            }
            expect([...base.timedOut, ...head.timedOut], `${name}: both loads settled`).toEqual([]);
        });
    }

    // The offline notice's gate pair compares the rest of the page: a notice that took room in the stage's row would move
    // the reading area under it, and must fail the gate by its boxes.
    test('self-test: an offline notice that takes room in the head fails the gate', async () => {
        const offline = VISITOR.find((candidate) => candidate.name === 'viewer-offline')!;
        const pair: Pair = { ...offline, name: 'self-test, the offline notice taking room', headStyle: '[data-viewer-offline]{margin-top:1200px!important}' };
        const viewport = VIEWPORTS.desktop;
        const route = 'a stored `dark`';
        const [base, head] = [await styles(visitor.base, 'dark', pair, viewport, 'base'), await styles(visitor.head, 'dark', pair, viewport, 'head')];
        expect([...base.timedOut, ...head.timedOut], 'both loads settled').toEqual([]);
        const { allowances, shifts } = geometryFor(pair, viewport.width, route, base.walk);
        const comparison = compare(base.walk, head.walk, allowances, sanctionedFor(pair, viewport.width, base.walk, route), shifts);
        judge(pair.name, viewport.width, comparison);
        expect(comparison.geometry.length, 'the gate sees the reading area move').toBeGreaterThan(0);
    });

    // Work's reveal (#171): keyboard focus on an entry scrolls it into the room between html's scroll paddings. A px
    // more or less on the room's foot padding scrolls it a px more or less, and the gate must see it, and nothing else.
    for (const [moved, padding] of [
        ['1 px more', 'calc(8rem + 1px)'],
        ['1 px less', 'calc(8rem - 1px)'],
    ] as const) {
        test(`self-test: Work's reveal ${moved} in the head fails the gate`, async () => {
            // The last entry, which starts past the screen's foot, so the reveal has to scroll. html isn't walked, so the padding
            // is seen only through the scroll it changes.
            const pair: Pair = {
                name: `self-test, Work's reveal ${moved}`,
                url: '/work',
                headStyle: `html{scroll-padding-bottom:${padding}!important}`,
                act: async (page) => {
                    await page.keyboard.press('Shift');
                    await focusInPlace(page.locator('main ul li h2 a').last());
                },
            };
            const viewport = VIEWPORTS.phone;
            const [base, head] = [await styles(visitor.base, 'dark', pair, viewport, 'base'), await styles(visitor.head, '', pair, viewport, 'head')];
            expect([...base.timedOut, ...head.timedOut], 'both loads settled').toEqual([]);
            const comparison = compare(base.walk, head.walk);
            judge(`self-test, Work's reveal ${moved}`, viewport.width, comparison);
            expect(comparison.geometry.length, `the gate sees a reveal ${moved}`).toBeGreaterThan(0);
            expect(comparison.geometry.filter((line) => !line.includes('(1 px)')), 'every box moved by 1 px').toEqual([]);
            expect([...comparison.structural, ...comparison.styles, ...comparison.tokens], 'and nothing else differs').toEqual([]);
        });
    }

    // Black's page must never pass as Dark (the remap's review, L1): the head on a stored `black` fails both the gate's
    // paint check and its comparison, since Black's layer computes its own styles and tokens.
    test("self-test: Black's page in the head fails the gate as Dark", async () => {
        const pair: Pair = { name: "self-test, Black's page", url: '/work', stateOf: 'work' };
        const viewport = VIEWPORTS.desktop;
        const [base, head] = [await styles(visitor.base, 'dark', pair, viewport, 'base'), await styles(visitor.head, 'black', pair, viewport, 'head')];
        expect([...base.timedOut, ...head.timedOut], 'both loads settled').toEqual([]);
        expect(paintsDark(head), 'the gate sees Black').toEqual(['painted black, not dark']);
        // The head on a stored theme with JavaScript, against the base's stored `dark`: the gate's stored route.
        const comparison = compare(base.walk, head.walk, {}, sanctionedFor(pair, viewport.width, base.walk, 'a stored `dark`'));
        expect(comparison.styles.length + comparison.tokens.length, "the comparison sees Black's styles too").toBeGreaterThan(0);
        // And a Dark head passes the same check, so the check isn't failing everything.
        expect(paintsDark(await styles(visitor.head, 'dark', pair, viewport, 'head')), 'a Dark head passes it').toEqual([]);
        // A missing theme passes only on Next's error shell: a normal page with its theme taken off fails, even
        // against a base with none either.
        const [bare, bareBase] = [await styles(visitor.head, 'dark', pair, viewport, 'head', { stripTheme: true }), await styles(visitor.base, 'dark', pair, viewport, 'base', { stripTheme: true })];
        expect([bare.theme, bare.shell, bareBase.shell], 'the stripped pages are normal pages with no theme').toEqual([null, false, false]);
        expect(paintsDark(bare, bareBase), 'a normal page with no theme fails').toEqual(['painted nothing, not dark']);
    });
});

test.describe('the curator and its 503', () => {
    const servers: Server[] = [];
    let curator = { base: '', head: '' };
    let broken = { base: '', head: '' };
    const cookies = { base: '', head: '' };

    test.beforeAll(async () => {
        inbox = await createInboxFixture();
        await openInboxItems(inbox);
        secrets = await makeCuratorSecrets();
        const [a, b, c, d] = [port(0), port(1), port(2), port(3)];
        const env = (listen: number, secretEnv: Record<string, string>) => ({
            PHOTOGRAPHY_LIBRARY_DIR: inbox!.library,
            PHOTOGRAPHY_SITE_CONFIG_DIR: siteConfig,
            PHOTOGRAPHY_DATA_DIR: inbox!.root,
            CURATION_ENABLED: 'true',
            CURATOR_TUNNEL_PORT: String(listen),
            ...secretEnv,
        });
        const signedIn = secrets.env;
        const missing = { CURATOR_PASSPHRASE_HASH_FILE: path.join(temp, 'no-such.hash'), CURATOR_SESSION_SECRET_FILE: path.join(temp, 'no-such.key') };
        const started = await Promise.all([
            serve(BASE!, a, (listen) => env(listen, signedIn), '/curation/login'),
            serve(HEAD, b, (listen) => env(listen, signedIn), '/curation/login'),
            serve(BASE!, c, (listen) => env(listen, missing), '/curation/login', 503),
            serve(HEAD, d, (listen) => env(listen, missing), '/curation/login', 503),
        ]);
        servers.push(...started);
        curator = { base: started[0].origin, head: started[1].origin };
        broken = { base: started[2].origin, head: started[3].origin };
        // One session per server, signed in through its own form, as the owner does.
        for (const which of ['base', 'head'] as const) {
            const context = await browser.newContext();
            const page = await context.newPage();
            await page.goto(`${curator[which]}/curation/login`);
            await page.waitForSelector('html[data-hydrated]');
            await page.getByLabel('Passphrase').fill(secrets.passphrase);
            await page.getByRole('button', { name: 'Sign in' }).click();
            await page.waitForURL(`${curator[which]}/curation`);
            cookies[which] = JSON.stringify((await context.cookies()).map(({ name, value }) => ({ name, value })));
            await context.close();
        }
        // The fixture as the run built it, items opened and both curators signed in: what F12's reference edit is held to
        // before and after (withReferenceEdit).
        inboxBuilt = snapshotTree(inbox!.root);
    });

    test.afterAll(async () => {
        await Promise.all(servers.map((server) => server.stop()));
    });

    // The self-test for the Inbox's own hydration wait: it passes on the base, and fails by name
    // on the head when a form is kept waiting, or one React never claimed is there.
    test('self-test: the Inbox act fails by name when a form never hydrates, and passes on the base', async () => {
        const load = async (which: 'base' | 'head') => {
            const context = await browser.newContext({ viewport: VIEWPORTS.desktop, colorScheme: 'dark', reducedMotion: 'reduce' });
            await context.addCookies(JSON.parse(cookies[which]).map((cookie: { name: string; value: string }) => ({ ...cookie, url: curator[which] })));
            const page = await context.newPage();
            await page.goto(`${curator[which]}/curation/inbox`);
            await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
            return { context, page };
        };
        const base = await load('base');
        try {
            await inboxIn(base.page);
        } finally {
            await base.context.close();
        }
        for (const [form, reason] of [
            ['<form aria-label="Kept waiting" data-submit-gate="waiting"></form>', /^The Inbox didn't hydrate within \d+ ms: an Inbox form kept waiting: Kept waiting$/],
            ['<form aria-label="Never claimed"></form>', /^The Inbox didn't hydrate within \d+ ms: an Inbox form was never claimed by React: Never claimed$/],
        ] as const) {
            const head = await load('head');
            try {
                await inboxIn(head.page);
                // A form the server never sent and React never saw, put where the Inbox's forms are.
                await head.page.evaluate((html) => document.querySelector('main')!.insertAdjacentHTML('beforeend', html), form);
                await expect(inboxIn(head.page, { timeout: 3000 })).rejects.toThrow(reason);
            } finally {
                await head.context.close();
            }
        }
    });

    // F12's note (NOTE_PAGES) sees what it claims to: each of these, in the head's no-JavaScript Inbox only, must fail
    // the gate's no-JavaScript cell, seen as itself, on loads that settled, with Publish's line there to hold the note
    // to. The colour is Dark's --gah-ink-muted
    // (styles/tokens.css), +1 on blue.
    // The missing note is taken out of the DOM, since the hold doesn't read display, at every size, as the gate holds it.
    // The two pinned departures are off their pins at every size, where the gutter and the label are read live: the
    // margin-inline 1 px past the gutter on each side, and the line-height 0.1 px past the label's (1.6em, at the note's
    // and the label's one size). The note
    // left-aligned fails its pin to center, at 390, where Publish's line is left-aligned too, and at 1440.
    const inboxAtRest = CURATOR.find((candidate) => candidate.name === 'inbox')!;
    const removeNote = (page: Page) => page.evaluate((selector) => document.querySelector(selector)?.remove(), INBOX_NOTE);
    for (const [name, change, seen, sizes] of [
        ["1 px of padding on F12's note", { headStyle: `${INBOX_NOTE}{padding-top:1px!important}` }, "F12's note padding-top: 1px,", [VIEWPORTS.phone]],
        ["1 px more margin under the Inbox's loading label", { headStyle: 'body [role="status"]:has(+ noscript){margin-bottom:calc(0.5rem + 1px)!important}' }, 'body: ', [VIEWPORTS.phone]],
        ["F12's note's colour 1/255 off", { headStyle: `${INBOX_NOTE}{color:rgba(244, 246, 246, 0.62)!important}` }, "F12's note color: rgba(244, 246, 246, 0.62),", [VIEWPORTS.phone]],
        ["no F12 note", { headNoJsAct: removeNote }, `F12's note (${INBOX_NOTE}): not in the head`, Object.values(GATE_VIEWPORTS)],
        ["F12's note's margin-inline 1 px off the gutter", { headStyle: `${INBOX_NOTE}{margin-inline:calc(var(--site-gutter) + 1px)!important}` }, "F12's note margin-inline:", Object.values(GATE_VIEWPORTS)],
        ["F12's note's line-height 0.1 px off the loading label's", { headStyle: `${INBOX_NOTE}{line-height:calc(1.6em + 0.1px)!important}` }, "F12's note line-height:", Object.values(GATE_VIEWPORTS)],
        ["F12's note left-aligned", { headStyle: `${INBOX_NOTE}{text-align:left!important}` }, "F12's note text-align must be center", [VIEWPORTS.phone, VIEWPORTS.desktop]],
    ] as const) {
        test(`self-test: ${name} in the head's no-JavaScript Inbox fails the gate`, async () => {
            const pair: Pair = { ...inboxAtRest, name: `self-test, ${name}`, stateOf: 'inbox', ...change };
            const route = 'no JavaScript';
            for (const viewport of sizes) {
                const base = await styles(curator.base, '', pair, viewport, 'base', { js: false, session: cookies.base });
                const head = await styles(curator.head, '', pair, viewport, 'head', { js: false, session: cookies.head });
                const note = await noteCheck(head, curator.head, viewport, cookies.head);
                const { allowances, shifts } = geometryFor(pair, viewport.width, route, base.walk);
                const comparison = withNote(compare(base.walk, head.walk, allowances, sanctionedFor(pair, viewport.width, base.walk, route), shifts), note);
                const failing = judge(`${pair.name}, ${route}`, viewport.width, comparison, [...base.timedOut, ...head.timedOut, ...note.timedOut]);
                const at = `${name} at ${viewport.width}`;
                expect(failing.filter((line) => line.includes(seen)).length, `${at}: seen as ${seen}`).toBeGreaterThan(0);
                expect(failing.filter((line) => line.startsWith('a wait timed out') || line.startsWith(`${PUBLISH_LINE}:`) || line.startsWith("F12's reference edit")), `${at}: every load settled, Publish's line is there, and the data root is the fixture's`).toEqual([]);
            }
        });
    }

    parity('curator', CURATOR, () => curator, { legacy: true, session: () => cookies });
    parity('curator', [{ name: '503', url: '/curation/login', bare: true }], () => broken, { legacy: true });
});

test.describe('the error page', () => {
    const servers: Server[] = [];
    let failing = { base: '', head: '' };

    test.beforeAll(async () => {
        // A catalog whose active pointer is damaged: the site has cut over and can't read it, so a page throws and the
        // visitor gets app/error.tsx.
        const root = path.join(temp, 'damaged');
        fs.mkdirSync(path.join(root, 'catalog', 'active'), { recursive: true });
        fs.writeFileSync(path.join(root, 'catalog', 'active', 'v1.json'), 'not a pointer');
        const env = { PHOTOGRAPHY_LIBRARY_DIR: library, PHOTOGRAPHY_SITE_CONFIG_DIR: siteConfig, PHOTOGRAPHY_DATA_DIR: root };
        const [a, b] = [port(0), port(1)];
        const started = await Promise.all([serve(BASE!, a, env, '/work', 500), serve(HEAD, b, env, '/work', 500)]);
        servers.push(...started);
        failing = { base: started[0].origin, head: started[1].origin };
    });

    test.afterAll(async () => {
        await Promise.all(servers.map((server) => server.stop()));
    });

    parity('visitor', [{ name: 'error', url: '/work', measure: ['nav [class*="monogram"]', 'nav [class*="_end"]', '[data-theme-control], nav button'] }], () => failing, { legacy: true });
});
