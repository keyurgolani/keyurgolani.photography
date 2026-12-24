import { DURATION_MS } from '@/components/motion/tokens';

/** styles/tokens.css's --ease-standard, which a script's animation can't read. */
const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)';

const ID = 'zoom';

/** The photograph's box on the stage. */
const CURRENT = '[data-viewer-current]';

/** The photograph as Zoom finds it: where it is on screen, and the mat its theme puts round it, as a box-shadow. */
export interface ZoomStart {
    box: DOMRect;
    mat: string;
}

/** The photograph now, part way through a change of size included, or null with none there. */
export function zoomStart(stage: Element | null): ZoomStart | null {
    const image = stage?.querySelector(`${CURRENT} img`);
    return image ? { box: image.getBoundingClientRect(), mat: matOf(image) } : null;
}

/** The box the image fills, which wears the mat. */
const boxOf = (image: Element) => image.closest('picture')?.parentElement ?? image;
/** The mat round the photograph: its box's, or its own while two fingers carry it (usePinchZoom). */
export function matOf(image: Element): string {
    const worn = getComputedStyle(image).boxShadow || 'none';
    return worn === 'none' ? getComputedStyle(boxOf(image)).boxShadow || 'none' : worn;
}

/** A mat with every colour taken out, and its size kept. */
const unseen = (mat: string) => mat.replace(/[a-z]+\([^)]*\)/g, 'transparent');

/**
 * Zoom's change of size as a movement: the photograph is already laid out at its new size, and grows or shrinks into it
 * from `from`, where it was. Only the image moves, inside its box, so the zoomed region's scroll and every measure of
 * the box stay as they are. The mat goes with the image, fading as it grows and coming back as it shrinks, where the
 * box's own would vanish at once, and be back before the photograph is. A press part way starts from where the
 * photograph is. Returns nothing to wait for: the new size is there at once, for the keys, a drag and the next press.
 *
 * Next pressed while zoomed shrinks it too, and its page may come before it's done: the photograph then goes on
 * shrinking in `box`, its place among those sliding out, from `elapsed` ms in.
 */
export function growFrom(stage: HTMLElement, { box: from, mat }: ZoomStart, box = CURRENT, elapsed = 0): void {
    const image = stage.querySelector<HTMLElement>(`${box} img`);
    if (image === null || typeof image.animate !== 'function') return;
    // The one before this ends here: `from` already has where it had got to.
    for (const running of [image, boxOf(image)].flatMap((part) => part.getAnimations?.() ?? [])) if (running.id === ID) running.cancel();
    stage.style.overflowY = '';
    const to = image.getBoundingClientRect();
    if (to.width === 0 || from.width === 0 || Math.abs(to.width - from.width) < 1) return;
    const scale = from.width / to.width;
    const timing = { id: ID, duration: DURATION_MS.base, easing: EASE };
    const start: Keyframe = { transformOrigin: '0 0', transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${scale}, ${from.height / to.height})` };
    const end: Keyframe = { transformOrigin: '0 0', transform: 'none' };
    const own = matOf(image);
    if (mat !== own) {
        // The image is scaled, and its mat with it, so it starts as thick as it was.
        start.boxShadow = mat.replace(/(-?[\d.]+)px/g, (_, length) => `${Number(length) / scale}px`);
        end.boxShadow = own;
        // Fading in or out, a mat keeps its size and only its colour goes: Safari's engine paints no further out than the
        // shadow the movement starts with, so one growing from nothing would show only once the photograph is in.
        if (mat === 'none') start.boxShadow = unseen(own);
        if (own === 'none') end.boxShadow = unseen(String(start.boxShadow));
    }
    const growing = image.animate([start, end], timing);
    const moves = [growing];
    // The box keeps its own mat back until the image has brought it.
    if (mat !== own && own !== 'none') moves.push(boxOf(image).animate({ boxShadow: ['none', 'none'] }, timing));
    if (elapsed > 0) for (const move of moves) move.currentTime = elapsed;
    // Zooming out, the photograph starts bigger than its stage, which clips it until it's in: a print's shadow may
    // leave the stage (--gah-viewer-clip-y), the photograph never does.
    if (stage.hasAttribute('data-zoomed')) return;
    stage.style.overflowY = 'clip';
    growing.onfinish = () => {
        stage.style.overflowY = '';
    };
}
