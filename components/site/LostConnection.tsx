'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useSyncExternalStore, type CSSProperties } from 'react';
import { isViewerPath } from '@/components/viewer/viewerKeys';
import { forgetWaitingPages, keepPageRequests, onWaitingPages, waitingPages } from './pageRequests';

/** Interface copy: a page was pressed, and the connection is gone. */
export const WAITING_TEXT = 'You’re offline. The page you chose opens when the connection is back.';

const NONE: readonly string[] = [];

/**
 * In the element, not a stylesheet: every page would carry the rule, and hardly a visit shows it. Under the menu, where
 * there's a photograph or a heading: at the foot it lay over Home's controls and the last links of the other pages.
 */
const NOTICE: CSSProperties = {
  position: 'fixed',
  inset: 'calc(var(--site-nav-height) + 0.5rem) 0 auto',
  zIndex: 10,
  width: 'fit-content',
  maxWidth: 'min(100vw - 2 * var(--site-gutter), 46ch)',
  margin: '0 auto',
  padding: '0.5rem 0.75rem',
  border: '1px solid var(--gah-rule-strong)',
  borderRadius: 'var(--gah-radius)',
  background: 'var(--gah-raised)',
  color: 'var(--gah-ink)',
  fontFamily: 'var(--gah-font-sans)',
  fontSize: 'var(--gah-type-ui)',
  lineHeight: 1.4,
  textAlign: 'center',
  textWrap: 'balance',
};

/**
 * With no connection, a press on a link leaves the visitor on the page they
 * have, says so, and opens the other one once the connection is back
 * (pageRequests). The notice is a popover, so an open photograph's dialog
 * doesn't cover it. A move from one photograph to the next has its own words
 * by its controls (ViewerShell), and a page that only refreshes itself
 * says nothing.
 */
export default function LostConnection() {
  const pathname = usePathname();
  const waiting = useSyncExternalStore(onWaitingPages, waitingPages, () => NONE);
  useEffect(() => keepPageRequests(), []);
  useEffect(() => forgetWaitingPages(), [pathname]);
  const shown = waiting.some((path) => path !== pathname && !(isViewerPath(path) && isViewerPath(pathname)));
  // The curator's pages say it in their own way.
  if (pathname?.startsWith('/curation')) return null;
  return (
    <>
      <p role="status" className="sr-only">
        {shown ? WAITING_TEXT : ''}
      </p>
      {shown && (
        <p ref={(notice) => notice?.showPopover?.()} popover="manual" aria-hidden="true" data-offline-notice="" style={NOTICE}>
          {WAITING_TEXT}
        </p>
      )}
    </>
  );
}
