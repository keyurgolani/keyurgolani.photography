'use client';

import { usePathname } from 'next/navigation';
import { useRef } from 'react';
import IntentPrefetchLink from '@/components/IntentPrefetchLink';
import ThemeMenu from '@/components/ThemeMenu';
import LinkPending from './LinkPending';
import { currentSection, navItems } from './nav';
import { useReturningMenu } from './returningMenu';
import { useSiteRoutes } from './siteRoutesContext';
import { skip } from './skip';
import styles from './SiteNav.module.css';

/**
 * The site navigation: a skip link that shows only under keyboard focus, then
 * the wordmark, the Home, Work, and About links, and the theme toggle. Home's chrome places it there and
 * decides when it shows. On a phone's Work, series and About pages it comes back over the page as the visitor scrolls up
 * (returningMenu.ts). Its hrefs come from
 * the site's RouteBuilder, so inside #16's preview they stay in the preview.
 * It looks the same on every page, but for the glass Home's floats on. Its links fetch their pages on a visitor's
 * intent (IntentPrefetchLink), not on sight: every page asked for all of them, twice, and most were never pressed.
 *
 * `lost` is for the not-found page, which is no section's, whatever its address says: no link is the current page.
 */
export default function SiteNav({ lost = false }: { lost?: boolean }) {
  const routes = useSiteRoutes();
  const here = currentSection(usePathname(), routes.basePath);
  const section = lost ? null : here;
  const nav = useRef<HTMLElement>(null);
  const { place, room } = useReturningMenu(nav, section === 'work' || section === 'about');
  return (
    <>
      {/* While the menu is off its place, this is too: at the page's top, Shift+Tab onto it would take the page there. */}
      <a href="#content" className={styles.skip} style={place && { position: 'fixed', zIndex: 4 }} onClick={skip}>
        Skip to content
      </a>
      <nav ref={nav} aria-label="Primary" className={styles.nav} data-menu={place} data-glass={section === 'home' || place ? 'bar' : undefined}>
        <div className={styles.start}>
          {/*
            The name holds the visible "KG Keyur Golani" in order (WCAG 2.5.3). The space
            keeps the two spans separate words in the text; the flex row doesn't render it.
          */}
          <IntentPrefetchLink href={routes.homeHref()} className={styles.wordmark} aria-label="KG, Keyur Golani">
            <span className={styles.monogram}>KG</span>{' '}
            <span className={styles.name}>Keyur Golani</span>
          </IntentPrefetchLink>
        </div>
        <ul className={styles.items}>
          {navItems(routes).map((item) => (
            <li key={item.section}>
              <IntentPrefetchLink href={item.href} className={styles.item} aria-current={item.section === section ? 'page' : undefined}>
                {item.label}
                <LinkPending />
              </IntentPrefetchLink>
            </li>
          ))}
        </ul>
        <div className={styles.end}>
          <ThemeMenu />
        </div>
      </nav>
      {place && <div style={{ height: room }} data-menu-room="" />}
      {/* Where the skip lands: past the menu on every page, Home's included, whose <main> holds the menu. Never seen, so it shows no ring. */}
      <span id="content" tabIndex={-1} className="sr-only" />
    </>
  );
}
