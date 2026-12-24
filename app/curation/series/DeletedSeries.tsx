'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import styles from '../curator.module.css';
import { dropOlderWords, forgetDraft, olderWords, setAside } from '../inbox/journey';
import { wasDeletedHere } from './deletePressed';
import { NOTHING_PUBLIC } from '@/lib/curation/series-view';

const TEXTS = { title: 'title', statement: 'statement', shortStatement: 'short statement' } as const;
type TextName = keyof typeof TEXTS;
const NAMES = Object.keys(TEXTS) as TextName[];

/**
 * A deleted series' page, in whichever tab still opens it. Words typed there and never saved are shown, since nothing
 * else on any screen would: to copy, or let go.
 */
export default function DeletedSeries({ seriesId, title, live }: { seriesId: string; title: string; live: boolean }) {
    const headingRef = useRef<HTMLHeadingElement>(null);
    const [left, setLeft] = useState<[TextName, string][]>([]);
    useEffect(() => {
        if (wasDeletedHere(seriesId)) headingRef.current?.focus();
        // No form is left to open on a draft, so what's kept is all from before; a visibility chosen, or a chapter begun, is nothing to copy.
        setAside(seriesId, 'deleted', NAMES);
        for (const key of [`visibility:${seriesId}`, `older:visibility:visibility:${seriesId}`, `new-chapter:title:${seriesId}`, `new-chapter:start:${seriesId}`]) forgetDraft(key);
        setLeft(NAMES.flatMap((name) => olderWords(seriesId, name).map((text): [TextName, string] => [name, text])));
    }, [seriesId]);
    const discard = (name: TextName, text: string) => {
        dropOlderWords(seriesId, name, text);
        setLeft((now) => now.filter(([had, words]) => had !== name || words !== text));
        headingRef.current?.focus();
    };
    return (
        <main className={styles.state}>
            <h1 ref={headingRef} tabIndex={-1}>
                {title} was deleted
            </h1>
            <p>{live ? 'It leaves the site when you publish. Until then visitors still see it.' : `It's gone from the draft. ${NOTHING_PUBLIC}`} No photograph was deleted.</p>
            {left.map(([name, text]) => (
                <div key={`${name} ${text}`} className={styles.notice} role="group" aria-label={`The ${TEXTS[name]} typed here and not saved`} data-tone="change">
                    <p>You typed this {TEXTS[name]} here and never saved it. Copy it if you want to keep it.</p>
                    <p className={styles.olderWords}>{text}</p>
                    <div className={styles.actions}>
                        <button type="button" className={styles.button} onClick={() => discard(name, text)}>
                            Discard<span className={styles.visuallyHidden}>: {TEXTS[name]}</span>
                        </button>
                    </div>
                </div>
            ))}
            <Link className={styles.linkButton} href="/curation/series">
                All series
            </Link>
        </main>
    );
}
