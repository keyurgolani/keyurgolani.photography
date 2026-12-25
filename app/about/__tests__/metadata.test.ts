// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ResolvingMetadata } from 'next';
import { artist } from '@/data/artist';

// About's own metadata (#12): the title, the approved statement heading as the
// description (owner, 2026-11-04: "A curious soul"), and the canonical path,
// which is left out without a valid SITE_URL, as on the series and Viewer pages.

const state = vi.hoisted(() => ({ origin: null as URL | null }));

vi.mock('@/lib/site/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/site/config')>();
  return { ...actual, getSiteOrigin: () => state.origin };
});

const { generateMetadata } = await import('../page');
const { photographerData } = await import('@/lib/site/structuredData');

// The layout's share image, which Next hands a page as its parent's.
const SITE_IMAGES = [{ url: 'https://photos.example.test/opengraph-image' }];
const metadataOf = () => generateMetadata({}, Promise.resolve({ openGraph: { images: SITE_IMAGES } }) as unknown as ResolvingMetadata);

afterEach(() => {
  state.origin = null;
});

describe('the /about metadata', () => {
  it('with SITE_URL set gives the title, the statement heading as the description, the address /about twice, and the site\'s share image', async () => {
    state.origin = new URL('https://photos.example.test');
    expect(await metadataOf()).toEqual({
      title: 'About',
      description: artist.profile.statementHeading,
      alternates: { canonical: '/about' },
      openGraph: { siteName: 'Keyur Golani Photography', type: 'website', url: '/about', images: SITE_IMAGES },
    });
  });

  it('leaves the canonical link out without a valid SITE_URL, instead of pointing it at localhost', async () => {
    const metadata = await metadataOf();
    expect(metadata).toEqual({ title: 'About', description: artist.profile.statementHeading });
    expect(JSON.stringify(metadata)).not.toMatch(/localhost|https?:/);
  });
});

describe('what About tells search engines', () => {
  it('is who the photographer is, with the profiles the page links to, and nothing without a valid SITE_URL', () => {
    state.origin = new URL('https://photos.example.test');
    expect(photographerData(artist)).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Person',
      name: 'Keyur Golani',
      url: 'https://photos.example.test/about',
      alternateName: 'ISerialClicker',
      sameAs: ['https://www.instagram.com/iserialclicker', 'https://500px.com/p/iserialclicker', 'https://www.flickr.com/photos/iserialclicker'],
    });
    const off = { ...artist, destinations: artist.destinations.map((destination) => ({ ...destination, enabled: false })) };
    expect(photographerData(off)).not.toHaveProperty('sameAs');
    state.origin = null;
    expect(photographerData(artist)).toBeNull();
  });
});
