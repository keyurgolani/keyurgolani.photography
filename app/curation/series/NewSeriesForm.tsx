'use client';

import { startTransition, useActionState, useEffect, useRef, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import styles from '../curator.module.css';
import DraftNote from '../inbox/DraftNote';
import { forgetDraft, NEW_SERIES_KEY as KEY, rememberDraft, rememberedDraft } from '../inbox/journey';
import { submitGate, useHydrated } from '../inbox/useHydrated';
import { useKeptText } from '../inbox/useKeptText';
import { keepPage } from '../keepPage';
import { createSeries } from './actions';
import SeriesAnswer from './SeriesAnswer';
import { useAnswerAmong } from './useTurn';
import series from './series.module.css';
import { IDLE_SERIES, NOTHING_PUBLIC, SLUG_HINT } from '@/lib/curation/series-view';

const create = keepPage(createSeries);

/** What the submit button says while an action is out: unavailable, but focusable still (#1's focus contract). */
const offWhile = (pending: boolean) => ({ 'aria-disabled': pending || undefined, 'data-off': pending ? 'true' : undefined });

/** From getRandomValues, which a page not on https has too, unlike randomUUID. */
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');

/**
 * New series (#150's 2a): a title, and a web address if the curator wants
 * one other than the title's. The server makes the series a draft from
 * `photos edit`'s newSeries(), so nothing is public until a publish. A made
 * series empties the form, but for what was typed for the next one meanwhile,
 * and the answer links to its page; a refusal about a field shows by it,
 * keeping what was typed. The form carries the live
 * revision the page showed, so a publish since answers refresh, and a key
 * that stays the same until a series is made, so pressing again after a lost
 * answer, or after leaving the page, never makes a second one.
 */
export default function NewSeriesForm({ activeRevisionId }: { activeRevisionId: string | null }) {
    const [state, dispatch, pending] = useActionState(create, IDLE_SERIES);
    const { old, press } = useAnswerAmong(state);
    // The form submits by hand, so it waits at the submit gate until it has mounted.
    const ready = useHydrated();
    const title = useKeptText('new-series:title');
    const slug = useKeptText('new-series:slug');
    const setTitle = title.setText;
    const setSlug = slug.setText;
    const titleRef = useRef<HTMLInputElement>(null);
    const slugRef = useRef<HTMLInputElement>(null);
    const answerRef = useRef<HTMLDivElement>(null);
    const key = useRef<string | null>(null);
    /** What the last press sent. */
    const sent = useRef({ title: '', slug: '' });
    // Submitting by hand, not through <form action>, so React never resets the form after a refusal, which would lose what was typed.
    const submit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        // While an action is out its button says so with aria-disabled, not `disabled`, which would drop focus to the body.
        if (pending) return;
        const form = new FormData(event.currentTarget);
        sent.current = { title: title.text, slug: slug.text };
        key.current ??= rememberedDraft(KEY, 'pressed')?.key ?? newKey();
        // Kept before it's sent: the page can be gone by the time the answer is.
        rememberDraft(KEY, 'pressed', { key: key.current });
        form.set('key', key.current);
        press();
        startTransition(() => dispatch(form));
    };
    // Each answer is a new state, so this runs once for each.
    useEffect(() => {
        if (state.status === 'idle') return;
        if (state.status === 'done') {
            key.current = null;
            forgetDraft(KEY);
            const typed = [titleRef.current, slugRef.current];
            if (typed[0]?.value === sent.current.title) setTitle('');
            if (typed[1]?.value === sent.current.slug) setSlug('');
            // Someone typing the next one goes on typing; the region is read out all the same.
            if (typed.some((field, index) => field === document.activeElement && field?.value !== [sent.current.title, sent.current.slug][index])) return;
        }
        if (state.field === 'title') titleRef.current?.focus();
        else if (state.field === 'slug') slugRef.current?.focus();
        else answerRef.current?.focus();
    }, [state, setTitle, setSlug]);
    const error = (name: 'title' | 'slug') => (state.status === 'invalid' && state.field === name ? state.message : null);
    const titleError = error('title');
    const slugError = error('slug');
    return (
        <section className={`${styles.box} ${series.newSeries}`} aria-labelledby="new-series-heading">
            <h2 className={styles.boxTitle} id="new-series-heading">
                New series
            </h2>
            <p className={styles.hint}>It starts as a draft with no photographs. {NOTHING_PUBLIC}</p>
            <form method="post" onSubmit={submit} aria-labelledby="new-series-heading" {...submitGate(ready)}>
                <input type="hidden" name="base" value={activeRevisionId ?? 'none'} />
                <label className={styles.label}>
                    Title
                    <input
                        ref={titleRef}
                        className={styles.control}
                        name="title"
                        value={title.text}
                        onChange={(event) => setTitle(event.target.value)}
                        autoComplete="off"
                        aria-invalid={titleError ? true : undefined}
                        aria-describedby={titleError ? 'new-series-title-error' : undefined}
                    />
                </label>
                {titleError ? (
                    <p className={styles.fieldError} id="new-series-title-error" data-state="invalid">
                        {titleError}
                    </p>
                ) : null}
                <label className={styles.label}>
                    Web address (optional)
                    <input
                        ref={slugRef}
                        className={styles.control}
                        name="slug"
                        value={slug.text}
                        onChange={(event) => setSlug(event.target.value)}
                        // A web address is ASCII, so UTF-16 units are its characters; anything else is refused anyway.
                        maxLength={64}
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        aria-invalid={slugError ? true : undefined}
                        aria-describedby={slugError ? 'new-series-slug-error new-series-slug-hint' : 'new-series-slug-hint'}
                    />
                </label>
                {slugError ? (
                    <p className={styles.fieldError} id="new-series-slug-error" data-state="invalid">
                        {slugError}
                    </p>
                ) : null}
                <p className={styles.hint} id="new-series-slug-hint">
                    {SLUG_HINT}
                </p>
                {title.kept === null && slug.kept === null ? null : <DraftNote kept={title.kept !== false && slug.kept !== false} />}
                <div className={styles.actions}>
                    <button type="submit" className={`${styles.button} ${styles.primary}`} {...offWhile(pending)}>
                        <Plus size={16} aria-hidden="true" />
                        Make series
                    </button>
                </div>
            </form>
            <SeriesAnswer state={old ? IDLE_SERIES : state} regionRef={answerRef} refreshHref="/curation/series" />
        </section>
    );
}
