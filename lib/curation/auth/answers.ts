/**
 * What the proxy answers a server action sent without a live session. The page tells it from every other failure by
 * these words (app/curation/keepPage.ts), since it means the press never ran. Client-safe, and on its own for that.
 */
export const SIGNED_OUT_ANSWER = 'Unauthorized';
