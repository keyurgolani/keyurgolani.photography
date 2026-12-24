'use client';

import { useEffect, useRef, useState } from 'react';
import styles from './PreviewFrame.module.css';

export interface PreviewFrameProps {
    /** The preview's visitor site, `/curation/preview/<draftId>/site` or a page under it. Same-origin. */
    src: string;
    /** The frame's height, any CSS length. Fills the rest of the viewport by default. */
    height?: string;
    /**
     * False makes the iframe inert, for the Publish screen's panel: out of the
     * Tab order and the accessibility tree, a picture of the site, with "Open
     * full preview" as the way in (16-3, decision 4). `tabindex="-1"` alone
     * would leave the site's links focusable inside a frame no key reaches,
     * which axe refuses (frame-focusable-content). Defaults to true, as the
     * full-page preview has it.
     */
    focusable?: boolean;
    /** The toolbar's marker. "Preview · not public" by default; the Publish screen's live states pass "Live, revision N". */
    marker?: string;
    /** The iframe's title, in the embedding state's terms. */
    title?: string;
    /**
     * True when another region already names the frame (the Publish screen's
     * "Visitor preview" panel). The frame then drops its own region label, so
     * a screen reader doesn't hear two regions with one name, and the marker
     * takes the panel's inset, not the site gutter.
     */
    embedded?: boolean;
    /**
     * An element of the framed page to bring to the top of the frame once it
     * loads, such as a series page's `photo-<photoId>` entry. Only the
     * frame's own window scrolls, never the page around it, which a
     * `#fragment` in `src` would do (16-3, round 2 of the mockup).
     */
    scrollToId?: string;
    /**
     * A9 (#182): the full preview's toolbar. `presets` adds Fit the window,
     * Desktop (1440 × 900) and Mobile (390 × 844), which change the frame's
     * size only, scaled down to fit; `draftHash` shows the draft's short hash;
     * `backHref` is "Back to Publish". The Publish screen's panel has none,
     * and a phone's window has the marker and the way back alone.
     */
    presets?: boolean;
    draftHash?: string;
    backHref?: string;
}

type Preset = 'fit' | 'desktop' | 'mobile';
const SIZES: Record<Exclude<Preset, 'fit'>, { width: number; height: number; label: string }> = {
    desktop: { width: 1440, height: 900, label: 'Desktop' },
    mobile: { width: 390, height: 844, label: 'Mobile' },
};

/** Where the toolbar has no presets: a phone's window, held either way (PreviewFrame.module.css). */
const PHONE = '(max-width: 39.99rem), (max-height: 29.99rem)';

/** How far a preset's frame scales down to fit `box`, never up. */
function fitScale(box: { width: number; height: number }, size: { width: number; height: number }): number {
    if (box.width <= 0 || box.height <= 0) return 1;
    return Math.min(1, box.width / size.width, box.height / size.height);
}

/** How long a framed page may take to render the element it should show, such as a series page fetching its next entries. */
const SCROLL_WAIT_MS = 5000;

/**
 * Ends the picture under the last photograph and words that show whole, so its lower edge never cuts through a line or
 * a print. Only what's drawn is clipped: the frame keeps its size, so nothing on either page moves. A photograph taller
 * than the frame has nothing whole to end on, and stays as it is.
 */
function endOnWholeRow(frame: HTMLIFrameElement): void {
    const doc = frame.contentDocument;
    const height = frame.clientHeight;
    if (!doc || height === 0) return;
    const boxes = [...doc.querySelectorAll('[id^="photo-"], #series-cover')].map((entry) => (entry.closest('li, figure') ?? entry).getBoundingClientRect());
    const cut = Math.min(height, ...boxes.filter((box) => box.top < height && box.bottom > height).map((box) => box.top));
    const end = Math.max(0, ...boxes.filter((box) => box.top >= 0 && box.bottom <= cut).map((box) => box.bottom));
    // The words' own room under them, so a letter's tail isn't shaved.
    frame.style.clipPath = end > 0 && end + 8 < height ? `inset(0 0 ${Math.floor(height - end - 8)}px)` : '';
}

/** Scrolls the frame's own window to `id`, now or once the framed page renders it. Returns a cleanup. */
function scrollFrameTo(frame: HTMLIFrameElement, id: string): () => void {
    const win = frame.contentWindow;
    const doc = frame.contentDocument;
    if (!win || !doc?.body) return () => undefined;
    const place = () => {
        const element = doc.getElementById(id);
        if (!element) return false;
        win.scrollTo({ top: element.getBoundingClientRect().top + win.scrollY - 16, behavior: 'instant' });
        endOnWholeRow(frame);
        return true;
    };
    // Its fonts, more of the page or a turned phone can move the rows once it's placed.
    const settle = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => void place());
    settle?.observe(frame);
    settle?.observe(doc.body);
    if (place()) return () => settle?.disconnect();
    // The framed page's own MutationObserver, so it watches that document from its own realm.
    const Observer = (win as Window & typeof globalThis).MutationObserver;
    const observer = new Observer(() => {
        if (place()) observer.disconnect();
    });
    observer.observe(doc.body, { childList: true, subtree: true });
    const timer = win.setTimeout(() => observer.disconnect(), SCROLL_WAIT_MS);
    return () => {
        settle?.disconnect();
        observer.disconnect();
        win.clearTimeout(timer);
    };
}

/**
 * #16's curator frame: the "Preview · not public" marker on a toolbar above
 * a same-origin iframe of the draft's visitor site. The marker sits outside
 * the visitor viewport, so the site inside renders as visitors get it, and
 * idle Home stays photo-only (#18). Only the site subtree may be framed
 * (`frame-ancestors 'self'`), so the frame itself can't be. The full-page
 * preview renders it alone, and #16's Publish screen embeds it as its
 * visitor preview panel.
 */
export default function PreviewFrame({ src, height, focusable = true, marker = 'Preview · not public', title = 'Visitor preview of the draft catalog', embedded = false, scrollToId, presets = false, draftHash, backHref }: PreviewFrameProps) {
    const Frame = embedded ? 'div' : 'section';
    const ref = useRef<HTMLIFrameElement>(null);
    const stage = useRef<HTMLDivElement>(null);
    const [preset, setPreset] = useState<Preset>('fit');
    const [scale, setScale] = useState(1);
    const size = preset === 'fit' ? null : SIZES[preset];
    // A window made a phone's keeps no size its bar can't change back.
    useEffect(() => {
        const phone = window.matchMedia?.(PHONE);
        if (!phone) return;
        const fit = () => {
            if (phone.matches) setPreset('fit');
        };
        phone.addEventListener('change', fit);
        return () => phone.removeEventListener('change', fit);
    }, []);
    useEffect(() => {
        const box = stage.current;
        if (!size || !box) return;
        const measure = () => setScale(fitScale({ width: box.clientWidth, height: box.clientHeight }, size));
        measure();
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(measure);
        observer.observe(box);
        return () => observer.disconnect();
    }, [size]);
    useEffect(() => {
        const frame = ref.current;
        if (!frame || !scrollToId) return;
        let cleanup = () => {};
        const onLoad = () => {
            cleanup();
            cleanup = scrollFrameTo(frame, scrollToId);
        };
        // The frame can finish loading before this runs, so a loaded frame is placed now.
        if (frame.contentDocument?.readyState === 'complete' && frame.contentWindow?.location.href !== 'about:blank') onLoad();
        frame.addEventListener('load', onLoad);
        return () => {
            frame.removeEventListener('load', onLoad);
            cleanup();
        };
    }, [src, scrollToId]);
    const sized = size ? { width: `${size.width}px`, height: `${size.height}px`, flex: 'none', ...(scale < 1 ? { transform: `scale(${scale})`, transformOrigin: 'top left' } : {}) } : undefined;
    const iframe = <iframe ref={ref} className={styles.site} src={src} title={title} referrerPolicy="no-referrer" inert={!focusable || undefined} style={sized} />;
    // A preset's frame keeps its own size, scaled into a box that takes the scaled size, so the page around it lays out as it
    // looks. The wrappers are there from the first render, so a new preset resizes the same iframe and never reloads it.
    const site = presets ? (
        <div ref={stage} className={styles.stage} data-preset={preset}>
            <div className={styles.sizer} style={size ? { width: `${Math.round(size.width * scale)}px`, height: `${Math.round(size.height * scale)}px` } : undefined}>
                {iframe}
            </div>
        </div>
    ) : (
        iframe
    );
    return (
        <Frame className={styles.frame} aria-label={embedded ? undefined : 'Visitor preview'} data-embedded={embedded ? 'true' : undefined} style={height ? { height } : undefined}>
            {/* A <p>, as before A9, holding phrasing content only, so the Publish panel's markup is what it was (Dark parity). */}
            <p className={styles.toolbar}>
                <span className={styles.marker}>{marker}</span>
                {draftHash ? <span className={styles.hash}>Draft {draftHash}</span> : null}
                {presets ? (
                    // Contract rule 1: an in-page choice is a button with aria-pressed, each a 44 px target with the focus token.
                    <span className={styles.presets} role="group" aria-label="Frame size">
                        <button type="button" className={styles.preset} aria-pressed={preset === 'fit'} onClick={() => setPreset('fit')}>
                            Fit the window
                        </button>
                        {(Object.keys(SIZES) as (keyof typeof SIZES)[]).map((key) => (
                            // The name is the visible text, whole (WCAG 2.5.3): "Desktop 1440 × 900". A real space between the label and
                            // the size keeps the words apart however the name is joined (each part of the inline-flex button is a flex
                            // item), and nothing is hidden or absolutely placed, which once read "Desktop , 1440 by 900" (A9 CI fix).
                            <button key={key} type="button" className={styles.preset} aria-pressed={preset === key} onClick={() => setPreset(key)}>
                                {SIZES[key].label}{' '}
                                <span className={styles.size}>
                                    {SIZES[key].width} × {SIZES[key].height}
                                </span>
                            </button>
                        ))}
                    </span>
                ) : null}
                {backHref ? (
                    <a className={styles.back} href={backHref}>
                        Back to Publish
                    </a>
                ) : null}
            </p>
            {/* inert takes the iframe and its title out of the accessibility tree, so the picture is named here instead. */}
            {focusable ? (
                site
            ) : (
                <div className={styles.picture} role="img" aria-label={title}>
                    {iframe}
                </div>
            )}
        </Frame>
    );
}
