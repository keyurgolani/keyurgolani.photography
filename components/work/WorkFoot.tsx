'use client';

import Link from 'next/link';
import Copyright from '@/components/site/Copyright';
import LinkPending from '@/components/site/LinkPending';
import { navItems } from '@/components/site/nav';
import { useSiteRoutes } from '@/components/site/siteRoutesContext';
import BackToTop from './BackToTop';
import styles from './SeriesCatalog.module.css';
import { WORK_TITLE_ID } from './titleId';

/**
 * Work's end, with its nav thousands of pixels above: a rule, the way back up to the title, then the other sections'
 * links, in the nav's words, and whose photographs they are. Not a nav: SiteNav is the page's one navigation landmark.
 */
export default function WorkFoot() {
  const routes = useSiteRoutes();
  return (
    <footer className={styles.foot}>
      <ul role="list" className={styles.footLinks}>
        <li>
          <BackToTop titleId={WORK_TITLE_ID} className={styles.footLink} />
        </li>
        {navItems(routes)
          .filter((item) => item.section !== 'work')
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
