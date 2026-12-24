import type { Metadata } from 'next';
import Link from 'next/link';
import StatusPage from '@/components/site/StatusPage';
import { requireCurator } from '@/lib/curation/auth';
import SignOut from './SignOut';

/**
 * Where the login sends a signed-in curator: a way into the Inbox, and Sign
 * out. It reads nothing from the data root.
 */
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Curation', robots: { index: false, follow: false } };

export default async function CurationPage() {
  await requireCurator({ read: true });
  return (
    <StatusPage
      standalone
      heading="Curation"
      actions={
        <>
          <Link href="/curation/inbox">Open the inbox</Link>
          <SignOut />
        </>
      }
    >
      The curator is on, and you&apos;re signed in. If you came from another tab, go back to it: that page is as you left it.
    </StatusPage>
  );
}
