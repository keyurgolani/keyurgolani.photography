'use client';

import { useServerInsertedHTML } from 'next/navigation';
import { useRef } from 'react';

/**
 * Puts `html` in the page the server sends, and nothing in the page React draws. It's for a page whose render throws, as
 * a notFound() does: Next then sends its error shell, whose body is empty until every script is in and has drawn the
 * page (#177), a white window for seconds on a slow connection and for good without scripts. What was inserted before
 * the throw still goes out with it, and a browser paints it at once. React clears the body as it draws the page, so it
 * takes this one's place in one frame. `html` goes in as it is, so its author escapes it.
 */
export default function EarlyHtml({ html }: { html: string }) {
  const sent = useRef(false);
  // Next asks at every flush of the stream, so it's given once.
  useServerInsertedHTML(() => {
    if (sent.current) return null;
    sent.current = true;
    return <div lang="en" dangerouslySetInnerHTML={{ __html: html }} />;
  });
  return null;
}
