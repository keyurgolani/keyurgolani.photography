'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import styles from '../curator.module.css';
import { useHydrated } from '../inbox/useHydrated';
import PhotoWordsForm from './PhotoWordsForm';
import SeriesAnswer from './SeriesAnswer';
import series from './series.module.css';
import { usePhotoWords } from './usePhotoWords';
import { useLatest } from './useTurn';
import { basisOf, holdsWords } from './wordsDraft';
import { describeHref, describeLabel, IDLE_WORDS, placeLabel, shownUrl, type PhotoWords, type SequencePhoto } from '@/lib/curation/series-view';

interface DescribeViewProps {
    seriesId: string;
    /** Every photograph of the series, in its order. */
    photos: readonly SequencePhoto[];
    /** Those to go through: the ones with no description as the page loaded, and the one its address names. */
    waiting: readonly string[];
    /** The one its address names, or the first. */
    start: string | null;
    activeRevisionId: string | null;
}

type Worded = SequencePhoto & { words: PhotoWords };

/**
 * A series' photographs with no description, one after another (round five): each at the size an Inbox item shows it,
 * beside its row's own form with the description first. Save and next saves as the row does (usePhotoWords.ts) and goes
 * on once the answer says it was saved; a press refused or lost stays on its photograph, with what was typed. Skip keeps
 * what was typed in the tab too. The address names the photograph shown, so a reload opens it again, and it takes the
 * place of the one before, so Back leaves the view, as it does from the Inbox's next item. The last one gives way to what
 * is still left.
 */
export default function DescribeView({ seriesId, photos, waiting, start, activeRevisionId }: DescribeViewProps) {
    const words = usePhotoWords(photos, activeRevisionId ?? 'none');
    const ready = useHydrated();
    const router = useRouter();
    // As the page loaded: one that's described stays in the count, so "3 of 18" is always the third of the same 18.
    const [round, setRound] = useState(waiting);
    // Come back to with Forward, the page is the one first opened, and only the address has moved on.
    const asked = useSearchParams()?.get('describe');
    const [at, setAt] = useState(() => waiting.find((id) => id === asked) ?? start);
    const latest = useLatest(photos);
    const stage = useRef<HTMLDivElement>(null);
    const ended = useRef<HTMLHeadingElement>(null);
    const answerRef = useRef<HTMLDivElement>(null);
    const find = (id: string | null) => photos.find((photo): photo is Worded => photo.id === id && !!photo.words);
    // One taken out of the series meanwhile, in another tab, has no words to save here.
    const list = round.filter(find);
    const current = find(at);
    const after = (id: string) => round.slice(round.indexOf(id) + 1).find((one) => latest.current.some((photo) => photo.id === one && photo.words)) ?? null;
    const go = (id: string | null) => {
        setAt(id);
        // Next keeps its own state in the entry, and reads the page again at this address after a save.
        window.history.replaceState(null, '', describeHref(seriesId, id ?? undefined));
    };
    useLayoutEffect(() => {
        if (at !== null && !current) go(after(at));
        // Only when the page no longer holds the one shown.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [at, current]);
    const described = (id: string) => {
        const held = latest.current.find((photo) => photo.id === id)?.words;
        return !!held && (held.decorative || held.description !== '');
    };
    const { answered } = words;
    // Before the paint, so the photograph just saved never shows again with the words it was given.
    useLayoutEffect(() => {
        if (answered.status === 'idle' || answered.photoId === null) return;
        const { photoId } = answered;
        if (answered.status === 'done' && answered.action === 'back') {
            // Not in this round if its save was in the one before.
            if (!round.includes(photoId)) setRound([photoId, ...round]);
            return go(photoId);
        }
        // Nothing to save is no reason to stay once it has a description, as after a save whose answer was lost.
        if (answered.status === 'done' || (answered.status === 'unchanged' && described(photoId))) return photoId === at ? go(after(photoId)) : undefined;
        // Its form puts focus on a field it's about.
        if (!answered.field) answerRef.current?.focus();
        // Only a new answer moves on.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [answered]);
    // The form takes focus as it opens; the photograph over it comes back into view, and so does what's said at the end.
    const shownBefore = useRef(at);
    useLayoutEffect(() => {
        if (shownBefore.current === at) return;
        shownBefore.current = at;
        if (at === null) ended.current?.focus();
        else stage.current?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
    }, [at]);
    // Loaded ahead, so the next one shows with its form instead of pushing it down.
    const coming = current && find(after(current.id))?.thumbnailUrl;
    useEffect(() => {
        if (coming) new Image().src = shownUrl(coming);
    }, [coming]);
    const said = words.state;
    // "Nothing changed" was about the one before.
    const state = said.status === 'unchanged' && said.photoId !== at ? IDLE_WORDS : said;
    const lacking = list.filter((id) => !described(id));
    const left = ready && at === null ? list.filter((id) => !described(id) || holdsWords(id)) : lacking;
    const again = () => {
        setRound(left);
        go(left[0]);
    };
    const place = current ? placeLabel(photos.indexOf(current), current.name) : '';
    return (
        <section aria-labelledby="describe-heading">
            <div className={series.describeHead}>
                <h1 id="describe-heading">Descriptions</h1>
                {current ? (
                    <p>
                        {list.indexOf(current.id) + 1} of {list.length}
                    </p>
                ) : null}
            </div>
            {current ? (
                <div className={series.describe}>
                    <div ref={stage} className={series.describePhoto}>
                        {current.thumbnailUrl ? <img key={current.id} src={shownUrl(current.thumbnailUrl)} alt="" decoding="async" /> : <p className={styles.hint}>No preview yet: its web copies aren&apos;t ready.</p>}
                        <p className={styles.hint}>{place}</p>
                    </div>
                    <div>
                        <PhotoWordsForm
                            key={`${current.id} ${basisOf(current.words)}`}
                            photoId={current.id}
                            name={place}
                            words={current.words}
                            describing={{ ready, onSkip: () => go(after(current.id)) }}
                            state={state.status !== 'idle' && state.photoId === current.id ? state : IDLE_WORDS}
                            saving={words.saving}
                            pending={false}
                            onSave={(typed) => {
                                // The first one's address may name none, and a reload after a save whose answer was lost would open the next.
                                go(current.id);
                                words.save(current, typed);
                            }}
                            onTyped={words.typed}
                        />
                    </div>
                </div>
            ) : (
                <div>
                    <h2 ref={ended} className={series.describeEnd} tabIndex={-1}>
                        {lacking.length > 0 ? `${lacking.length} still ${lacking.length === 1 ? 'has' : 'have'} no description` : left.length > 0 ? `${left.length} ${left.length === 1 ? 'has' : 'have'} words you haven’t saved` : 'No photograph here is waiting for a description'}
                    </h2>
                    <div className={styles.actions}>
                        {left.length > 0 ? (
                            <button type="button" className={`${styles.button} ${styles.primary}`} onClick={again}>
                                {lacking.length === left.length ? describeLabel(left.length) : `Go through the ${left.length} left`}
                            </button>
                        ) : null}
                        <Link className={styles.linkButton} href="/curation/publish">
                            Preview &amp; publish
                        </Link>
                    </div>
                </div>
            )}
            <SeriesAnswer
                state={state}
                regionRef={answerRef}
                refreshHref={describeHref(seriesId, at ?? undefined)}
                onRefresh={() => {
                    answerRef.current?.focus();
                    router.refresh();
                }}
                offers={words.offers}
                onPutBack={words.putBack}
                pending={words.saving}
            />
        </section>
    );
}
