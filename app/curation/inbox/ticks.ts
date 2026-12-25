import { rememberPick } from './journey';
import { BULK_FORM_ID } from '@/lib/curation/inbox-view';

/**
 * The bulk ticks that aren't one box's own press: a folder's, a range's, Select all's and Clear's. The rows' boxes hold
 * the ticks (PickBox), so each of these sets those, keeps them in the tab, and says so once, since a box set by script
 * fires no `change` of its own.
 */
export const TICKED_EVENT = 'curation:ticked';

export interface Ticked {
    ticked: boolean;
    /** The box pressed, or null where none was. */
    from: HTMLInputElement | null;
}

export const sayTicked = (detail: Ticked) => document.dispatchEvent(new CustomEvent<Ticked>(TICKED_EVENT, { detail }));

/** The rows' checkboxes, which stand outside the form that owns them, in the list's order. */
export const boxesOf = (form: HTMLFormElement | null) => [...(form?.elements ?? [])].filter((element): element is HTMLInputElement => element instanceof HTMLInputElement && element.name === 'items');

/** Sets every box to `ticked`, and answers the ones that changed. */
export function setTicks(boxes: readonly HTMLInputElement[], ticked: boolean, from: HTMLInputElement | null = null): HTMLInputElement[] {
    const changed = boxes.filter((box) => box.checked !== ticked);
    for (const box of changed) box.checked = ticked;
    for (const box of boxes) rememberPick(box.value, ticked);
    sayTicked({ ticked, from });
    return changed;
}

/** The row's box pressed last, which a press with Shift ticks from. */
let anchor: HTMLInputElement | null = null;

/** One box pressed: with Shift, every box from the last one pressed takes its state too, as a file list does it. */
export function pressTick(box: HTMLInputElement, shift: boolean): void {
    const boxes = boxesOf(document.getElementById(BULK_FORM_ID) as HTMLFormElement | null);
    const [here, there] = [boxes.indexOf(box), anchor === null ? -1 : boxes.indexOf(anchor)];
    anchor = box;
    if (shift && here >= 0 && there >= 0) setTicks(boxes.slice(Math.min(here, there), Math.max(here, there) + 1), box.checked, box);
    else rememberPick(box.value, box.checked);
}
