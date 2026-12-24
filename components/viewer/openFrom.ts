import { DURATION_MS } from '@/components/motion/tokens';
import { entryId } from '@/components/series/returnPosition';

/** styles/tokens.css's --ease-standard, which a script's animation can't read. */
const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)';
/** The photograph's own flight crosses most of the screen, so it takes longer than the ground and leaves gently, for the eye to follow. */
const FLIGHT = { duration: 420, easing: 'cubic-bezier(0.2, 0, 0, 1)' };
const STAGE = '[data-viewer-stage]';
const PRINT = '[data-viewer-current]';
/** What stands round the photograph. */
const AROUND = 'header, [data-viewer-step], [data-viewer-reading], [data-viewer-offline], [data-viewer-end], [data-viewer-unavailable]';

interface Box {
    left: number;
    top: number;
    width: number;
    height: number;
}

const animates = (element: Element) => typeof element.animate === 'function';
const hidden = (box: Box) => box.width === 0 || box.height === 0;

/** Where the photograph itself is inside its image's box, which a slot of another shape letterboxes. */
export function printBox(image: HTMLImageElement): Box {
    const { left, top, width, height } = image.getBoundingClientRect();
    if (getComputedStyle(image).objectFit !== 'contain' || !image.naturalWidth || !image.naturalHeight) return { left, top, width, height };
    const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight);
    const [w, h] = [image.naturalWidth * scale, image.naturalHeight * scale];
    return { left: left + (width - w) / 2, top: top + (height - h) / 2, width: w, height: h };
}

/** How strong the page round it lets an image show: the series page fades one away from the middle of the screen (styles/scroll-grow.css). */
function strengthOf(image: Element): number {
    let strength = 1;
    for (let at = image.parentElement; at !== null; at = at.parentElement) strength *= parseFloat(getComputedStyle(at).opacity || '1');
    return strength;
}

/** The link's photograph on the series page, or null when it has none to show, or none on screen to fly from or to. */
function printOf(link: Element | null): { image: HTMLImageElement; box: Box } | null {
    const image = link?.querySelector('img') ?? null;
    if (image === null || !image.isConnected || !image.complete || image.naturalWidth === 0) return null;
    const box = printBox(image);
    const middle = box.top + box.height / 2;
    return hidden(box) || middle < 0 || middle > window.innerHeight ? null : { image, box };
}

const move = (from: Box, at: Box) => `translate(${from.left - at.left}px, ${from.top - at.top}px) scale(${from.width / at.width}, ${from.height / at.height})`;

const ENDS = ['pointerdown', 'keydown'] as const;

/** Whether a press or a key is on its way to closing the Viewer. */
function closes(event: Event): boolean {
    const key = event instanceof KeyboardEvent ? event.key : null;
    if (key === 'Escape') return true;
    return (key === null || key === 'Enter' || key === ' ') && event.target instanceof Element && event.target.closest('[data-viewer-close]') !== null;
}

/**
 * The modal opens out of the photograph that was pressed: it grows from its place on the series page into the stage,
 * while the Viewer's ground and controls come in round it. Everything is in its place and works from the first frame,
 * and a press or a key ends the movement at once, but for one that closes: that takes the photograph back from where it
 * has got to (returnTo). Until the stage's own file arrives the photograph shows the series
 * page's, over its blur, so it never goes soft on the way.
 */
export function openFrom(dialog: HTMLDialogElement, link: Element | null): void {
    if (!animates(dialog)) return;
    const timing = { duration: DURATION_MS.base, easing: EASE };
    const running = [dialog.animate([{ backgroundColor: 'transparent' }, {}], timing)];
    for (const part of dialog.querySelectorAll('header, [data-viewer-step], [data-viewer-reading]')) running.push(part.animate([{ opacity: 0 }, {}], timing));
    try {
        running.push(dialog.animate([{ backgroundColor: 'transparent' }, {}], { ...timing, pseudoElement: '::backdrop' }));
    } catch {
        // A browser that can't animate the backdrop shows the ground at once.
    }
    const stage = dialog.querySelector<HTMLElement>(STAGE);
    const print = stage?.querySelector<HTMLElement>(PRINT) ?? null;
    const image = print?.querySelector('img') ?? null;
    const source = printOf(link);
    if (stage !== null && print !== null && image !== null && source !== null) {
        if (!image.complete) image.style.backgroundImage = [`url("${source.image.currentSrc}")`, image.style.backgroundImage].filter(Boolean).join(', ');
        const at = print.getBoundingClientRect();
        if (!hidden(at)) {
            // The stage clips what leaves it, and the photograph starts outside it.
            stage.style.overflow = 'visible';
            const flight = print.animate(
                [{ transformOrigin: '0 0', transform: move(source.box, at), opacity: strengthOf(source.image) }, { transformOrigin: '0 0', transform: 'none', opacity: 1 }],
                FLIGHT,
            );
            flight.onfinish = () => {
                stage.style.overflow = '';
            };
            running.push(flight, source.image.animate([{ opacity: 0 }, { opacity: 0 }], FLIGHT.duration));
        }
    }
    const end = (event: Event) => {
        if (closes(event)) return;
        for (const type of ENDS) dialog.removeEventListener(type, end, true);
        for (const animation of running) if (animation.playState === 'running') animation.finish();
        if (stage !== null) stage.style.overflow = '';
    };
    for (const type of ENDS) dialog.addEventListener(type, end, true);
}

/** The mat and frame the theme puts round an element. */
const surroundOf = (element: Element | null) => (element === null ? '' : getComputedStyle(element).boxShadow) || 'none';

/** A surround drawn `by` times as thick, for a print that is laid out small and scaled up by as much. */
const thinned = (surround: string, by: number) => surround.replace(/-?[\d.]+px/g, (length) => `${(parseFloat(length) * by).toFixed(3)}px`);

/** The mat a photograph has in its place: its slot's when it fills the slot, else its own edge, as an upright print in a wide slot has. */
function matOf(image: HTMLImageElement, box: Box): string {
    const slot = image.closest('[data-photo]');
    return surroundOf(slot !== null && Math.abs(slot.getBoundingClientRect().width - box.width) < 2 ? slot : image);
}

/** How long the copy stays over a place whose own file is still loading. */
const HOLD_MS = 1500;

/** The series page's own image and where its photograph is or will be, or null when it's off screen. A file still to load has the shape of `shown`. */
function placeOf(link: Element | null, shown: HTMLImageElement): { image: HTMLImageElement; box: Box } | null {
    const loaded = printOf(link);
    const image = link?.querySelector('img') ?? null;
    if (loaded !== null || image === null || !image.isConnected || (image.complete && image.naturalWidth > 0)) return loaded;
    const { left, top, width, height } = image.getBoundingClientRect();
    const middle = top + height / 2;
    if (width === 0 || height === 0 || middle < 0 || middle > window.innerHeight) return null;
    const scale = Math.min(width / shown.naturalWidth, height / shown.naturalHeight);
    const [w, h] = [shown.naturalWidth * scale, shown.naturalHeight * scale];
    return { image, box: { left: left + (width - w) / 2, top: top + (height - h) / 2, width: w, height: h } };
}

/** And then for the photographs on screen there to be ready to paint, at most. */
const READY_MS = 250;

/** Goes on once every photograph on screen is ready to paint, so the ground never clears onto empty places, or at READY_MS. */
function whenPainted(go: () => void): void {
    const shown = [...document.querySelectorAll<HTMLImageElement>('[data-photo] img')].filter((image) => {
        const { top, bottom, width } = image.getBoundingClientRect();
        return width > 0 && bottom > 0 && top < window.innerHeight && typeof image.decode === 'function';
    });
    if (shown.length === 0) return go();
    // One that fails says so in its own place.
    void Promise.race([Promise.all(shown.map((image) => image.decode().catch(() => undefined))), new Promise((resolve) => setTimeout(resolve, READY_MS))]).then(go);
}

/** How long a photograph's own page waits for the series page to settle on the photograph. In time, not frames, which a slow device has fewer of. */
const SETTLE_MS = 150;

/**
 * The photograph's own page is about to give way to the series page: the photograph goes to its place there, as the
 * modal's does. The series page mounts afresh, scrolls to the photograph and focuses it a moment later, so the ground
 * stays until then and that jump is never seen. Any other page the visitor leaves for just shows.
 */
export function returnToPage(viewer: HTMLElement, photoId: string): void {
    const layer = leave(viewer, (go) => {
        const since = performance.now();
        const look = () => {
            const entry = document.getElementById(entryId(photoId));
            if (entry === null) return layer?.remove();
            // The photograph's own entry, or the cover when that's what opened it.
            const focused = document.activeElement?.closest(`a[href$="/photo/${photoId}"]`) ?? null;
            if (focused === null && performance.now() - since < SETTLE_MS) requestAnimationFrame(look);
            else whenPainted(() => go(focused ?? entry));
        };
        requestAnimationFrame(look);
    });
}

type Edges = [top: number, right: number, bottom: number, left: number];

/** Room for the mat, which is drawn outside the photograph, on a side that isn't cut. */
const MAT_ROOM = 64;
const inset = (edges: Edges) => `inset(${edges.map((edge) => `${edge < 1 ? -MAT_ROOM : edge}px`).join(' ')})`;

/** How much of `from` the Viewer hides on each side: a zoomed photograph past its stage, one part way through a move, or one read past, under the header. */
function hiddenEdges(dialog: HTMLElement, from: Box): Edges | null {
    const stage = dialog.querySelector<HTMLElement>(STAGE);
    // Still opening, or pulled down by a finger, it shows whole outside the stage.
    if (stage === null || stage.style.overflowY === 'visible') return null;
    const view = stage.getBoundingClientRect();
    const top = Math.max(view.top, dialog.querySelector('header')?.getBoundingClientRect().bottom ?? 0);
    // An edge that is the screen's own (less a scrollbar) cuts nothing: the photograph comes in whole past it, not as a strip that widens.
    const [left, right, bottom] = [view.left < 1 ? -Infinity : view.left, view.right > dialog.clientWidth - 1 ? Infinity : view.right, view.bottom > window.innerHeight - 1 ? Infinity : view.bottom];
    const edges = [top - from.top, from.left + from.width - right, from.top + from.height - bottom, left - from.left].map((edge) => Math.max(edge, 0));
    return edges.some((edge) => edge >= 1) ? (edges as Edges) : null;
}

/**
 * Takes the cut off the copy as it flies. The copy is laid out at its place's size and scaled up from it, and `cut` is
 * at that size too. Set frame by frame, since Chromium can paint one frame of an animated clip-path's start at its end.
 */
function openUp(copy: HTMLElement, flight: Animation, cut: Edges): void {
    const progress = flight.effect?.getComputedTiming().progress ?? 1;
    copy.style.clipPath = progress < 1 ? inset(cut.map((edge) => edge * (1 - progress)) as Edges) : '';
    if (progress < 1) requestAnimationFrame(() => openUp(copy, flight, cut));
}

/**
 * The modal is about to leave the page: a copy of the photograph on it goes to its place on the series page while the
 * ground fades. It starts as the visitor sees it, cut where the Viewer cuts it, whenever they close, and goes with the
 * page if they scroll on meanwhile, in the mat it hangs in here, which thins to the one it has there, and at the strength
 * the page shows it at there. One with no place on screen there fades where it is.
 */
export function returnTo(dialog: HTMLDialogElement, link: Element | null): void {
    // Measured in the next frame: the page may have just scrolled to the photograph, and its entrance follows the scroll.
    if (dialog.open) leave(dialog, (go) => requestAnimationFrame(() => go(link)));
}

/** A copy of a photograph on the page, from the file it shows. */
function copyOf(image: HTMLImageElement): HTMLImageElement {
    const copy = new Image();
    copy.alt = '';
    copy.decoding = 'sync';
    copy.src = image.currentSrc;
    return copy;
}

const layOut = (copy: HTMLElement, at: Box) => {
    copy.style.cssText = `position:absolute;max-width:none;transform-origin:0 0;left:${at.left}px;top:${at.top}px;width:${at.width}px;height:${at.height}px`;
};

/** The bar, the arrows, the words, and a photograph on its way out, as they are on screen, to fade once the Viewer they stood in has gone. */
function aroundOf(viewer: HTMLElement): HTMLElement {
    // Their styles hang on the Viewer's own class and marks.
    const around = document.createElement('div');
    for (const { name, value } of viewer.attributes) if (name === 'class' || name.startsWith('data-')) around.setAttribute(name, value);
    around.style.cssText = `${viewer.style.cssText};position:absolute;inset:0;display:block;min-height:0;background:none`;
    around.inert = true;
    // Closed part way through a move, the photograph sliding out fades with them, so the screen isn't bare. Under the bar, as it was.
    for (const beside of viewer.querySelectorAll<HTMLImageElement>('[data-viewer-peek] img')) {
        const box = printBox(beside);
        if (!beside.complete || beside.naturalWidth === 0 || hidden(box) || box.left >= window.innerWidth || box.left + box.width <= 0) continue;
        const copy = copyOf(beside);
        layOut(copy, box);
        copy.style.boxShadow = surroundOf(beside.closest('[data-viewer-peek] > *'));
        copy.style.opacity = `${strengthOf(beside)}`;
        around.append(copy);
    }
    for (const part of viewer.querySelectorAll<HTMLElement>(AROUND)) {
        const { left, top, width, height } = part.getBoundingClientRect();
        if (top >= window.innerHeight || top + height <= 0) continue;
        const { opacity } = getComputedStyle(part);
        const copy = part.cloneNode(true) as HTMLElement;
        for (const named of [copy, ...copy.querySelectorAll('[id]')]) named.removeAttribute('id');
        // Nor the page's heading: Next names a page whose title is still on its way by the first h1 it finds.
        for (const title of copy.querySelectorAll('h1')) {
            const words = document.createElement('h2');
            words.className = title.className;
            words.append(...title.childNodes);
            title.replaceWith(words);
        }
        copy.style.cssText += `;position:absolute;inset:${top}px auto auto ${left}px;width:${width}px;max-width:none;height:${height}px;margin:0;opacity:${opacity};transition:none`;
        around.append(copy);
    }
    return around;
}

/** Covers the page with the Viewer as it was, its ground, what stood round its photograph and a copy of that, until `when` says where that goes. */
function leave(viewer: HTMLElement, when: (go: (link: Element | null) => void) => void): HTMLElement | null {
    const shown = viewer.querySelector<HTMLImageElement>(`${PRINT} img`);
    if (!animates(viewer)) return null;
    const layer = document.createElement('div');
    layer.setAttribute('aria-hidden', 'true');
    layer.style.cssText = 'position:fixed;inset:0;z-index:2147483647;overflow:clip;pointer-events:none';
    const ground = document.createElement('div');
    ground.style.cssText = 'position:absolute;inset:0';
    ground.style.backgroundColor = getComputedStyle(viewer).backgroundColor;
    const around = aroundOf(viewer);
    layer.append(ground, around);
    document.body.append(layer);
    const timing = { duration: DURATION_MS.base, easing: EASE, fill: 'forwards' } as const;
    const landed = () => layer.remove();
    const clear = () => around.animate([{ opacity: 1 }, { opacity: 0 }], { ...timing, duration: DURATION_MS.fast });
    const from = shown !== null && shown.complete && shown.naturalWidth > 0 ? printBox(shown) : null;
    if (shown === null || from === null || hidden(from)) {
        when(() => {
            clear();
            ground.animate([{ opacity: 1 }, { opacity: 0 }], timing).onfinish = landed;
        });
        return layer;
    }
    const copy = copyOf(shown);
    const mat = surroundOf(shown.closest(PRINT));
    const strength = strengthOf(shown);
    layOut(copy, from);
    const cut = hiddenEdges(viewer, from);
    if (cut !== null) copy.style.clipPath = inset(cut);
    copy.style.boxShadow = mat;
    copy.style.opacity = `${strength}`;
    layer.append(copy);
    when((link) => {
        clear();
        const fading = ground.animate([{ opacity: 1 }, { opacity: 0 }], timing);
        const place = placeOf(link, shown);
        if (place === null) {
            fading.onfinish = landed;
            copy.animate([{ opacity: strength }, { opacity: 0 }], timing);
            return;
        }
        const { image, box } = place;
        // On the page from here, not the screen, so a scroll takes both. The ground still covers the screen. Put in
        // afresh below, since what changes its place while it stays in the page is logged as the page shifting.
        layer.style.cssText += `;position:absolute;inset:${window.scrollY}px auto auto ${window.scrollX}px;width:${window.innerWidth}px;height:${window.innerHeight}px`;
        ground.style.position = 'fixed';
        layOut(copy, box);
        document.body.append(layer);
        // Its own place is empty until the photograph is back in it. The two change over in one go: both at once, not quite
        // at full strength, would show stronger than either.
        const empty = image.animate([{ opacity: 0 }, { opacity: 0 }], FLIGHT.duration + 2 * HOLD_MS);
        // Focus is on its link already, and shows its ring once there's a photograph in it (SeriesPage.module.css).
        link?.setAttribute('data-landing', '');
        const settled = () => {
            empty.cancel();
            landed();
        };
        const flight = copy.animate(
            [
                { transform: move(from, box), boxShadow: thinned(mat, box.width / from.width), opacity: strength },
                { transform: 'none', boxShadow: matOf(image, box), opacity: strengthOf(image) },
            ],
            { ...FLIGHT, fill: 'forwards' },
        );
        if (cut !== null) openUp(copy, flight, [cut[0] * (box.height / from.height), cut[1] * (box.width / from.width), cut[2] * (box.height / from.height), cut[3] * (box.width / from.width)]);
        flight.onfinish = () => {
            link?.removeAttribute('data-landing');
            if (image.complete) return settled();
            const timer = setTimeout(settled, HOLD_MS);
            const done = () => {
                clearTimeout(timer);
                settled();
            };
            for (const type of ['load', 'error']) image.addEventListener(type, done, { once: true });
        };
    });
    return layer;
}
