import Link from 'next/link';
import { FileCheck2, GalleryVerticalEnd, Inbox } from 'lucide-react';
import ThemeMenu from '@/components/ThemeMenu';
import PressLost from './PressLost';
import SignOut from './SignOut';
import styles from './curator.module.css';

export type CuratorScreen = 'inbox' | 'series' | 'publish';

interface CuratorHeaderProps {
    active: CuratorScreen;
}

/**
 * The curator's header, from the approved Gallery After Hours mockup
 * (`CuratorHeader`): "Portfolio curation" back to the site, the Inbox, #150's
 * Series and "Preview & publish" screens, and View site, plus
 * 14-2b's Sign out. #14's Inbox renders it first, and #16's Publish screen
 * and #150's Series screen reuse it with `active="publish"` and `"series"`.
 */
export default function CuratorHeader({ active }: CuratorHeaderProps) {
    return (
        <header className={styles.header}>
            <Link href="/" className={styles.wordmark}>
                <span className={styles.monogram} aria-hidden="true">
                    KG
                </span>
                Portfolio curation
            </Link>
            <nav aria-label="Curation" className={styles.screens}>
                <Link href="/curation/inbox" className={styles.screen} aria-current={active === 'inbox' ? 'page' : undefined}>
                    <Inbox size={16} aria-hidden="true" />
                    Inbox
                </Link>
                <Link href="/curation/series" className={styles.screen} aria-current={active === 'series' ? 'page' : undefined}>
                    <GalleryVerticalEnd size={16} aria-hidden="true" />
                    Series
                </Link>
                <Link href="/curation/publish" className={styles.screen} aria-current={active === 'publish' ? 'page' : undefined}>
                    <FileCheck2 size={16} aria-hidden="true" />
                    <span>
                        <span className={styles.screenLead}>Preview &amp; </span>publish
                    </span>
                </Link>
            </nav>
            <div className={styles.headerEnd}>
                <Link href="/" className={`${styles.screen} ${styles.viewSite}`}>
                    View site
                </Link>
                <SignOut buttonClassName={styles.signOut} />
                {/* Last, as in the visitor nav, where the control is always the top right corner (P2-4). */}
                <ThemeMenu placement="curator" />
            </div>
            <PressLost />
        </header>
    );
}
