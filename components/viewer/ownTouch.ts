/**
 * Whether a touch at `target` is a control's on the stage, and so never a tap or a pull on the photograph: a button's or
 * a link's (Try again).
 */
export function ownTouch(target: Element): boolean {
    return target.closest('a, button') !== null;
}
