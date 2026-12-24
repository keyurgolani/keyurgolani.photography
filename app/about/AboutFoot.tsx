'use client';

import Link from 'next/link';
import Copyright from '@/components/site/Copyright';
import LinkPending from '@/components/site/LinkPending';
import { navItems } from '@/components/site/nav';
import { useSiteRoutes } from '@/components/site/siteRoutesContext';
import styles from './about.module.css';

/**
 * About's end on a phone, where the nav has scrolled away: a rule, then the other sections' links in the nav's words, as
 * Work ends (WorkFoot). A wider window keeps only the line that says whose photographs these are. The page is too short for a way back up. Not a nav: SiteNav is the page's one navigation landmark.
 */
export default function AboutFoot() {
  const routes = useSiteRoutes();
  return (
    <footer className={styles.foot}>
      <ul role="list" className={styles.footLinks}>
        {navItems(routes)
          .filter((item) => item.section !== 'about')
          .map((item) => (
            <li key={item.section}>
              <Link href={item.href} className={styles.footLink}>
                {item.label}
                <LinkPending />
              </Link>
            </li>
          ))}
      </ul>
      <Copyright />
    </footer>
  );
}
