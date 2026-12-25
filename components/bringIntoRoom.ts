/** A resolved length in px: `auto` and anything unparsed count as none. */
export const px = (value: string) => parseFloat(value) || 0;

/**
 * Scrolls the page by the least that shows `element`, and what its focus ring adds over and under it, if some of that is
 * off screen. The room is the screen less html's scroll paddings (app/globals.css):
 * - what fits the room scrolls into it, nearest, the paddings kept;
 * - what fits the screen but not the room meets the screen's edge it ran past;
 * - what's taller than the screen stays where the browser put it.
 * The box is rounded outward, so the ring's edge stays on screen too. Every scroll is instant, so nothing animates,
 * under reduced motion or not.
 */
export function bringIntoRoom(element: HTMLElement, over: number, under: number): void {
    const box = element.getBoundingClientRect();
    const top = Math.floor(box.top - Math.max(0, over));
    const bottom = Math.ceil(box.bottom + Math.max(0, under));
    const screen = window.innerHeight;
    if (top >= 0 && bottom <= screen) return;
    const root = getComputedStyle(document.documentElement);
    const room = screen - px(root.scrollPaddingTop) - px(root.scrollPaddingBottom);
    const height = bottom - top;
    if (height <= room) element.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    else if (height <= screen) window.scrollBy({ top: top < 0 ? top : bottom - screen, behavior: 'instant' });
}
