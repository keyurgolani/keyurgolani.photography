/**
 * The motion tokens for code that animates in JavaScript, the same values as
 * styles/tokens.css's --motion-* (styles/__tests__/motionTokens.test.ts holds
 * them together). A stylesheet reads the custom properties instead.
 */
export const DURATION_MS = { fast: 150, base: 300, slow: 600 } as const;
