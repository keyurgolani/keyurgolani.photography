import { notFound } from 'next/navigation';
import EarlyHtml from './EarlyHtml';
import { earlyNotFound } from '@/lib/site/earlyPage';

function Throw(): never {
  notFound();
}

/**
 * What a page renders in place of calling notFound(): the same answer, a 404 and app/not-found.tsx, with a plain copy of
 * that page sent ahead of it, to be seen until the scripts are in. The order matters: the throw ends the render, so what
 * it follows is all the server sends.
 */
export default function Missing({ series = null }: { series?: { href: string; title: string } | null }) {
  return (
    <>
      <EarlyHtml html={earlyNotFound(series)} />
      <Throw />
    </>
  );
}
