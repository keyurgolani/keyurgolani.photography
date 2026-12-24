'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Plus, X } from 'lucide-react';
import styles from '../curator.module.css';
import PressButton from '../PressButton';
import DraftNote from '../inbox/DraftNote';
import { submitGate, useHydrated } from '../inbox/useHydrated';
import { useKeptText } from '../inbox/useKeptText';
import { orderSeries } from './actions';
import { errorFor, offWhile, useOrder, type Press, type Undo } from './useOrder';
import PhotoStrip from './PhotoStrip';
import { useLatest } from './useTurn';
import SeriesAnswer from './SeriesAnswer';
import series from './series.module.css';
import { placeLabel, type SequencePhoto, type SeriesOrderView } from '@/lib/curation/series-view';

/** Where a chapter starts, as chosen. A photograph taken out of the series meanwhile can't start one, so the choice goes back to the stored start, not to the first photograph as the browser's own would. */
function StartSelect({ stored, photos, label, children }: { stored: string; photos: SequencePhoto[]; label: string; children: ReactNode }) {
    const [chosen, setChosen] = useState(stored);
    const start = photos.some((photo) => photo.id === chosen) ? chosen : stored;
    return (
        <>
            <label className={styles.label}>
                Starts at
                <select className={styles.control} name="startPhotoId" value={start} onChange={(event) => setChosen(event.target.value)} aria-label={label}>
                    {children}
                </select>
            </label>
            <PhotoStrip photos={photos} photoId={start} onChoose={setChosen} />
        </>
    );
}

/**
 * A series' chapters (#150's 2b): each by its title and the photograph it
 * starts at, with Move start and Remove chapter, then Add a chapter. A
 * chapter runs from its start to the next one's, so a start is chosen from
 * the series' photographs. The new chapter's title is cleaned as `photos
 * sequence chapter add` cleans it, and a refusal about it or its start
 * shows by that field; a move's refusal shows in the answer. What's typed
 * and chosen for it stays in this tab until it's added.
 */
export default function ChapterEditor({ seriesId, order, activeRevisionId }: { seriesId: string; order: SeriesOrderView; activeRevisionId: string | null }) {
    const { state, answered, pending, working, send, submit, answerRef, away, offer, putBack, refresh } = useOrder(orderSeries, { seriesId, version: String(order.version), base: activeRevisionId ?? 'none' });
    // Each chapter's Move start and Add a chapter submit by hand, so each waits at the submit gate until it has mounted.
    const ready = useHydrated();
    const addRef = useRef<HTMLFormElement>(null);
    const titleRef = useRef<HTMLInputElement>(null);
    const startRef = useRef<HTMLSelectElement>(null);
    const { text: title, setText: setTitle, kept: titleKept } = useKeptText(`new-chapter:title:${seriesId}`);
    const { text: chosen, setText: setStart, kept: startKept } = useKeptText(`new-chapter:start:${seriesId}`);
    // A photograph taken out of the series meanwhile can't start a chapter.
    const start = order.photos.some((photo) => photo.id === chosen) ? chosen : '';
    /** What Add chapter sent, until its answer. */
    const sent = useRef<{ title: string; start: string } | null>(null);
    // Only the add form shows a refusal by its fields; one about a move's start goes in the answer, by the chapter it names.
    const adding = state.status !== 'idle' && state.action === 'chapter-add';
    const shown = state.status !== 'idle' && !adding && state.field !== undefined ? { ...state, field: undefined } : state;
    useEffect(() => {
        if (answered.status === 'idle') return;
        const added = answered.status === 'done' && answered.action === 'chapter-add' ? sent.current : null;
        sent.current = null;
        if (added && titleRef.current && startRef.current) {
            // Only what was sent goes, not what was typed for the next chapter meanwhile, whose typing goes on too.
            const next = titleRef.current.value !== added.title || startRef.current.value !== added.start;
            if (titleRef.current.value === added.title) setTitle('');
            if (startRef.current.value === added.start) setStart('');
            if (next && addRef.current?.contains(document.activeElement)) return;
        }
        if (away()) return;
        const field = adding && answered.status === 'invalid' ? answered.field : undefined;
        ((field === 'chapterTitle' ? titleRef.current : field === 'chapterStart' ? startRef.current : null) ?? answerRef.current)?.focus();
        // The refs are stable; only a new answer moves focus.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [answered]);
    const titleError = adding ? errorFor(state, 'chapterTitle') : null;
    const startError = adding ? errorFor(state, 'chapterStart') : null;
    const { photos, chapters } = order;
    const latest = useLatest(order);
    const nameOf = (photoId: string) => latest.current.photos.find((photo) => photo.id === photoId)?.name ?? 'a photograph the series no longer holds';
    // Each worked out as it goes, so what it puts back is what it changed.
    const moveStart = (chapterId: string): Press => {
        const was = latest.current.chapters.find((chapter) => chapter.id === chapterId);
        if (!was) return { fields: { chapterId } };
        const { startPhotoId } = was;
        return { fields: { chapterId }, undo: { kind: 'start', op: 'chapter-move', id: chapterId, left: startPhotoId, text: `The chapter ${was.title} started at ${nameOf(startPhotoId)} before.`, fields: () => ({ chapterId, startPhotoId }) } };
    };
    const remove = (chapterId: string): Press => {
        const was = latest.current.chapters.find((chapter) => chapter.id === chapterId);
        if (!was) return { fields: { chapterId } };
        const { title, startPhotoId } = was;
        return { fields: { chapterId }, undo: { kind: 'remove', op: 'chapter-add', id: chapterId, left: startPhotoId, text: `The chapter ${title}, which started at ${nameOf(startPhotoId)}, is out of the series.`, fields: () => ({ title, startPhotoId, back: 'yes', wasChapter: chapterId }) } };
    };
    const add = (form: FormData): Press => {
        sent.current = { title: String(form.get('title')), start: String(form.get('startPhotoId')) };
        return { fields: {} };
    };
    // Putting a chapter back is an add too, but not of what's typed below.
    const putChapterBack = (undo: Undo) => {
        if (!pending) sent.current = null;
        putBack(undo);
    };
    const isHere = (photoId: string | undefined) => photos.some((photo) => photo.id === photoId);
    const offers = [
        ...offer('remove', ({ id, left }) => isHere(left) && !chapters.some((chapter) => chapter.id === id), true),
        ...offer('start', ({ id, left }) => isHere(left) && chapters.some((chapter) => chapter.id === id && chapter.startPhotoId !== left)),
    ];
    const placeOf = new Map(photos.map((photo, index) => [photo.id, placeLabel(index, photo.name)]));
    const options = photos.map((photo, index) => (
        <option key={photo.id} value={photo.id}>
            {placeLabel(index, photo.name)}
        </option>
    ));
    return (
        <section className={series.section} aria-labelledby="chapters-heading">
            <h2 id="chapters-heading">Chapters</h2>
            <p className={styles.hint}>A chapter starts at a photograph and runs to the next chapter&apos;s start.</p>
            {chapters.length === 0 ? (
                <p className={series.empty}>No chapters.</p>
            ) : (
                <ol className={series.chapterList} aria-label="Chapters">
                    {chapters.map((chapter, index) => {
                        // Named by where it starts too, so two chapters titled alike never share a control's name (contract rule 2).
                        const at = photos.findIndex((photo) => photo.id === chapter.startPhotoId);
                        const named = `${chapter.title} (${at === -1 ? `chapter ${index + 1}` : `at ${at + 1}`})`;
                        return (
                            <li key={chapter.id} className={series.chapter}>
                                <p className={series.memberName}>{chapter.title}</p>
                                <p className={styles.hint}>Starts at {placeOf.get(chapter.startPhotoId) ?? 'a photograph the series no longer holds'}</p>
                                <form key={`${chapter.id}:${chapter.startPhotoId}`} method="post" onSubmit={submit('chapter-move', () => moveStart(chapter.id), chapter.id)} aria-label={`Move the start of ${named}`} {...submitGate(ready)}>
                                    <StartSelect stored={chapter.startPhotoId} photos={photos} label={`Starts at: ${named}`}>
                                        {options}
                                    </StartSelect>
                                    <div className={styles.actions}>
                                        <PressButton className={styles.button} aria-label={`${working(chapter.id, 'Moving…') ?? 'Move start'}: ${named}`} off={pending} working={working(chapter.id, 'Moving…')}>
                                            Move start
                                        </PressButton>
                                        <button type="button" className={styles.button} aria-label={`Remove chapter: ${named}`} onClick={() => send('chapter-remove', () => remove(chapter.id))} {...offWhile(pending)}>
                                            <X size={16} aria-hidden="true" />
                                            Remove chapter
                                        </button>
                                    </div>
                                </form>
                            </li>
                        );
                    })}
                </ol>
            )}
            <SeriesAnswer state={shown} regionRef={answerRef} refreshHref={`/curation/series/${seriesId}`} onRefresh={refresh} offers={offers} onPutBack={putChapterBack} pending={pending} />
            {photos.length === 0 ? null : (
                <form ref={addRef} className={series.subform} method="post" onSubmit={submit('chapter-add', add)} aria-labelledby="add-chapter-heading" {...submitGate(ready)}>
                    <h3 id="add-chapter-heading">Add a chapter</h3>
                    <label className={styles.label}>
                        Chapter title
                        <input ref={titleRef} className={styles.control} name="title" autoComplete="off" value={title} onChange={(event) => setTitle(event.target.value)} aria-invalid={titleError ? true : undefined} aria-describedby={titleError ? 'chapter-title-error' : undefined} />
                    </label>
                    {titleError ? (
                        <p className={styles.fieldError} id="chapter-title-error" data-state="invalid">
                            {titleError}
                        </p>
                    ) : null}
                    <label className={styles.label}>
                        Starts at
                        <select ref={startRef} className={styles.control} name="startPhotoId" value={start} onChange={(event) => setStart(event.target.value)} aria-invalid={startError ? true : undefined} aria-describedby={startError ? 'chapter-start-error' : undefined}>
                            <option value="">Choose a photograph</option>
                            {options}
                        </select>
                    </label>
                    {startError ? (
                        <p className={styles.fieldError} id="chapter-start-error" data-state="invalid">
                            {startError}
                        </p>
                    ) : null}
                    <PhotoStrip photos={photos} photoId={start} onChoose={setStart} />
                    {title || start ? <DraftNote kept={titleKept !== false && startKept !== false} /> : null}
                    <div className={styles.actions}>
                        <PressButton className={styles.button} off={pending} working={working('chapter-add', 'Adding…')}>
                            <Plus size={16} aria-hidden="true" />
                            Add chapter
                        </PressButton>
                    </div>
                </form>
            )}
        </section>
    );
}
