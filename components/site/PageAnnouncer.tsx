'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { useLiveMessage } from '@/components/liveMessage';
import { landing } from './pageLanding';

/** How often a page that isn't settled yet is looked at again. */
const LOOK_MS = 100;

/** The page a path is. A series' photographs are one, since the Viewer says each move itself. */
const pageOf = (pathname: string) => pathname.replace(/\/photo\/[^/]+$/, '/photo');

/**
 * Says each page change once, politely (#266): the new page's own name, once it has rendered, from `data-page-name`
 * where a page has one (its heading says something else), else from its heading. Next's route announcer isn't shown at all
 * (globals.css): it reads the document's title, which can land after the page (#258).
 *
 * Nothing is said for the first page, which the browser tells of, nor where something else says it: a heading that took
 * focus, or the Viewer opening as a dialog, which its own name and focus say. The effects that move focus are the page's,
 * so they've run by the time this one does.
 */
export default function PageAnnouncer() {
  const page = pageOf(usePathname());
  const last = useRef(page);
  const { message, say, drop } = useLiveMessage();
  useEffect(() => {
    if (last.current === page) return;
    last.current = page;
    let timer: ReturnType<typeof setTimeout>;
    const look = () => {
      const heading = document.querySelector('h1');
      const name = document.querySelector<HTMLElement>('[data-page-name]')?.dataset.pageName ?? heading?.getAttribute('aria-label') ?? heading?.textContent;
      if (!name || landing.path === page) timer = setTimeout(look, LOOK_MS);
      else if (heading === null || (heading !== document.activeElement && !document.querySelector('dialog[data-viewer-mode]'))) say(name);
    };
    look();
    return () => {
      clearTimeout(timer);
      drop();
    };
  }, [page, say, drop]);
  return (
    <p className="sr-only" aria-live="polite" data-page-announcer="">
      {message}
    </p>
  );
}
