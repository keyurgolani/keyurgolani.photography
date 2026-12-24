import type { Metadata, ResolvingMetadata } from 'next';
import { getSiteOrigin } from './config';

export const SITE_NAME = 'Keyur Golani Photography';

/**
 * What a page that isn't there answers with: app/not-found.tsx, and a series or photograph whose lookup says not-found.
 * Theirs has to say it too: Next takes the not-found page's own title only for the HTML it sends, and the browser then
 * puts the route's in its place. Absolute, not through the root template: under a layout with a parallel slot (the
 * Viewer's @modal, #9), Next resolves the not-found metadata once per slot, and the second pass drops the template.
 */
export const notFoundMetadata: Metadata = { title: { absolute: `Page not found · ${SITE_NAME}` } };

/**
 * The site-wide Open Graph fields. Next replaces a nested metadata object
 * instead of merging it, so any page that sets `openGraph` spreads this first.
 */
export const siteOpenGraph = { siteName: SITE_NAME, type: 'website' } as const;

interface ShareImage {
  url: string;
  width: number;
  height: number;
  alt: string;
}

/**
 * Open Graph for Home, Work and About, which state their own address as the
 * series and photographs do. Setting `openGraph` drops the layout's share
 * image, so `image` replaces it, or it's handed on from `parent`. Without a valid SITE_URL the base
 * is localhost, so `{}` leaves the layout's fields as they are.
 */
export async function pageMetadata(path: string, parent: ResolvingMetadata, image: ShareImage | null = null): Promise<Pick<Metadata, 'alternates' | 'openGraph'>> {
  if (getSiteOrigin() === null) return {};
  const images = image ? [image] : (await parent).openGraph?.images;
  return { alternates: { canonical: path }, openGraph: { ...siteOpenGraph, url: path, ...(images && { images }) } };
}
