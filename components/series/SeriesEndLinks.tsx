'use client';

import Link from 'next/link';
import type { MouseEvent } from 'react';
import { navItems } from '@/components/site/nav';
import { useSiteRoutes } from '@/components/site/siteRoutesContext';
import { BACK_TO_TOP } from '@/components/work/titleId';
import { focusHeading, SERIES_TITLE_ID } from './returnPosition';
import styles from './SeriesPage.module.css';

export interface SeriesEndLinksProps {
    workHref: string;
    /** All work's visible words, which the page's top link shows too. */
    allWork: string;
}

/**
 * Up to the title in place, with focus on it, so the next Tab is the cover. The link's own jump would add a history entry
 * without Next's state, and closing a photograph opened from there would reload the page and lose the visitor's place.
 */
function toTop(event: MouseEvent<HTMLAnchorElement>): void {
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    focusHeading();
    window.scrollTo({ top: 0, behavior: 'instant' });
}

/** A series page's last links, the ones Work ends with (WorkFoot) and All work, so both pages end the same way. */
export default function SeriesEndLinks({ workHref, allWork }: SeriesEndLinksProps) {
    const routes = useSiteRoutes();
    return (
        <ul className={styles.endLinks}>
            <li>
                <a href={`#${SERIES_TITLE_ID}`} className={styles.allWork} onClick={toTop}>
                    {BACK_TO_TOP}
                </a>
            </li>
            <li>
                <Link href={workHref} className={styles.allWork}>
                    {allWork}
                </Link>
            </li>
            {navItems(routes)
                .filter((item) => item.section !== 'work')
                .map((item) => (
                    <li key={item.section}>
                        <Link href={item.href} className={styles.allWork}>
                            {item.label}
                        </Link>
                    </li>
                ))}
        </ul>
    );
}
