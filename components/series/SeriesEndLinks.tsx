'use client';

import Link from 'next/link';
import LinkPending from '@/components/site/LinkPending';
import { navItems } from '@/components/site/nav';
import { useSiteRoutes } from '@/components/site/siteRoutesContext';
import BackToTop from '@/components/work/BackToTop';
import { SERIES_TITLE_ID } from './returnPosition';
import styles from './SeriesPage.module.css';

export interface SeriesEndLinksProps {
    workHref: string;
    /** All bodies of work's visible words, which the page's top link shows too. */
    allWork: string;
}

/** A series page's last links, the ones Work ends with (WorkFoot) and All bodies of work, so both pages end the same way. */
export default function SeriesEndLinks({ workHref, allWork }: SeriesEndLinksProps) {
    const routes = useSiteRoutes();
    return (
        <ul role="list" className={styles.endLinks}>
            <li>
                <BackToTop titleId={SERIES_TITLE_ID} className={styles.allWork} />
            </li>
            <li>
                <Link href={workHref} className={styles.allWork}>
                    {allWork}
                    <LinkPending />
                </Link>
            </li>
            {navItems(routes)
                .filter((item) => item.section !== 'work')
                .map((item) => (
                    <li key={item.section}>
                        <Link href={item.href} className={styles.allWork}>
                            {item.label}
                            <LinkPending />
                        </Link>
                    </li>
                ))}
        </ul>
    );
}
