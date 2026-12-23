'use client';

import Link from 'next/link';
import { navItems } from '@/components/site/nav';
import { useSiteRoutes } from '@/components/site/siteRoutesContext';
import styles from './SeriesCatalog.module.css';
import { WORK_TITLE_ID } from './titleId';

/** The way back up. Interface copy, not authored content. */
export const BACK_TO_TOP = 'Back to top';

/**
 * Work's end, with its nav thousands of pixels above: a rule, the way back up to the title, then the other sections'
 * links, in the nav's words. Not a nav: SiteNav is the page's one navigation landmark.
 */
export default function WorkFoot() {
  const routes = useSiteRoutes();
  return (
    <footer className={styles.foot}>
      <ul className={styles.footLinks}>
        <li>
          <a href={`#${WORK_TITLE_ID}`} className={styles.footLink}>
            {BACK_TO_TOP}
          </a>
        </li>
        {navItems(routes)
          .filter((item) => item.section !== 'work')
          .map((item) => (
            <li key={item.section}>
              <Link href={item.href} className={styles.footLink}>
                {item.label}
              </Link>
            </li>
          ))}
      </ul>
    </footer>
  );
}
