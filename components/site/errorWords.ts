export const ERROR_HEADING = 'Something went wrong';

/** The error page's tab. React puts it before the title of the page that didn't load, and the browser shows the first. */
export const ERROR_TITLE = `${ERROR_HEADING} · Keyur Golani Photography`;

/** The error pages' one sentence, offline or not. */
export function errorCopy(online: boolean): string {
  return online ? 'This page didn’t load. Try again in a moment.' : 'You’re offline. Reconnect, then try again.';
}
