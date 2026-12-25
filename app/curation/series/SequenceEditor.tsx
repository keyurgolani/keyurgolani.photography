'use client';

import { useEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowDownUp, ArrowUp, LayoutGrid, Plus, Undo2, X } from 'lucide-react';
import styles from '../curator.module.css';
import PressButton from '../PressButton';
import { submitGate, useHydrated } from '../inbox/useHydrated';
import { orderSeries } from './actions';
import PhotoStrip from './PhotoStrip';
import PhotoWordsForm from './PhotoWordsForm';
import PlaceForm from './PlaceForm';
import Thumbnail from './Thumbnail';
import { errorFor, offWhile, useOrder, type Press, type Sending, type Undo } from './useOrder';
import { movedTo, useMoves } from './useMoves';
import { usePhotoWords } from './usePhotoWords';
import { useLatest } from './useTurn';
import { basisOf, holdsWords } from './wordsDraft';
import { useStep } from './useStep';
import SeriesAnswer from './SeriesAnswer';
import series from './series.module.css';
import { describeHref, describeLabel, IDLE_ORDER, IDLE_WORDS, NOTHING_PUBLIC, placeLabel, rowId, type SeriesOrderView } from '@/lib/curation/series-view';

/** The control a row's last press was, so focus can go back to it on the photograph's new row. */
type Pressed = { photoId: string; control: 'up' | 'down' | 'out' | 'place' | 'name' };

/** An order, to tell whether it's still the one a change left. */
const orderOf = (photos: readonly { id: string }[]) => photos.map((photo) => photo.id).join(' ');

/**
 * A series' sequence (#150's 2b): its photographs in order, each with Move
 * up, Move down and Remove, and a number that opens Move to position in the
 * row, for a long series, and a name that opens its words there, then Add a
 * photograph. See them together shows the same list as a grid of whole
 * photographs, each with its number, to judge how they follow one another.
 * Those with no description are marked, and one press opens them all to describe (DescribeView.tsx).
 * Every control is a button or a form field, so the keyboard does all of
 * it; nothing is drag-only. A move keeps focus on the button pressed, on the
 * photograph's new row, so pressing it again moves it on, also before the
 * answer (useMoves.ts), and the answer is
 * read out from the region; any other answer takes focus itself, or the
 * field it's about does. Remove's answer stands where the photograph was,
 * with Put it back, which stays until it's used or another one is taken
 * out: a press that's refused or lost doesn't take it away. A move is put
 * back the same way, from its answer. Each change goes to the draft only.
 */
export default function SequenceEditor({ seriesId, order, undescribed = [], activeRevisionId }: { seriesId: string; order: SeriesOrderView; undescribed?: readonly string[]; activeRevisionId: string | null }) {
    const base = activeRevisionId ?? 'none';
    const words = usePhotoWords(order.photos, base);
    const { state, answered, pending: out, working, send, sendMore, submit, answerRef, away, undos, offer, putBack, refresh } = useOrder(orderSeries, { seriesId, version: String(order.version), base });
    // One change at a time here, so the one place for answers never has two to give.
    const pending = out || words.saving;
    // Add submits by hand, so it waits at the submit gate until it has mounted.
    const ready = useHydrated();
    const listRef = useRef<HTMLOListElement>(null);
    const addPhotoRef = useRef<HTMLSelectElement>(null);
    const addPositionRef = useRef<HTMLSelectElement>(null);
    const pressed = useRef<Pressed | null>(null);
    const takenRef = useRef<HTMLDivElement>(null);
    const latest = useLatest(order);
    const { photos } = order;
    const count = photos.length;
    const chapterAt = new Map(order.chapters.map((chapter) => [chapter.startPhotoId, chapter.title]));

    // Where a new photograph goes, held as the one it follows, so it stays that place while the order moves under it. The
    // end only once that one has left.
    const [after, setAfter] = useState<string>('end');
    const follows = photos.findIndex((photo) => photo.id === after);
    const addPosition = after === 'start' ? 1 : follows === -1 ? count + 1 : follows + 2;
    const afterAt = (position: number) => (position > count ? 'end' : position === 1 ? 'start' : photos[position - 2].id);
    // Chosen in the list, or in the photographs under it. One that has left the list isn't chosen any more.
    const [adding, setAdding] = useState('');
    const added = order.addable.some((photo) => photo.id === adding) ? adding : '';
    /** What Add sent, until its answer. */
    const addSent = useRef('');
    /** The photograph whose number is pressed, with Move to position open in its row. */
    const [placing, setPlacing] = useState<string | null>(null);
    /** The photograph whose name is pressed, with its words open in its row. */
    const [editing, setEditing] = useState<string | null>(null);
    /** The whole photographs side by side, in place of the rows. */
    const [together, setTogether] = useState(false);
    /** Those with words typed and not saved, once the page is hydrated: only the tab knows them. */
    const [unsaved, setUnsaved] = useState<readonly string[]>([]);
    const readUnsaved = () => setUnsaved(latest.current.photos.filter((photo) => holdsWords(photo.id)).map((photo) => photo.id));
    const undoneBy = useLatest(undos);
    /** A move, and what puts it back: the photograph's place, and the chapter it started, which stays behind with the next one. */
    const moveTo = (photoId: string, to: number): Press => {
        const { photos: now, chapters } = latest.current;
        const index = now.findIndex((photo) => photo.id === photoId);
        const fields = { photoId, position: String(to + 1) };
        // The server says what's wrong with one it can't do.
        if (index === -1 || to >= now.length) return { fields };
        const before = undoneBy.current.move;
        // Moved on from where the last move left it: one longer move, back to where that one started.
        if (before?.id === photoId && before.left === orderOf(now)) {
            const same = { ...before, left: orderOf(movedTo(now, index, to)) };
            // By hand back at its place, with nothing left behind, there's nothing to put back.
            return before.index === to && !before.chapter ? { fields, undoes: before } : { fields, undo: same };
        }
        const chapter = chapters.find((entry) => entry.startPhotoId === photoId)?.id;
        const back = () => ({ photoId, position: String(Math.min(index, latest.current.photos.length - 1) + 1), back: 'yes', ...(chapter ? { wasChapter: chapter } : {}) });
        return { fields, undo: { kind: 'move', op: 'move', id: photoId, text: `${now[index].name} was at position ${index + 1} before.`, index, chapter, left: orderOf(movedTo(now, index, to)), fields: back } };
    };
    const { shown, moving, settle, move } = useMoves('move', { rows: photos, pending, send, sendMore, press: (photoId, _from, to) => moveTo(photoId, to) });
    const { rowOf, follow } = useStep();
    /** The control pressed last, on the photograph's row as it is now. */
    const pressedNow = () => {
        const last = pressed.current;
        return last && (listRef.current?.querySelector<HTMLButtonElement>(`[data-photo="${CSS.escape(last.photoId)}"] [data-control="${last.control}"]`) ?? null);
    };
    const focusPressed = () => {
        const button = pressedNow();
        button?.focus();
        return !!button;
    };
    const step = (on: string, control: 'up' | 'down') => (event: MouseEvent<HTMLElement>) => {
        const photoId = rowOf(on, control, event);
        // A press that doesn't count mustn't take over where the answer puts focus either.
        if (move(photoId, control)) pressed.current = { photoId, control };
    };
    /** Close Move to position on its number, which stays with the photograph as it goes to its new place. */
    const closePlace = (photoId: string) => {
        pressed.current = { photoId, control: 'place' };
        focusPressed();
        setPlacing(null);
    };
    const moveToPlace = (photoId: string, to: number) => {
        if (shown.findIndex((photo) => photo.id === photoId) === to || move(photoId, to)) closePlace(photoId);
    };
    const closeWords = (photoId: string) => {
        pressed.current = { photoId, control: 'name' };
        // The grid has no names to go back to.
        if (!focusPressed()) answerRef.current?.focus();
        setEditing(null);
    };
    /** Any other change of the sequence: the last move is over, and so is its hold on focus. */
    const other = () => {
        settle();
        pressed.current = null;
    };
    const submitOther = (op: string, sending?: Sending) => (event: FormEvent<HTMLFormElement>) => {
        if (!pending) other();
        submit(op, sending)(event);
    };
    const addPress = (form: FormData): Press => {
        addSent.current = String(form.get('photoId'));
        return { fields: {} };
    };
    const remove = (photoId: string) => {
        if (pending) return;
        other();
        // Worked out as it goes: a press that waited for a new cover goes with that cover.
        send('remove', () => {
            const { photos: now, cover, openingPhotoId, chapters } = latest.current;
            const index = now.findIndex((photo) => photo.id === photoId);
            if (index === -1) return null;
            const chapter = chapters.find((entry) => entry.startPhotoId === photoId);
            const focal = cover?.photoId === photoId ? cover.focalPoint : null;
            const was = {
                ...(cover?.photoId === photoId ? { wasCover: focal ? `${focal.x},${focal.y}` : 'none', ...(cover.wide ? { wasWide: 'yes' } : {}) } : {}),
                ...(openingPhotoId === photoId ? { wasOpening: 'yes' } : {}),
                ...(chapter ? { wasChapter: chapter.id } : {}),
            };
            return {
                fields: { photoId },
                undo: { kind: 'remove', op: 'insert', id: photoId, text: `${now[index].name} is out of the series.`, index, fields: () => ({ photoId, position: String(Math.min(index, latest.current.photos.length) + 1), back: 'yes', ...was }) },
            };
        });
    };
    /** The photograph Remove took out last, until it's put back or another is taken out: in the list, at the place it left, so the page stays where it is. */
    const taken = offer('remove', (undo) => !photos.some((photo) => photo.id === undo.id), true)[0]?.undo ?? null;
    /** The last move, while the photograph isn't back where it was, or its chapter isn't. */
    const movedLast = offer('move', ({ id, index, chapter }) => photos.some((photo, at) => photo.id === id && (at !== index || order.chapters.some((entry) => entry.id === chapter && entry.startPhotoId !== id))));
    const putBackLast = (undo: Undo) => {
        if (pending) return;
        other();
        if (undo.kind === 'words') words.putBack();
        else putBack(undo);
    };
    /** Remove's answer, while it's the last one, is said there. */
    const justTaken = taken !== null && taken === undos.remove && state.status === 'done' && state.action === 'remove';
    // Each answer is a new state, so this runs once for each.
    useEffect(() => {
        if (answered.status === 'idle') return;
        const last = pressed.current;
        if (answered.status === 'done' && answered.action === 'insert' && !last) {
            // Not one chosen for the next Add meanwhile, or the place for it.
            if (adding === addSent.current) {
                setAdding('');
                setAfter('end');
            }
        }
        if (away()) return;
        // Nor from a row's form, opened while the change was on its way.
        if (answered.status === 'done' && document.activeElement?.closest('[data-row-form]')) return;
        if (answered.status === 'done' && last) {
            if (focusPressed()) return;
        }
        const field = answered.status === 'invalid' ? answered.field : undefined;
        const target = field === 'addPhoto' ? addPhotoRef.current : field === 'position' && answered.action === 'insert' ? addPositionRef.current : null;
        (target ?? (answered.status === 'done' && answered.action === 'remove' ? takenRef.current : null) ?? answerRef.current)?.focus();
        // The refs are stable; only a new answer moves focus.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [answered]);
    // What was typed is looked for as the page opens, and again after each answer or refresh.
    useEffect(readUnsaved, [words.answered, order]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
        const { answered: said } = words;
        if (said.status === 'idle' || said.photoId === null) return;
        const at = document.activeElement;
        const here = !at || at === document.body || at.closest('[data-row-form]') || answerRef.current?.contains(at);
        if (said.status !== 'done') {
            // Its form puts focus on a field it's about.
            if (!said.field || editing !== said.photoId) answerRef.current?.focus();
        } else if (here) closeWords(said.photoId);
        else if (said.action === 'save') setEditing((open) => (open === said.photoId ? null : open));
        // The refs are stable; only a new answer moves focus.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [words.answered]);
    // The row moves at once, so its button is kept in view, and given focus back if moving it in the page took that.
    const movingTo = moving === null ? -1 : shown.findIndex((row) => row.id === moving);
    useEffect(() => {
        if (movingTo === -1 || pressed.current?.photoId !== moving) return;
        // Under the pointer still, so there's nothing to bring into view. Safari gives a button no focus when it's clicked.
        if (follow(moving!, pressedNow())) return pressedNow()?.focus({ preventScroll: true });
        if (document.activeElement === document.body) focusPressed();
        // Sent far, it's shown among its new neighbours.
        if (listRef.current?.contains(document.activeElement)) document.activeElement?.scrollIntoView?.({ block: pressed.current.control === 'place' ? 'center' : 'nearest', behavior: 'instant' });
        // Once for each place it's shown at.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [movingTo]);
    const addError = errorFor(state, 'addPhoto');
    // Add's position is refused by its field, and a move's in the answer, since its form has closed.
    const moved = state.status !== 'idle' && state.action === 'move';
    const addPositionError = moved ? null : errorFor(state, 'position');
    const orderSaid = moved && state.field !== undefined ? { ...state, field: undefined } : state;
    // The words' answer, by its field only while that is open.
    const wordsSaid = words.state.status !== 'idle' && words.state.field && editing !== words.state.photoId ? { ...words.state, field: undefined } : words.state;
    const said = wordsSaid.status === 'idle' ? orderSaid : wordsSaid;
    const inSeries = order.addable.filter((photo) => photo.heldBy === null);
    const elsewhere = order.addable.filter((photo) => photo.heldBy !== null);

    const rows: ReactNode[] = shown.map((photo, index) => {
        const chapter = chapterAt.get(photo.id);
        const place = placeLabel(index, photo.name);
        const notes = [order.cover?.photoId === photo.id ? 'Cover' : null, order.openingPhotoId === photo.id ? 'Opening photograph' : null, chapter !== undefined ? `Starts the chapter ${chapter}` : null, undescribed.includes(photo.id) ? 'No description' : null, unsaved.includes(photo.id) ? 'Words not saved yet' : null].filter((note) => note !== null);
        return (
            <li key={photo.id} id={rowId(photo.id)} className={series.member} data-photo={photo.id}>
                <Thumbnail url={photo.thumbnailUrl} />
                <div className={series.memberText}>
                    <div className={series.memberLine}>
                        {count > 1 ? (
                            <button type="button" className={`${styles.button} ${series.place}`} data-control="place" aria-label={`${place}: move to a position`} aria-expanded={placing === photo.id} onClick={() => {
                                    setPlacing(placing === photo.id ? null : photo.id);
                                    setEditing(null);
                                }}
                            >
                                {index + 1}.
                                <ArrowDownUp size={14} aria-hidden="true" />
                            </button>
                        ) : (
                            <span>1.</span>
                        )}{' '}
                        {together ? null : photo.words ? (
                            <button
                                type="button"
                                className={`${series.memberName} ${series.nameButton}`}
                                data-control="name"
                                aria-label={`${photo.name}, ${index + 1}: change its words`}
                                aria-expanded={editing === photo.id}
                                onClick={() => {
                                    setEditing(editing === photo.id ? null : photo.id);
                                    setPlacing(null);
                                }}
                            >
                                {photo.name}
                            </button>
                        ) : (
                            <span className={series.memberName}>{photo.name}</span>
                        )}
                    </div>
                    {notes.length > 0 ? (
                        <span className={series.memberNotes}>
                            {notes.map((note) => (
                                <span key={note} className={series.tag}>
                                    {note}
                                </span>
                            ))}
                        </span>
                    ) : null}
                </div>
                {/* On a phone the words step aside for the icons (series.module.css .actionWord), so the order shows on one screen.
                    Each name starts with the button's words, then the photograph's place and name, so no two rows share one even when titles repeat (contract rule 2). */}
                {together ? null : (
                    <div className={series.memberActions}>
                        <button type="button" className={styles.button} data-control="up" aria-label={`Move up: ${place}`} onClick={step(photo.id, 'up')} {...offWhile((pending && moving !== photo.id) || index === 0)}>
                            <ArrowUp size={16} aria-hidden="true" />
                            <span className={series.actionWord}>Move up</span>
                        </button>
                        <button type="button" className={styles.button} data-control="down" aria-label={`Move down: ${place}`} onClick={step(photo.id, 'down')} {...offWhile((pending && moving !== photo.id) || index === count - 1)}>
                            <ArrowDown size={16} aria-hidden="true" />
                            <span className={series.actionWord}>Move down</span>
                        </button>
                        <button type="button" className={`${styles.button} ${series.takeOut}`} data-control="out" aria-label={`Remove: ${place}`} onClick={() => remove(photo.id)} {...offWhile(pending)}>
                            <X size={16} aria-hidden="true" />
                            <span className={series.actionWord}>Remove</span>
                        </button>
                    </div>
                )}
                {placing === photo.id ? <PlaceForm name={place} index={index} count={count} onMove={(to) => moveToPlace(photo.id, to)} onClose={() => closePlace(photo.id)} off={offWhile(pending && moving !== photo.id)} /> : null}
                {editing === photo.id && photo.words && !together ? (
                    <PhotoWordsForm
                        key={basisOf(photo.words)}
                        photoId={photo.id}
                        name={place}
                        words={photo.words}
                        state={wordsSaid.status !== 'idle' && wordsSaid.photoId === photo.id ? wordsSaid : IDLE_WORDS}
                        saving={words.saving}
                        pending={out}
                        onSave={(typed) => {
                            other();
                            words.save({ id: photo.id, words: photo.words! }, typed);
                        }}
                        onClose={() => closeWords(photo.id)}
                        onTyped={() => {
                            readUnsaved();
                            words.typed();
                        }}
                    />
                ) : null}
            </li>
        );
    });
    if (taken) {
        rows.splice(
            Math.min(taken.index ?? count, count),
            0,
            <li key="taken" className={series.taken}>
                <div role="status" ref={takenRef} tabIndex={-1} className={styles.notice} data-tone="done" data-state="done">
                    <p>{justTaken ? state.message : taken.text}</p>
                    <button
                        type="button"
                        className={styles.button}
                        onClick={() => {
                            if (pending) return;
                            other();
                            pressed.current = { photoId: taken.id, control: 'out' };
                            putBack(taken);
                        }}
                        {...offWhile(pending)}
                    >
                        <Undo2 size={16} aria-hidden="true" />
                        Put it back
                    </button>
                </div>
            </li>,
        );
    }

    return (
        <section className={series.section} aria-labelledby="sequence-heading">
            <h2 id="sequence-heading">Sequence</h2>
            <p className={styles.hint}>The order visitors see the photographs in. {count > 1 ? 'Press a photograph’s number to send it straight to another place. ' : ''}{count > 0 ? 'Press its name to change its title, description, caption or location. ' : ''}Each change goes to the draft only. {NOTHING_PUBLIC}</p>
            {count > 1 || undescribed.length > 0 ? (
                <div className={styles.actions}>
                    {undescribed.length > 0 ? (
                        <Link className={styles.linkButton} href={describeHref(seriesId)}>
                            {describeLabel(undescribed.length)}
                        </Link>
                    ) : null}
                    {count > 1 ? (
                        <button type="button" className={styles.button} aria-pressed={together} onClick={() => setTogether(!together)}>
                            <LayoutGrid size={16} aria-hidden="true" />
                            See them together
                        </button>
                    ) : null}
                </div>
            ) : null}
            {rows.length === 0 ? (
                <p className={series.empty}>No photographs yet. Add one below.</p>
            ) : (
                <ol ref={listRef} className={`${series.sequenceList} ${together ? series.together : ''}`} aria-label="Photographs in order">
                    {rows}
                </ol>
            )}
            <SeriesAnswer state={justTaken ? IDLE_ORDER : said} regionRef={answerRef} refreshHref={`/curation/series/${seriesId}`} onRefresh={refresh} pinned offers={[...movedLast, ...words.offers]} onPutBack={putBackLast} pending={pending} />

            <form className={series.subform} method="post" onSubmit={submitOther('insert', addPress)} aria-labelledby="add-photo-heading" {...submitGate(ready)}>
                <h3 id="add-photo-heading">Add a photograph</h3>
                {order.addable.length === 0 ? (
                    <p className={styles.hint}>No approved photograph is free to add. Approve new ones in the Inbox first.</p>
                ) : (
                    <>
                        <label className={styles.label}>
                            Photograph
                            <select ref={addPhotoRef} className={styles.control} name="photoId" value={added} onChange={(event) => setAdding(event.target.value)} aria-invalid={addError ? true : undefined} aria-describedby={addError ? 'add-photo-error add-photo-hint' : 'add-photo-hint'}>
                                <option value="">Choose a photograph</option>
                                {inSeries.length > 0 ? (
                                    <optgroup label="In no series">
                                        {inSeries.map((photo) => (
                                            <option key={photo.id} value={photo.id}>
                                                {photo.name}
                                            </option>
                                        ))}
                                    </optgroup>
                                ) : null}
                                {elsewhere.length > 0 ? (
                                    <optgroup label="In another series">
                                        {elsewhere.map((photo) => (
                                            <option key={photo.id} value={photo.id}>
                                                {`${photo.name}, in ${photo.heldBy}`}
                                            </option>
                                        ))}
                                    </optgroup>
                                ) : null}
                            </select>
                        </label>
                        {addError ? (
                            <p className={styles.fieldError} id="add-photo-error" data-state="invalid">
                                {addError}
                            </p>
                        ) : null}
                        <PhotoStrip photos={[...inSeries, ...elsewhere]} photoId={added} onChoose={setAdding} />
                        <p className={styles.hint} id="add-photo-hint">
                            Approved photographs this series doesn&apos;t hold. One in another series stays there too.
                            {order.published ? ' A photograph belongs to one published series, so one another published series holds isn’t offered.' : ' Only one published series can hold a photograph.'}
                        </p>
                        <label className={styles.label}>
                            Position
                            <select ref={addPositionRef} className={styles.control} name="position" value={String(addPosition)} onChange={(event) => setAfter(afterAt(Number(event.target.value)))} aria-invalid={addPositionError ? true : undefined} aria-describedby={addPositionError ? 'add-position-error' : undefined}>
                                {Array.from({ length: count + 1 }, (_, index) => (
                                    <option key={index} value={String(index + 1)}>
                                        {index === 0 ? (count === 0 ? '1' : '1, the start') : index === count ? `${index + 1}, the end` : `${index + 1}, after ${photos[index - 1].name}`}
                                    </option>
                                ))}
                            </select>
                        </label>
                        {addPositionError ? (
                            <p className={styles.fieldError} id="add-position-error" data-state="invalid">
                                {addPositionError}
                            </p>
                        ) : null}
                        <div className={styles.actions}>
                            <PressButton className={styles.button} off={pending} working={working('insert', 'Adding…')}>
                                <Plus size={16} aria-hidden="true" />
                                Add
                            </PressButton>
                        </div>
                    </>
                )}
            </form>
        </section>
    );
}
