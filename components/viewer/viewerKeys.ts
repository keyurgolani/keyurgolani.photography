// The Viewer's key rule and route test (#9), with no imports, so a unit test reads them alone.

export type ViewerStep = 'previous' | 'next';
/** What a move is asked for by: the arrows' one photograph over, or the series' first or last (Home and End). */
export type ViewerMove = ViewerStep | 'first' | 'last';

/** The way a move goes, which is the side its photograph comes in from. */
export function wayOf(move: ViewerMove): ViewerStep {
    return move === 'first' ? 'previous' : move === 'last' ? 'next' : move;
}

/** Form fields and editable text keep their own arrow keys. */
const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

function isEditable(target: EventTarget | null): boolean {
    if (typeof Element === 'undefined' || !(target instanceof Element)) return false;
    return target.closest(EDITABLE) !== null || (target instanceof HTMLElement && target.isContentEditable);
}

export type StepKey = Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'target'> &
    Partial<Pick<KeyboardEvent, 'repeat' | 'isComposing' | 'defaultPrevented'>>;

/** A key the Viewer leaves alone whatever it is: a held key's auto-repeat, one an input method is composing, or one someone else already took (#178). */
export function keyTaken(event: Partial<Pick<KeyboardEvent, 'repeat' | 'isComposing' | 'defaultPrevented'>>): boolean {
    return event.repeat === true || event.isComposing === true || event.defaultPrevented === true;
}

/** A key pressed once and on its own, outside a field: no modifier, which would make it the browser's. `typed`: Shift may type it. */
export function plainKey(event: StepKey, typed = false): boolean {
    return !keyTaken(event) && !event.altKey && !event.ctrlKey && !event.metaKey && (typed || !event.shiftKey) && !isEditable(event.target);
}

/**
 * The move an arrow key asks for, or null when it isn't one. Left and Right
 * move inside the series. A modifier means the key belongs to someone else
 * (Alt+Left is the browser's Back), an editable field keeps its caret keys,
 * and while the photograph is zoomed the arrows move that instead (panForKey).
 * Holding an arrow down moves once: its auto-repeats are ignored, as are a key
 * an input method is composing and one a handler before this one took (#178).
 */
export function stepForKey(event: StepKey, zoomed: boolean): ViewerStep | null {
    const step = event.key === 'ArrowLeft' ? 'previous' : event.key === 'ArrowRight' ? 'next' : null;
    return step === null || zoomed || !plainKey(event) ? null : step;
}

/** The end Home or End asks for, or null. Whether the page needs the key itself, to scroll, is the shell's to say. */
export function endForKey(event: StepKey): ViewerMove | null {
    const end = event.key === 'Home' ? 'first' : event.key === 'End' ? 'last' : null;
    return end !== null && plainKey(event) ? end : null;
}

/**
 * Whether a key asks for the zoomed photograph (`+`, and `=`, the same key without Shift) or the fitted one (`-`, `0`),
 * or null. Shift only types the character here, as it does the plus on most keyboards and every digit on some. With
 * Ctrl or Command they're the browser's own zoom.
 */
export function zoomForKey(event: StepKey): boolean | null {
    const zoom = event.key === '+' || event.key === '=' ? true : event.key === '-' || event.key === '0' ? false : null;
    return zoom !== null && plainKey(event, true) ? zoom : null;
}

/** How far one arrow press moves the zoomed photograph, in CSS px. */
export const PAN_STEP = 120;

const PANS: Readonly<Record<string, { x: number; y: number }>> = {
    ArrowLeft: { x: -1, y: 0 },
    ArrowRight: { x: 1, y: 0 },
    ArrowUp: { x: 0, y: -1 },
    ArrowDown: { x: 0, y: 1 },
};

/**
 * The way an arrow key moves the zoomed photograph when focus is outside it, as it is on Zoom right after a press, or
 * null when the key isn't one of these. A held key goes on, as a scroll does. Focus on the photograph's own region
 * scrolls it natively, so the shell asks only from outside it.
 */
export function panForKey(event: StepKey): { x: number; y: number } | null {
    const pan = Object.hasOwn(PANS, event.key) ? PANS[event.key] : null;
    if (pan === null || event.isComposing === true || event.defaultPrevented === true) return null;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || isEditable(event.target)) return null;
    return pan;
}

/** A Viewer URL, `/work/<slug>/photo/<photoId>`, so the host knows which links open it and when one is on screen. */
export function isViewerPath(pathname: string | null): boolean {
    return pathname !== null && /^\/work\/[^/]+\/photo\/[^/]+\/?$/.test(pathname);
}

/** The last segment of a Viewer path, its photo ID. */
export function photoIdOf(pathname: string): string {
    return pathname.replace(/\/$/, '').split('/').pop() ?? '';
}
