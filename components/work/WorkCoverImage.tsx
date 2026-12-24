'use client';

import { useState, ViewTransition, type CSSProperties } from 'react';
import { COVER_TRAVEL } from '@/components/coverTravel';
import ResponsivePhoto from '@/components/ResponsivePhoto';
import { useWhenBackOnline } from '@/components/site/onlineStatus';
import { arriveInFrame, useCoverStandIn } from '@/components/useCoverStandIn';
// Types only: the projection modules pull node:crypto in through lib/media/url.ts, which must stay out of the client bundle.
import type { WorkCover } from '@/lib/catalog/projections/work';
import { coverSizes, isTallCover, type CoverSpan } from './coverSizes';
import styles from './SeriesCatalog.module.css';

export interface WorkCoverImageProps {
    /** The projection's cover, or null when it can't be shown. */
    cover: WorkCover | null;
    /**
     * `lead` for the first cover: at once, at high priority, preloaded from the head. `eager` for the second: at once,
     * at low priority, so the lead has a slow link to itself first (#172's LCP bar). The rest load lazily (#3).
     */
    loading?: 'lead' | 'eager' | 'lazy';
    /** Its entry's share of the row from 48rem up (coverSpans()). */
    span?: CoverSpan;
    /** The name it shares with the cover on its series page, so the photograph travels between the two (coverTravelName()). */
    travelName?: string;
}

/**
 * A series cover in its reserved box on the dark ground, cropped around its
 * focal point. Decorative, outside the link: the title names it. When there is no
 * cover, or the image fails, the box holds a plain text fallback instead of a
 * broken image. ResponsivePhoto reports the failure, once a failed AVIF
 * file's WebP retry fails too, and catches one that failed before hydration.
 * When the connection returns, a new image asks again.
 */
export default function WorkCoverImage({ cover, loading = 'lazy', span = 'wide', travelName }: WorkCoverImageProps) {
    const [failed, setFailed] = useState(false);
    useWhenBackOnline(failed, () => setFailed(false));
    const image = useCoverStandIn(travelName);

    if (cover === null || failed) {
        return (
            <div className={`${styles.frame} ${styles.fallback}`} data-cover="unavailable">
                {/* Hidden from assistive tech, as the cover itself is decorative: the title names the entry's link. */}
                <span className={styles.fallbackText} aria-hidden="true">
                    {failed ? 'This cover didn’t load.' : 'Cover unavailable'}
                </span>
            </div>
        );
    }

    const focal = { '--focal-x': `${cover.focalPoint.x * 100}%`, '--focal-y': `${cover.focalPoint.y * 100}%` } as CSSProperties;
    // Upright, with no focal point of its own: the stylesheet keeps its top. One centred on purpose stays centred.
    const keepTop = isTallCover(cover) && cover.unfocused === true;
    return (
        <div className={styles.frame} style={focal} data-cover={cover.crop} data-shape={isTallCover(cover) ? 'tall' : undefined} data-keep={keepTop ? 'top' : undefined}>
            <ViewTransition name={travelName} {...COVER_TRAVEL} onShare={() => arriveInFrame(travelName)}>
                <ResponsivePhoto
                    ref={image}
                    asset={cover}
                    alt=""
                    sizes={coverSizes(cover, span)}
                    loading={loading === 'lazy' ? 'lazy' : 'eager'}
                    fetchPriority={loading === 'lead' ? 'high' : loading === 'eager' ? 'low' : undefined}
                    preload={loading === 'lead'}
                    onError={() => setFailed(true)}
                    className={styles.cover}
                />
            </ViewTransition>
        </div>
    );
}
