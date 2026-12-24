import type { Metadata } from 'next';
import SiteNotFound from '@/components/site/SiteNotFound';

/**
 * A page the draft doesn't hold (#16): a malformed, unknown, draft or
 * hidden series, or a photo outside it. A draft that's no longer current is
 * DraftChanged's. #21's not-found content, linking inside the preview only.
 */
export const metadata: Metadata = {
  title: { absolute: 'Preview · Page not found' },
  robots: { index: false, follow: false },
  openGraph: null,
  twitter: null,
  alternates: null,
};

export default function PreviewSiteNotFound() {
  return <SiteNotFound />;
}
