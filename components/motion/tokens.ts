/**
 * The motion tokens for code that animates in JavaScript, the same values as
 * styles/tokens.css's --motion-* (styles/__tests__/motionTokens.test.ts holds
 * them together). A stylesheet reads the custom properties instead.
 */
export const DURATION_MS = { fast: 150, base: 300, slow: 600 } as const;

/** Framer Motion's spring presets: gentle for something that settles, snappy for a control that answers a press. */
export const SPRING = {
    gentle: { type: 'spring', stiffness: 120, damping: 30, mass: 0.6 },
    snappy: { type: 'spring', stiffness: 420, damping: 34, mass: 0.6 },
} as const;
