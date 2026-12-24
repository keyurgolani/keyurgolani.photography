import { STAGE_SELECTOR } from './useSwipe';

/**
 * Whether a touch at `target` is a control's on the stage, and so never a tap or a pull on the photograph: a button's or
 * a link's (Try again), or the words' of a photograph that failed, where they have more than their box shows and scroll.
 */
export function ownTouch(target: Element): boolean {
    if (target.closest('a, button') !== null) return true;
    for (let box: Element | null = target; box !== null && !box.matches(STAGE_SELECTOR); box = box.parentElement) {
        if (box.scrollHeight - box.clientHeight > 1 && /auto|scroll/.test(getComputedStyle(box).overflowY)) return true;
    }
    return false;
}
