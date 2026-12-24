'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Undo2 } from 'lucide-react';
import styles from '../curator.module.css';
import { dropOlderWords, forgetDraft, olderWords, setAside } from '../inbox/journey';
import { submitGate, useHydrated } from '../inbox/useHydrated';
import { useKeptAction } from '../keepPage';
import PressButton from '../PressButton';
import { putBackSeries } from './actions';
import { rememberPutBack, wasDeletedHere, wasPutBackHere } from './deletePressed';
import SeriesAnswer from './SeriesAnswer';
import series from './series.module.css';
import { IDLE_SERIES } from '@/lib/curation/series-view';

const TEXTS = { title: 'title', statement: 'statement', shortStatement: 'short statement' } as const;
type TextName = keyof typeof TEXTS;
const NAMES = Object.keys(TEXTS) as TextName[];

/** Where the delete stands: waiting for a publish, or done, and then whether History can bring the series back. */
function standing({ live, wasPublic, canPutBack }: { live: boolean; wasPublic: boolean; canPutBack: boolean }): string {
    if (live) return 'It leaves the site when you publish. Until then visitors still see it.';
    if (canPutBack || !wasPublic) return `It's gone from the draft${wasPublic ? '. It isn\'t on the site' : ', and was never on the site'}, so visitors see no change.`;
    return "It's gone from the draft and the site.";
}

/**
 * A deleted series' page, in whichever tab still opens it. Words typed there and never saved are shown, since nothing
 * else on any screen would: to copy, or let go. Until the delete is published, Put it back undoes it, and the series'
 * own page follows.
 */
export default function DeletedSeries({ seriesId, title, live, wasPublic, version, activeRevisionId, canPutBack }: { seriesId: string; title: string; live: boolean; wasPublic: boolean; version: number; activeRevisionId: string | null; canPutBack: boolean }) {
    const [state, dispatch, out] = useActionState(useKeptAction(putBackSeries), IDLE_SERIES);
    const ready = useHydrated();
    const answerRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (state.status === 'idle' || state.status === 'done') return;
        // Not put back, so no page follows to take the focus.
        wasPutBackHere(seriesId);
        answerRef.current?.focus();
        // Only a new answer moves focus.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [state]);
    const history = wasPublic && !live && !canPutBack;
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
            <p>{standing({ live, wasPublic, canPutBack })} No photograph was deleted.</p>
            {history ? <p>To bring it back, restore a revision that had it, in History.</p> : null}
            <SeriesAnswer state={state} regionRef={answerRef} refreshHref={`/curation/series/${seriesId}`} />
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
            <div className={series.jumps}>
                {canPutBack ? (
                    <form action={dispatch} aria-label="Put this series back" onSubmit={(event) => (out ? event.preventDefault() : rememberPutBack(seriesId))} {...submitGate(ready)}>
                        <input type="hidden" name="seriesId" value={seriesId} />
                        <input type="hidden" name="version" value={version} />
                        <input type="hidden" name="base" value={activeRevisionId ?? 'none'} />
                        <PressButton className={styles.button} off={out} working={out ? 'Putting it back…' : null}>
                            <Undo2 size={16} aria-hidden="true" />
                            Put it back
                        </PressButton>
                    </form>
                ) : null}
                {history ? (
                    <a className={styles.linkButton} href="/curation/publish#history">
                        Open History
                    </a>
                ) : null}
                <Link className={styles.linkButton} href="/curation/series">
                    All series
                </Link>
            </div>
        </main>
    );
}
