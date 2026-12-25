'use client';

import { useContext } from 'react';
import IntentPrefetchLink from '@/components/IntentPrefetchLink';
import Copyright, { COPYRIGHT } from '@/components/site/Copyright';
import LinkPending from '@/components/site/LinkPending';
import { useSiteRoutes } from '@/components/site/siteRoutesContext';
import styles from './StoryViewer.module.css';
import { ViewerContext } from './viewerContext';

/**
 * Whose photographs these are, under the photograph's words. On a photograph's own page, where a visitor sent one
 * photograph may start, the name leads to the person. Over a series, whose menu is a Close away, it's plain words.
 */
export default function ViewerCopyright() {
    const { aboutHref } = useSiteRoutes();
    if (useContext(ViewerContext)?.mode !== 'page') return <Copyright />;
    return (
        <IntentPrefetchLink href={aboutHref()} className={styles.person} data-copyright="">
            {COPYRIGHT}
            <LinkPending />
        </IntentPrefetchLink>
    );
}
