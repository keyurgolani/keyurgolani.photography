import fs from 'node:fs';
import path from 'node:path';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import AboutFoot from '@/app/about/AboutFoot';
import NextSeries from '@/components/series/NextSeries';
import SeriesEndLinks from '@/components/series/SeriesEndLinks';
import SeriesCatalog from '@/components/work/SeriesCatalog';
import WorkFoot from '@/components/work/WorkFoot';

// Every link that leads on from Work, a series or About marks itself while its page is on the way, and the styles read the mark.

vi.mock('next/link', () => ({
  useLinkStatus: () => ({ pending: true }),
  default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));

const work = { catalogRevision: 'rev', series: [{ id: 'ser_a', slug: 'a', href: '/work/a', title: 'A', shortStatement: null, derived: { photoCount: 1 }, cover: null }] };

describe('a link whose page is on the way', () => {
  it.each([
    ['an entry on Work', <SeriesCatalog key="w" work={work} />],
    ["Work's end links", <WorkFoot key="f" />],
    ["About's end links", <AboutFoot key="a" />],
    ["a series' end links", <SeriesEndLinks key="e" workHref="/work#series-a" allWork="All work" />],
    ['the next series', <NextSeries key="n" next={{ slug: 'b', title: 'B', href: '/work/b', cover: null }} label="Next series" />],
  ])('%s carries the mark, outside its name', (_, page) => {
    render(page);
    const links = screen.getAllByRole('link').filter((link) => !link.getAttribute('href')?.startsWith('#'));
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(link.querySelector('[data-pending]')).not.toBeVisible();
  });

  it('a photograph dims behind any link of its own that is waiting: Close, the next series, or the name', () => {
    const css = fs.readFileSync(path.join(process.cwd(), 'components/viewer/StoryViewer.module.css'), 'utf8');
    expect(css).toMatch(/\.viewer:has\(\[aria-busy='true'\], \[data-pending\]\) \[data-viewer-current\] \{\s*animation: waiting/);
    for (const [file, link] of [['StoryViewer.tsx', 'NEXT_SERIES_LABEL}'], ['ViewerChrome.tsx', '{CLOSE_LABEL}'], ['ViewerCopyright.tsx', '{COPYRIGHT}']]) {
      expect(fs.readFileSync(path.join(process.cwd(), 'components/viewer', file), 'utf8'), link).toMatch(new RegExp(`${link.replace(/[{}]/g, '\\$&')}[^<]*<LinkPending />`));
    }
  });

  it.each(['components/work/SeriesCatalog.module.css', 'components/series/SeriesPage.module.css', 'app/about/about.module.css'])('%s lowers and thickens a waiting end link', (file) => {
    const css = fs.readFileSync(path.join(process.cwd(), file), 'utf8');
    expect(css).toMatch(/\.(footLink|allWork):is\(:active, :has\(\[data-pending\]\)\) \{\s*text-decoration-thickness: 2px/);
    expect(css).toMatch(/\.(footLink|allWork):is\(:focus-visible, :has\(\[data-pending\]\)\) \{\s*text-underline-offset: 0\.4em/);
  });

  it.each(['components/work/SeriesCatalog.module.css', 'components/series/SeriesPage.module.css'])('%s keeps the press while it waits', (file) => {
    const css = fs.readFileSync(path.join(process.cwd(), file), 'utf8');
    expect(css).toMatch(/:is\(:active, :has\(\[data-pending\]\)\)[^{]*\{\s*transform: scale\(0\.98\)/);
    expect(css).toMatch(/:has\(\[data-pending\]\)[^{]*\{\s*animation: waiting/);
  });
});
