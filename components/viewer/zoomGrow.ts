import { DURATION_MS } from '@/components/motion/tokens';

/** styles/tokens.css's --ease-standard, which a script's animation can't read. */
const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)';

/** The photograph's file on the stage, inside its box. */
const IMAGE = '[data-viewer-current] img';

/** Where the photograph is on screen now, part way through a change of size included, or null with none there. */
export function photographBox(stage: Element | null): DOMRect | null {
    return stage?.querySelector(IMAGE)?.getBoundingClientRect() ?? null;
}

/**
 * Zoom's change of size as a movement: the photograph is already laid out at its new size, and grows or shrinks into it
 * from `from`, where it was. Only the image moves, inside its box, so the zoomed region's scroll and every measure of
 * the box stay as they are. A press part way starts from where the photograph is. Returns nothing to wait for: the new
 * size is there at once, for the keys, a drag and the next press.
 */
export function growFrom(stage: HTMLElement, from: DOMRect): void {
    const image = stage.querySelector<HTMLElement>(IMAGE);
    if (image === null || typeof image.animate !== 'function') return;
    // The one before this ends here: `from` already has where it had got to.
    for (const running of image.getAnimations()) running.cancel();
    stage.style.overflowY = '';
    const to = image.getBoundingClientRect();
    if (to.width === 0 || from.width === 0 || Math.abs(to.width - from.width) < 1) return;
    const growing = image.animate(
        [{ transformOrigin: '0 0', transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})` }, { transformOrigin: '0 0', transform: 'none' }],
        { duration: DURATION_MS.base, easing: EASE },
    );
    // Zooming out, the photograph starts bigger than its stage, which clips it until it's in: a print's shadow may
    // leave the stage (--gah-viewer-clip-y), the photograph never does.
    if (stage.hasAttribute('data-zoomed')) return;
    stage.style.overflowY = 'clip';
    growing.onfinish = () => {
        stage.style.overflowY = '';
    };
}
