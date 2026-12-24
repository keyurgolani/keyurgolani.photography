/**
 * What an action says when a write failed in a way nobody foresaw. Storage errors can name a host path, so only the
 * kind of failure shows, and only when it says something: most are a plain Error. The server log keeps the rest.
 */
export function couldntFinish(who: 'inbox' | 'curator', what: 'item' | 'series' | 'photograph', error: unknown): string {
    const kind = error instanceof Error && error.name !== 'Error' ? ` (${error.name})` : '';
    return `The ${who} couldn't finish that${kind}. Refresh and check the ${what} before trying again.`;
}
