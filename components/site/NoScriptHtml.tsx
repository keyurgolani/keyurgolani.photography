'use client';

import { useServerInsertedHTML } from 'next/navigation';
import { useRef } from 'react';

/**
 * Puts `html` in the page the server sends, for a browser with scripts off, and nothing in the page React draws. It's
 * for a page whose notFound() comes mid-render: Next then sends its error shell, whose body is empty until a script
 * draws the page (#177), but what was inserted before the throw still goes out with it. `html` goes in as it is, so its
 * author escapes it.
 */
export default function NoScriptHtml({ html }: { html: string }) {
  const sent = useRef(false);
  // Next asks at every flush of the stream, so it's given once.
  useServerInsertedHTML(() => {
    if (sent.current) return null;
    sent.current = true;
    return <noscript dangerouslySetInnerHTML={{ __html: html }} />;
  });
  return null;
}
