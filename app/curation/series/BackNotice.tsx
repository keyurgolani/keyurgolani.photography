'use client';

import { useEffect, useRef, useState } from 'react';
import styles from '../curator.module.css';
import { wasPutBackHere } from './deletePressed';
import { backAnswer, MADE_BY_DELETE_RE, NOTHING_PUBLIC, type SeriesDetail } from '@/lib/curation/series-view';

/** What Put it back did, on the series' page that takes the place of the deleted one's, with the focus its button had. */
export default function BackNotice({ detail }: { detail: SeriesDetail }) {
    const noticeRef = useRef<HTMLParagraphElement>(null);
    const [here, setHere] = useState(false);
    useEffect(() => {
        if (wasPutBackHere(detail.id)) setHere(true);
    }, [detail.id]);
    useEffect(() => {
        if (here) noticeRef.current?.focus();
    }, [here]);
    return here ? (
        <p ref={noticeRef} tabIndex={-1} className={styles.notice} data-tone="done">
            {backAnswer({ title: detail.title, slug: detail.slug, onWork: detail.inWorkOrder, onHome: detail.goes?.onHome ?? false, newAddress: MADE_BY_DELETE_RE.test(detail.slug) })} {NOTHING_PUBLIC}
        </p>
    ) : null;
}
