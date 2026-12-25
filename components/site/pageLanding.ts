/**
 * The page whose return hasn't found where focus goes yet: a photograph past what's loaded, or one only the server can
 * find (SeriesReturn). If it's gone, focus goes to the page's heading, which says the page's name, so PageAnnouncer waits
 * to see. By path, so a visitor who has gone on is told of the page they're on.
 */
export const landing: { path: string | null } = { path: null };
