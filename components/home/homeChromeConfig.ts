import { DURATION_MS } from '../motion/tokens';

/** How long Home's chrome stays up after the last activity, before it recedes. */
export const HOME_CHROME_IDLE_MS = 4000;

/** How long the photograph stays clear, once the opening is over, before the chrome first shows on its own. */
export const HOME_CHROME_FIRST_MS = 1500;

/** How long the chrome takes to fade out, and stays targetable while it does. */
export const HOME_CHROME_FADE_MS = DURATION_MS.base;

/** How long Home waits for its first photograph before it stops loading and keeps the chrome up. */
export const HOME_LOADING_TIMEOUT_MS = 6000;
