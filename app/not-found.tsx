import { headers } from 'next/headers';
import Link from 'next/link';
import { seriesLeftFor } from '@/app/work/[slug]/photo/[photoId]/viewerLookup';
import LinkPending from '@/components/site/LinkPending';
import SiteNav from '@/components/site/SiteNav';
import StatusPage from '@/components/site/StatusPage';
import { NAV_ITEMS } from '@/components/site/nav';
import { notFoundMetadata } from '@/lib/site/metadata';
import { PHOTO_ADDRESS_HEADER, photoAddress } from '@/lib/site/photoAddress';

const work = NAV_ITEMS.find((item) => item.section === 'work');

export const metadata = notFoundMetadata;

/**
 * The one not-found page. A dead photograph link whose series is still published offers that series first. That's found
 * here rather than in a not-found.tsx of the photograph's own, which would stand inside the Viewer's shell and put this
 * page's styles in every photograph's first load. Next renders this with every page, so it looks nothing up elsewhere.
 */
export default async function NotFound() {
  const address = photoAddress((await headers()).get(PHOTO_ADDRESS_HEADER));
  const series = address && (await seriesLeftFor(address.slug, address.photoId));
  return (
    <>
      <SiteNav lost />
      <StatusPage
        arrives
        heading="Page not found"
        actions={
          <>
            {series && <Link href={series.href} prefetch={false}>Go to {series.title}<LinkPending /></Link>}
            <Link href={work?.href ?? '/'}>All bodies of work<LinkPending /></Link>
          </>
        }
      >
        This link may be out of date, or the work it pointed to is no longer published.
      </StatusPage>
    </>
  );
}
