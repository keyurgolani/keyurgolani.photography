/**
 * Whether this browser has watched Home's opening to its end, on this visit or
 * an earlier one. Someone coming back then has the short one, without the
 * ripples' minimum. The only thing kept is that it happened, and a browser that
 * keeps nothing plays the whole opening each time.
 */
const KEY = 'home-opening';

export function hasMetOpening(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

export function keepMetOpening(): void {
  try {
    localStorage.setItem(KEY, 'met');
  } catch {
    // Storage is off or full.
  }
}
