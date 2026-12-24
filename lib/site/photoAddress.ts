/**
 * The request header proxy.ts puts a photograph's address in, `/work/<slug>/photo/<photoId>`. Next gives a not-found
 * page neither its params nor its path, and the one for a photograph offers its series. The proxy writes it over
 * whatever the request sent. It's only ever looked up in the published catalog, so nothing rests on it.
 */
export const PHOTO_ADDRESS_HEADER = 'x-photo-address';

const PHOTO_ADDRESS_RE = /^\/work\/([^/]+)\/photo\/([^/]+)$/;

/** The slug and photo ID an address names, neither checked, or null when it isn't a photograph's. */
export function photoAddress(pathname: string | null): { slug: string; photoId: string } | null {
  const match = PHOTO_ADDRESS_RE.exec(pathname ?? '');
  return match && { slug: match[1], photoId: match[2] };
}
