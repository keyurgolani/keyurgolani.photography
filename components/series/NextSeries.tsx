'use client';

import { useState } from 'react';
import { coverTravelName } from '@/components/coverTravel';
import IntentPrefetchLink from '@/components/IntentPrefetchLink';
import { keepRoads } from '@/components/keepRoads';
import LinkPending from '@/components/site/LinkPending';
// Types only: the projection pulls node:crypto in through lib/media/url.ts, which must stay out of the client bundle.
import type { SeriesNext } from '@/lib/catalog/projections/series';
import { nextSizes } from './seriesCopy';
import SeriesPhoto from './SeriesPhoto';
import styles from './SeriesPage.module.css';

/**
 * The next series at the end of this one: the cover its page opens with, whole, and its title. On a press the cover
 * travels to its place there (components/coverTravel.ts). It takes the shared name only then, so All bodies of work, whose list has
 * this cover too, never sends it flying past the series the visitor is leaving.
 */
export default function NextSeries({ next, label }: { next: SeriesNext; label: string }) {
    const [pressed, setPressed] = useState(false);
    return (
        <p className={styles.next}>
            <IntentPrefetchLink href={next.href} className={styles.nextLink} data-ring-room="" onClick={() => setPressed(true)}>
                <span className={styles.nextLabel}>{label}</span>{' '}
                {next.cover !== null && (
                    <SeriesPhoto
                        image={next.cover.image}
                        alt=""
                        sizes={nextSizes(next.cover.image)}
                        focalPoint={next.cover.focalPoint}
                        crop={next.cover.crop}
                        intrinsic
                        frameClassName={`${styles.thumbFrame} ${styles.nextFrame}`}
                        travelName={pressed ? coverTravelName(next.slug) : null}
                    />
                )}
                <span className={styles.nextTitle}>{keepRoads(next.title)}</span>
                <LinkPending />
            </IntentPrefetchLink>
        </p>
    );
}
