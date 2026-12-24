'use client';

import { useLayoutEffect, useRef } from 'react';

/**
 * The status page's heading, which takes focus when the page replaces one the visitor was on: a move that failed, or a
 * refresh that found the series taken down. The keyboard's place went with the old page, and a screen reader hears what
 * happened. A page opened directly keeps the browser's own start: html[data-hydrated] is set by a parent's later effect
 * (ThemeProvider), so it isn't there yet on the first page.
 *
 * Next's route announcer would say it a second time, so it's hidden while the heading is there, and let go, emptied,
 * before the next page's name is written. That's quietRouteAnnouncer's job in brief (components/viewer/routeAnnouncer.ts):
 * this module is in every route's first load, by way of app/error.tsx, and the whole of it would cost each one 1.3 KB.
 */
export default function StatusHeading({ className, children }: { className: string; children: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (document.documentElement.dataset.hydrated === undefined) return;
    const announcer = document.querySelector('next-route-announcer');
    announcer?.setAttribute('aria-hidden', 'true');
    heading.current?.focus();
    return () => {
      const said = announcer?.shadowRoot?.firstChild?.firstChild;
      if (said) said.nodeValue = '';
      announcer?.removeAttribute('aria-hidden');
    };
  }, []);
  return (
    <h1 ref={heading} className={className} tabIndex={-1}>
      {children}
    </h1>
  );
}
