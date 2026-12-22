'use client';

import { useLinkStatus } from 'next/link';

/** Inside a Link: a hidden mark for as long as its page is on the way, for the link's own styles to read. */
export default function LinkPending() {
  return useLinkStatus().pending ? <span data-pending="" hidden /> : null;
}
