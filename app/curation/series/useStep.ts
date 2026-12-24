import { useRef, type MouseEvent } from 'react';

/** Two presses this close, in time and place, are one hand pressing the same button again. */
const AGAIN_MS = 1000;
const AGAIN_PX = 16;

interface Last {
    id: string;
    control: string;
    x: number;
    y: number;
    at: number;
    /** Where the button was on the screen, until the row it moved has followed it. */
    top: number | null;
}

/**
 * Move up and Move down, pressed again and again with a mouse or a finger. The row moves and the pointer doesn't, so
 * the next press would land on the row that took its place, and swap the two back. So the page scrolls by as much as
 * the row moved, which leaves the same button under the pointer. Where the page can't scroll that far, a press that
 * follows at once in the same spot still counts for the row it began with. A press with the keyboard needs neither:
 * focus goes with the button.
 */
export function useStep() {
    const last = useRef<Last | null>(null);
    return {
        /** The row a press on `id`'s `control` is for. */
        rowOf: (id: string, control: string, event: MouseEvent<HTMLElement>): string => {
            const before = last.current;
            last.current = null;
            // A key, or a screen reader's press.
            if (event.detail === 0) return id;
            const { clientX: x, clientY: y, timeStamp: at } = event;
            const again = before !== null && before.control === control && at - before.at < AGAIN_MS && Math.hypot(x - before.x, y - before.y) <= AGAIN_PX;
            const row = again ? before.id : id;
            last.current = { id: row, control, x, y, at, top: event.currentTarget.getBoundingClientRect().top };
            return row;
        },
        /** Puts the button pressed back under the pointer, on its row's new place. False for a press without one. */
        follow: (id: string, button: HTMLElement | null): boolean => {
            const press = last.current;
            if (!press || press.top === null || press.id !== id || !button) return false;
            window.scrollBy({ top: button.getBoundingClientRect().top - press.top, behavior: 'instant' });
            press.top = null;
            return true;
        },
    };
}
