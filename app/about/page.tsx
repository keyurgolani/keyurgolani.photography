import type { Metadata, ResolvingMetadata } from 'next';
import React from 'react';
import StructuredData from '../../components/site/StructuredData';
import { artist } from '../../data/artist';
import { curly } from '../../lib/site/curly';
import { pageMetadata } from '../../lib/site/metadata';
import { photographerData } from '../../lib/site/structuredData';
import { portraitShareImage } from '../../lib/siteConfig/portraitVariants';
import { assertPublishableCopy } from '../../utils/artistProfile';
import AboutPage from './AboutPage';

// At module scope on purpose: next build evaluates this file, so provisional
// copy fails the build. Inside the component it would pass the build and
// answer /about with a 500 instead.
assertPublishableCopy(artist.profile);

/**
 * About's title, the approved statement heading as its description (#12,
 * "A curious soul"), its own address, and the portrait to share, through the root layout's title
 * template and metadataBase. Per request, since SITE_URL is: without a valid
 * one the base is localhost, so the canonical link and og:url are left out,
 * as on the series and Viewer pages.
 */
export async function generateMetadata(_props: unknown, parent: ResolvingMetadata): Promise<Metadata> {
  return {
    title: 'About',
    description: curly(artist.profile.statementHeading),
    ...(await pageMetadata('/about', parent, await portraitShareImage(artist.profile.name))),
  };
}

// The portrait is a file on the host, read per request, so a swapped file
// shows without a build. A prerendered About would keep the one the build saw.
export const dynamic = 'force-dynamic';

export default function About() {
  return (
    <>
      <AboutPage />
      <StructuredData data={photographerData(artist)} />
    </>
  );
}
