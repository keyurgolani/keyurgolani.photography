'use client';

import { useLayoutEffect, useRef } from 'react';

/**
 * The status page's heading, which takes focus when the page replaces one the visitor was on: a move that failed, or a
 * refresh that found the series taken down. The keyboard's place went with the old page, and a screen reader hears what
 * happened. A page opened directly keeps the browser's own start: html[data-hydrated] is set by a parent's later effect
 * (ThemeProvider), so it isn't there yet on the first page.
 * PageAnnouncer leaves a heading that has focus to say the page's name.
 */
export default function StatusHeading({ className, children }: { className: string; children: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (document.documentElement.dataset.hydrated === undefined) return;
    heading.current?.focus();
  }, []);
  return (
    <h1 ref={heading} className={className} tabIndex={-1}>
      {children}
    </h1>
  );
}
