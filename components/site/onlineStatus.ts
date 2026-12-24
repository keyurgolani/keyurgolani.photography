import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';

function subscribe(onChange: () => void) {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

/** Whether the browser says it's online. The server and the first client render say yes. */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
}

/**
 * While `failed`, runs `again` when the connection returns: once each time, so a file that is truly gone is asked for
 * once more and then left alone. Nothing listens while nothing has failed.
 */
export function useWhenBackOnline(failed: boolean, again: () => void): void {
  // The latest one, by a ref: the same event can render its component first (useOnline), and a listener swapped for a
  // new one part way through the event is never called.
  const latest = useRef(again);
  useLayoutEffect(() => {
    latest.current = again;
  });
  useEffect(() => {
    if (!failed) return;
    const onOnline = () => latest.current();
    window.addEventListener('online', onOnline, { once: true });
    return () => window.removeEventListener('online', onOnline);
  }, [failed]);
}
