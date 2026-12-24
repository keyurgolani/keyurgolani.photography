'use client';

import { startTransition, useActionState, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Trash2 } from 'lucide-react';
import styles from '../curator.module.css';
import PressButton from '../PressButton';
import { offWhile } from './useOrder';
import { submitGate, useHydrated } from '../inbox/useHydrated';
import { keepPage } from '../keepPage';
import { deleteSeries } from './actions';
import { rememberDelete, wasDeletedHere } from './deletePressed';
import SeriesAnswer from './SeriesAnswer';
import series from './series.module.css';
import { UNSENT, useLatest, useTurn } from './useTurn';
import { IDLE_SERIES, photoCountLabel, seriesName, type SeriesActionState, type SeriesDetail } from '@/lib/curation/series-view';

const send = keepPage(deleteSeries);

/** What goes with the series, for the question to say and the server to check: it's asked about these, and no others. */
function goesWith({ inWorkOrder, goes }: SeriesDetail): string {
    const places = [inWorkOrder ? 'Work' : '', goes?.onHome ? 'Home' : ''].filter(Boolean);
    if (places.length === 0) return 'Its words go with it.';
    return `Its words go with it, and its ${places.length === 1 ? 'place' : 'places'} on ${places.join(' and ')}.`;
}

/**
 * Delete, last on a series' page: only for one that holds no photographs, and it says so where one does. It asks once,
 * naming the series and what goes with it. It changes the same record as the page's other sections, so it takes its
 * turn with them; the server checks the photographs again. Deleted, the page is read again as DeletedSeries.
 */
export default function DeleteSeries({ detail, activeRevisionId }: { detail: SeriesDetail; activeRevisionId: string | null }) {
    const [answered, dispatch, out] = useActionState(send, IDLE_SERIES);
    const version = String(detail.version);
    const base = activeRevisionId ?? 'none';
    const { busy: pending, unsent, old, take } = useTurn(`${version} ${base}`, answered, out);
    const { goes } = detail;
    const shown = { onWork: detail.inWorkOrder ? 'yes' : 'no', onHome: goes?.onHome ? 'yes' : 'no' };
    const latest = useLatest({ version, base, empty: goes !== undefined, ...shown });
    const state: SeriesActionState = useMemo(() => (unsent ? { status: 'busy', action: 'delete', seriesId: null, message: UNSENT, serial: 0 } : old ? IDLE_SERIES : answered), [unsent, old, answered]);
    const ready = useHydrated();
    const [asking, setAsking] = useState(false);
    const confirming = asking && goes !== undefined;
    const openRef = useRef<HTMLButtonElement>(null);
    const questionRef = useRef<HTMLParagraphElement>(null);
    const answerRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (confirming) questionRef.current?.focus();
    }, [confirming]);
    useEffect(() => {
        if (answered.status === 'idle' || answered.status === 'done') return;
        // Not deleted, so no page follows to take the focus.
        wasDeletedHere(detail.id);
        // The question was about a series that isn't as it was, so it's asked again from its button.
        setAsking(false);
        answerRef.current?.focus();
        // Only a new answer moves focus.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [answered]);
    const cancel = () => {
        setAsking(false);
        openRef.current?.focus();
    };
    const submit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (pending || !confirming) return;
        take(() => {
            const { empty, ...now } = latest.current;
            // A change that went first, in another section, may have given it a photograph, or another place to lose: then it's asked again.
            if (!empty || now.onWork !== shown.onWork || now.onHome !== shown.onHome) return false;
            const form = new FormData();
            for (const [name, value] of Object.entries({ seriesId: detail.id, ...now })) form.set(name, value);
            rememberDelete(detail.id);
            startTransition(() => dispatch(form));
            return true;
        });
    };
    return (
        <section className={series.section} aria-labelledby="delete-heading">
            <h2 id="delete-heading">Delete this series</h2>
            {goes === undefined ? (
                <>
                    <p className={styles.hint}>
                        It holds {photoCountLabel(detail.photoCount).toLowerCase()}, so it can&apos;t be deleted. Take {detail.photoCount === 1 ? 'it' : 'them all'} out of its sequence first. {detail.photoCount === 1 ? 'It stays' : 'They stay'} in the library.
                    </p>
                    <div className={series.jumps}>
                        <a className={styles.linkButton} href="#sequence-heading">
                            Go to its sequence
                        </a>
                    </div>
                </>
            ) : (
                <form method="post" onSubmit={submit} aria-label="Delete this series" {...submitGate(ready)}>
                    {/* Not beside a refusal that says otherwise. */}
                    {state.status === 'stale' ? null : <p className={styles.hint}>It holds no photographs, so it can be deleted.</p>}
                    <div className={styles.actions}>
                        <button ref={openRef} type="button" className={styles.button} aria-expanded={confirming} aria-controls="delete-confirm" onClick={() => (confirming ? cancel() : setAsking(true))} {...offWhile(pending)}>
                            <Trash2 size={16} aria-hidden="true" />
                            Delete series
                        </button>
                    </div>
                    <div id="delete-confirm" role={confirming ? 'group' : undefined} aria-labelledby={confirming ? 'delete-question' : undefined}>
                        {confirming ? (
                            <div className={styles.notice} data-tone="alert">
                                {/* tabIndex -1: the question takes focus when it opens, so it's read first. */}
                                <p id="delete-question" tabIndex={-1} ref={questionRef}>
                                    Delete the series {seriesName(detail.title)}? {goesWith(detail)} No photograph is deleted.
                                </p>
                                <p>{goes.live ? `Visitors go on seeing it until you publish. Then its page, /work/${detail.slug}, is gone.` : "It isn't on the site, so visitors see no change."}</p>
                                <p>{goes.wasPublic ? 'You can put it back until you publish, and after that from History.' : 'You can put it back until you next publish or restore a revision, but not after that.'}</p>
                                {goes.onlyOnHome ? <p>It&apos;s the only series Home features, so choose another before you publish.</p> : null}
                                <div className={styles.actions}>
                                    <button type="button" className={styles.button} onClick={() => pending || cancel()} {...offWhile(pending)}>
                                        Cancel
                                    </button>
                                    <PressButton className={styles.button} off={pending} working={pending ? 'Deleting…' : null}>
                                        Yes, delete it
                                    </PressButton>
                                </div>
                            </div>
                        ) : null}
                    </div>
                </form>
            )}
            <SeriesAnswer state={state} regionRef={answerRef} refreshHref={`/curation/series/${detail.id}`} />
        </section>
    );
}
