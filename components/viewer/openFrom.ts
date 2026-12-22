import { DURATION_MS } from '@/components/motion/tokens';

/** styles/tokens.css's --ease-standard, which a script's animation can't read. */
const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)';
/** The photograph's own flight crosses most of the screen, so it takes longer than the ground and leaves gently, for the eye to follow. */
const FLIGHT = { duration: 420, easing: 'cubic-bezier(0.2, 0, 0, 1)' };
const STAGE = '[data-viewer-stage]';
const PRINT = '[data-viewer-current]';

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

/** The link's photograph on the series page, or null when it has none to show, or none on screen to fly from or to. */
function printOf(link: Element | null): { image: HTMLImageElement; box: Box } | null {
    const image = link?.querySelector('img') ?? null;
    if (image === null || !image.isConnected || !image.complete || image.naturalWidth === 0) return null;
    const box = printBox(image);
    const middle = box.top + box.height / 2;
    return hidden(box) || middle < 0 || middle > window.innerHeight ? null : { image, box };
}

const move = (from: Box, at: Box) => `translate(${from.left - at.left}px, ${from.top - at.top}px) scale(${from.width / at.width}, ${from.height / at.height})`;

/**
 * The modal opens out of the photograph that was pressed: it grows from its place on the series page into the stage,
 * while the Viewer's ground and controls come in round it. Everything is in its place and works from the first frame,
 * and a press or a key ends the movement at once. Until the stage's own file arrives the photograph shows the series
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
            const flight = print.animate([{ transformOrigin: '0 0', transform: move(source.box, at) }, { transformOrigin: '0 0', transform: 'none' }], FLIGHT);
            flight.onfinish = () => {
                stage.style.overflow = '';
            };
            running.push(flight, source.image.animate([{ opacity: 0 }, { opacity: 0 }], FLIGHT.duration));
        }
    }
    const end = () => {
        for (const animation of running) if (animation.playState === 'running') animation.finish();
        if (stage !== null) stage.style.overflow = '';
    };
    for (const type of ['pointerdown', 'keydown'] as const) dialog.addEventListener(type, end, { capture: true, once: true });
}

/**
 * The modal is about to leave the page: a copy of the photograph on it goes back to its place on the series page while
 * the ground fades. Moved on to a photograph that isn't on screen there, it fades where it is.
 */
export function returnTo(dialog: HTMLDialogElement, link: Element | null): void {
    const shown = dialog.querySelector<HTMLImageElement>(`${PRINT} img`);
    if (!dialog.open || !animates(dialog)) return;
    const layer = document.createElement('div');
    layer.setAttribute('aria-hidden', 'true');
    layer.style.cssText = 'position:fixed;inset:0;z-index:2147483647;overflow:clip;pointer-events:none';
    const ground = document.createElement('div');
    ground.style.cssText = 'position:absolute;inset:0';
    ground.style.backgroundColor = getComputedStyle(dialog).backgroundColor;
    layer.append(ground);
    document.body.append(layer);
    const timing = { duration: DURATION_MS.base, easing: EASE, fill: 'forwards' } as const;
    let last = ground.animate([{ opacity: 1 }, { opacity: 0 }], timing);
    const landed = () => layer.remove();
    last.onfinish = landed;
    if (shown === null || !shown.complete || shown.naturalWidth === 0) return;
    const from = printBox(shown);
    if (hidden(from)) return;
    const target = printOf(link);
    const at = target?.box ?? from;
    const copy = new Image();
    copy.alt = '';
    copy.decoding = 'sync';
    copy.src = shown.currentSrc;
    copy.style.cssText = `position:absolute;max-width:none;transform-origin:0 0;left:${at.left}px;top:${at.top}px;width:${at.width}px;height:${at.height}px`;
    layer.append(copy);
    if (target === null) {
        copy.animate([{ opacity: 1 }, { opacity: 0 }], timing);
        return;
    }
    last.onfinish = null;
    last = copy.animate([{ transform: move(from, at) }, { transform: 'none' }], { ...FLIGHT, fill: 'forwards' });
    last.onfinish = landed;
    // Its own place is empty until the photograph is back in it.
    target.image.animate([{ opacity: 0 }, { opacity: 0 }], FLIGHT.duration - 30);
}
