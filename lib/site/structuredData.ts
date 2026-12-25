import { artist, type Artist } from '@/data/artist';
import { viewerTitle } from '@/components/viewer/viewerLabels';
import type { PublishedViewerPhoto, ViewerImage } from '@/lib/catalog/projections/viewer';
import { publicRoutes } from '@/lib/catalog/reader';
import { widthsOf } from '@/lib/identity/variants';
import { getSiteOrigin } from './config';

/**
 * What a page tells search engines, in schema.org's words: that it's a photograph, and whose. Everything here is on the
 * page already, or served in public. Never a location, a camera fact, a capture date or an original's address: each
 * field is named one by one, so one the Viewer takes on later stays out too. Without a valid SITE_URL there's no
 * address to give, so there's nothing, as with the canonical link.
 */

/** The largest file `/media` serves of a photograph, the one Zoom asks for. WebP, which every reader of these takes. */
export const largestFile = (image: ViewerImage) => image.variants[widthsOf(image.variants).at(-1)!]!.webp;

const person = (origin: URL) => ({ '@type': 'Person', name: artist.profile.name, url: new URL(publicRoutes.aboutHref(), origin).href });

/** A photograph's own page. Null without its files, or an address to give. */
export function photographData({ series, photo, position, total }: PublishedViewerPhoto): object | null {
    const origin = getSiteOrigin();
    if (origin === null || photo.image === null) return null;
    const file = largestFile(photo.image);
    const description = photo.caption ?? photo.description;
    return {
        '@context': 'https://schema.org',
        '@type': 'ImageObject',
        name: photo.title ?? viewerTitle(null, series.title, position, total),
        ...(description !== null && { description }),
        contentUrl: new URL(file.url, origin).href,
        width: file.width,
        height: Math.round((file.width * photo.image.height) / photo.image.width),
        creator: person(origin),
        creditText: artist.profile.name,
        copyrightNotice: artist.profile.name,
    };
}

/** About: who the photographer is, with the profiles the page links to. */
export function photographerData({ profile, destinations }: Artist): object | null {
    const origin = getSiteOrigin();
    if (origin === null) return null;
    const profiles = destinations.filter(({ enabled, kind, href }) => enabled && kind === 'profile' && href.startsWith('https://')).map(({ href }) => href);
    return {
        '@context': 'https://schema.org',
        ...person(origin),
        ...(profile.alias && { alternateName: profile.alias }),
        ...(profiles.length > 0 && { sameAs: profiles }),
    };
}

/** The data as a script's text: `<` escaped, so no word of the owner's can end the script. */
export const scriptText = (data: object) => JSON.stringify(data).replace(/</g, '\\u003c');
