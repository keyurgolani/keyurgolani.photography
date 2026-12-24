import { useEffect, useSyncExternalStore } from 'react';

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
  useEffect(() => {
    if (!failed) return;
    window.addEventListener('online', again, { once: true });
    return () => window.removeEventListener('online', again);
  }, [failed, again]);
}

export const ERROR_HEADING = 'Something went wrong';

/** The error page's tab. React puts it before the title of the page that didn't load, and the browser shows the first. */
export const ERROR_TITLE = `${ERROR_HEADING} · Keyur Golani Photography`;

/** The error pages' one sentence, offline or not. */
export function errorCopy(online: boolean): string {
  return online ? 'This page didn’t load. Try again in a moment.' : 'You’re offline. Reconnect, then try again.';
}
