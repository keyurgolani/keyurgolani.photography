/** Whether the last press was a pointer's: a finger, a mouse or a pen, rather than a key. */
let pointer = false;

const onPointer = () => {
    pointer = true;
};
const onKey = () => {
    pointer = false;
};

/** Keeps track of what the visitor presses with, for the focus a press moves. Returns the stop. */
export function watchPresses(): () => void {
    document.addEventListener('pointerdown', onPointer, { capture: true, passive: true });
    document.addEventListener('keydown', onKey, { capture: true, passive: true });
    return () => {
        document.removeEventListener('pointerdown', onPointer, { capture: true });
        document.removeEventListener('keydown', onKey, { capture: true });
        pointer = false;
    };
}

/** Whether the last press was a pointer's. */
export function pressedByPointer(): boolean {
    return pointer;
}

/**
 * focus() for a press that moves it by script. Safari takes focus set by script for a keyboard's and draws its ring after
 * a tap, where the other browsers go by what was pressed. A key's press keeps its ring. Focus that's there already, set by
 * the browser as a dialog opens or closes, is let go first, since only new focus takes the option.
 */
export function focusAfterPress(element: HTMLElement, options: FocusOptions = {}): void {
    if (!pointer) return element.focus(options);
    if (element === document.activeElement && element.matches(':focus-visible')) element.blur();
    // TypeScript's FocusOptions doesn't have focusVisible yet.
    element.focus({ ...options, focusVisible: false } as FocusOptions);
}
