'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { MouseEvent } from 'react';
import ThemeMenu from '@/components/ThemeMenu';
import LinkPending from './LinkPending';
import { currentSection, navItems } from './nav';
import { useSiteRoutes } from './siteRoutesContext';
import styles from './SiteNav.module.css';

/** In place: a jump's own history entry lacks Next's state, and would cost a press of Back. Without scripts it's the jump. */
function skip(event: MouseEvent) {
  event.preventDefault();
  document.getElementById('content')?.focus();
}

/**
 * The site navigation: a skip link that shows only under keyboard focus, then
 * the wordmark, the Home, Work, and About links, and the theme toggle. It has no visibility state, timers, or positioning of its own,
 * so Home's chrome places it and decides when it shows. Its hrefs come from
 * the site's RouteBuilder, so inside #16's preview they stay in the preview.
 * It looks the same on every page, but for the glass Home's floats on.
 *
 * `lost` is for the not-found page, which is no section's, whatever its address says: no link is the current page.
 */
export default function SiteNav({ lost = false }: { lost?: boolean }) {
  const routes = useSiteRoutes();
  const here = currentSection(usePathname(), routes.basePath);
  const section = lost ? null : here;
  return (
    <>
      <a href="#content" className={styles.skip} onClick={skip}>
        Skip to content
      </a>
      <nav aria-label="Primary" className={styles.nav} data-glass={section === 'home' ? 'bar' : undefined}>
        <div className={styles.start}>
          {/*
            The name holds the visible "KG Keyur Golani" in order (WCAG 2.5.3). The space
            keeps the two spans separate words in the text; the flex row doesn't render it.
          */}
          <Link href={routes.homeHref()} className={styles.wordmark} aria-label="KG, Keyur Golani">
            <span className={styles.monogram}>KG</span>{' '}
            <span className={styles.name}>Keyur Golani</span>
          </Link>
        </div>
        <ul className={styles.items}>
          {navItems(routes).map((item) => (
            <li key={item.section}>
              <Link href={item.href} className={styles.item} aria-current={item.section === section ? 'page' : undefined}>
                {item.label}
                <LinkPending />
              </Link>
            </li>
          ))}
        </ul>
        <div className={styles.end}>
          <ThemeMenu />
        </div>
      </nav>
      {/* Where the skip lands: past the menu on every page, Home's included, whose <main> holds the menu. Never seen, so it shows no ring. */}
      <span id="content" tabIndex={-1} className="sr-only" />
    </>
  );
}
