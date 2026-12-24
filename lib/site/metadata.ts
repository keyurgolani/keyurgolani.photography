import type { Metadata, ResolvingMetadata } from 'next';
import { getSiteOrigin } from './config';

export const SITE_NAME = 'Keyur Golani Photography';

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
