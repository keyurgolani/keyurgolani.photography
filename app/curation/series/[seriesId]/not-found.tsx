import type { Metadata } from 'next';
import Link from 'next/link';
import CuratorHeader from '../../CuratorHeader';
import styles from '../../curator.module.css';
import { hasCuratorSession } from '@/lib/curation/auth';

/**
 * A series that isn't there: an address no series could have, or one whose
 * record has gone. The curator's own page, so its header and the way back to
 * the list stay. requireCurator()'s refusals end here too, so without a
 * session it says only that there's no page. The site's own not-found page
 * isn't used for that: importing it puts its styles on every route again.
 */
export const metadata: Metadata = { title: 'Page not found', robots: { index: false, follow: false } };

export default async function SeriesNotFound() {
    if (!(await hasCuratorSession())) {
        return (
            <main className={styles.state}>
                <h1>Page not found</h1>
            </main>
        );
    }
    return (
        <div className={styles.page}>
            <CuratorHeader active="series" />
            <main className={styles.state}>
                <h1>That series isn&apos;t here</h1>
                <p>The draft holds no series at this address. It may have been removed, or the link may be out of date.</p>
                <Link className={styles.linkButton} href="/curation/series">
                    All series
                </Link>
            </main>
        </div>
    );
}
