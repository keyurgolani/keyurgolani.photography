import { useSyncExternalStore } from 'react';

/**
 * The place in the arrival strip (ArrivalStrip.tsx) for the one press the strip has just raised: putting this
 * photograph where the last one went. The strip and the item's form are siblings on a server-rendered page, so the form
 * finds the place here and puts its own button in it.
 */
let slot: HTMLElement | null = null;
const heard = new Set<() => void>();

/** The strip's ref: the place, and null once the strip is gone. */
export function setArrivalSlot(element: HTMLElement | null): void {
    slot = element;
    for (const one of heard) one();
}

const subscribe = (one: () => void) => {
    heard.add(one);
    return () => void heard.delete(one);
};

/** The place while the strip shows, or null. */
export const useArrivalSlot = () => useSyncExternalStore(subscribe, () => slot, () => null);
