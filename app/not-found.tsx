import Link from 'next/link';
import LinkPending from '@/components/site/LinkPending';
import SiteNav from '@/components/site/SiteNav';
import StatusPage from '@/components/site/StatusPage';
import { NAV_ITEMS } from '@/components/site/nav';
import { notFoundMetadata } from '@/lib/site/metadata';

const work = NAV_ITEMS.find((item) => item.section === 'work');

export const metadata = notFoundMetadata;

export default function NotFound() {
  return (
    <>
      <SiteNav lost />
      <StatusPage heading="Page not found" actions={<Link href={work?.href ?? '/'}>All bodies of work<LinkPending /></Link>}>
        This link may be out of date, or the work it pointed to is no longer published.
      </StatusPage>
    </>
  );
}
