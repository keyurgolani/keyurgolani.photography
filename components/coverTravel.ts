/**
 * A series' cover is one photograph on Work and on its own page, so between the two it travels from its place in one to
 * its place in the other (styles/cover-travel.css). Only that pair moves: `share` names the class, and every other
 * transition on either page leaves the cover alone. A browser without view transitions changes pages as before.
 */
export const COVER_TRAVEL = { share: 'cover-travel', default: 'none' } as const;

/** Home's way out by "Enter the series", and by nothing else: the whole page fades out over the series' (styles/cover-travel.css). */
export const homeLeave = (entering: boolean) => ({ exit: entering ? 'home-leave' : 'none', default: 'none' }) as const;

/** The name the two covers share. A slug is lower-case letters, digits and hyphens, so it's always a valid CSS name. */
export const coverTravelName = (slug: string) => `cover-${slug}`;
