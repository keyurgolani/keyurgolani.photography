import { notFound } from 'next/navigation';
import NoScriptHtml from './NoScriptHtml';
import { noScriptNotFound } from '@/lib/site/noScriptNotFound';

function Throw(): never {
  notFound();
}

/**
 * What a page renders in place of calling notFound(): the same answer, a 404 and app/not-found.tsx, with the page for a
 * browser without scripts sent ahead of it. The order matters: the throw ends the render, so what it follows is all the
 * server sends.
 */
export default function Missing({ series = null }: { series?: { href: string; title: string } | null }) {
  return (
    <>
      <NoScriptHtml html={noScriptNotFound(series)} />
      <Throw />
    </>
  );
}
