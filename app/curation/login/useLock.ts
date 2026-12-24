import { useEffect, useState } from 'react';

/** Past the end by the server's clock, so the first try after it is checked. */
const MARGIN_MS = 1000;

/**
 * The lock the page was sent with, `lockedFor` ms from its end, or null for none: whether it's still on, and when it
 * ends by this screen's own clock, once the page runs. The server holds the real one, whatever this says.
 */
export function useLock(lockedFor: number | null): { locked: boolean; endsAt: number | null } {
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (lockedFor === null) return;
    const end = Date.now() + lockedFor + MARGIN_MS;
    setEndsAt(end);
    setOver(false);
    const timer = setTimeout(() => setOver(true), lockedFor + MARGIN_MS);
    // A phone put away stops the timer, not the clock.
    const look = () => {
      if (Date.now() >= end) setOver(true);
    };
    document.addEventListener('visibilitychange', look);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, [lockedFor]);
  return { locked: lockedFor !== null && !over, endsAt };
}
