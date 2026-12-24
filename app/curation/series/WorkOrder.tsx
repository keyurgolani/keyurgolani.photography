'use client';

import { useEffect, useRef, type MouseEvent } from 'react';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import styles from '../curator.module.css';
import PressButton from '../PressButton';
import { submitGate, useHydrated } from '../inbox/useHydrated';
import { orderWork } from './actions';
import { offWhile, useOrder, type Press } from './useOrder';
import { movedTo, useMoves } from './useMoves';
import { useStep } from './useStep';
import { useLatest } from './useTurn';
import SeriesAnswer from './SeriesAnswer';
import series from './series.module.css';
import { VISIBILITY_LABEL, type WorkOrderView, type WorkSeries } from '@/lib/curation/series-view';

/** The control a row's last press was, so focus can go back to it on the series' new row. */
type Pressed = { seriesId: string; control: 'up' | 'down' };

/** An order, to tell whether it's still the one a change left. */
const orderOf = (rows: readonly { id: string }[]) => rows.map((row) => row.id).join(' ');

/**
 * The Work order (#150's 2b): the series Work lists, in its order, each with
 * Move up, Move down and Take off Work, and Put on Work for the rest, last.
 * As in a series' sequence, a move keeps focus on the button pressed, on the
 * series' new row, and the answer is read out. Through `photos series
 * order`'s path, so Work order never ends up empty.
 */
export function WorkOrderEditor({ work, activeRevisionId }: { work: WorkOrderView; activeRevisionId: string | null }) {
    const { state, answered, pending, working, send, sendMore, submit, answerRef, away, undos, offer, putBack, refresh } = useOrder(orderWork, { version: String(work.version), base: activeRevisionId ?? 'none' });
    // Put on Work submits by hand, so it waits at the submit gate until it has mounted.
    const ready = useHydrated();
    const listRef = useRef<HTMLOListElement>(null);
    const pressed = useRef<Pressed | null>(null);
    const count = work.order.length;
    const latest = useLatest(work.order);
    const undoneBy = useLatest(undos);
    const { shown, moving, settle, move } = useMoves('work-order', {
        rows: work.order,
        pending,
        send,
        sendMore,
        press: (seriesId, from, to) => {
            const now = latest.current;
            const fields = { seriesId, ...(Math.abs(to - from) === 1 ? { move: to < from ? 'up' : 'down' } : { move: 'to', position: String(to + 1) }) };
            const left = orderOf(movedTo(now, from, to));
            const before = undoneBy.current.move;
            // Moved on from where the last move left it: one longer move, back to where that one started.
            if (before?.id === seriesId && before.left === orderOf(now)) return before.index === to ? { fields, undoes: before } : { fields, undo: { ...before, left } };
            const back = () => ({ seriesId, move: 'to', position: String(Math.min(from, latest.current.length - 1) + 1) });
            return { fields, undo: { kind: 'move', op: 'work-order', id: seriesId, text: `${now[from].title} was at place ${from + 1} before.`, index: from, left, fields: back } };
        },
    });
    const takeOff = (seriesId: string): Press => {
        const now = latest.current;
        const from = now.findIndex((entry) => entry.id === seriesId);
        const fields = { seriesId, move: 'off' };
        if (from === -1) return { fields };
        return { fields, undo: { kind: 'off', op: 'work-order', id: seriesId, text: `${now[from].title} is off Work.`, fields: () => ({ seriesId, move: 'on', position: String(from + 1) }) } };
    };
    const offers = [...offer('off', ({ id }) => work.offWork.some((entry) => entry.id === id), true), ...offer('move', ({ id, index }) => work.order.some((entry, at) => entry.id === id && at !== index))];
    const { rowOf, follow } = useStep();
    const step = (on: string, control: 'up' | 'down') => (event: MouseEvent<HTMLElement>) => {
        const seriesId = rowOf(on, control, event);
        // A press that doesn't count mustn't take over where the answer puts focus either.
        if (move(seriesId, control)) pressed.current = { seriesId, control };
    };
    /** Any other change of Work order: the last move is over, and so is its hold on focus. */
    const other = () => {
        if (pending) return;
        settle();
        pressed.current = null;
    };
    /** The control pressed last, on the series' row as it is now. */
    const pressedNow = () => {
        const last = pressed.current;
        return last && (listRef.current?.querySelector<HTMLButtonElement>(`[data-series="${CSS.escape(last.seriesId)}"] [data-control="${last.control}"]`) ?? null);
    };
    const focusPressed = () => {
        const button = pressedNow();
        button?.focus();
        return !!button;
    };
    // The row moves at once, so its button is kept in view, and given focus back if moving it in the page took that.
    const movingTo = moving === null ? -1 : shown.findIndex((row) => row.id === moving);
    useEffect(() => {
        if (movingTo === -1 || pressed.current?.seriesId !== moving) return;
        // As in a series' sequence (SequenceEditor.tsx).
        if (follow(moving!, pressedNow())) return pressedNow()?.focus({ preventScroll: true });
        if (document.activeElement === document.body) focusPressed();
        else if (listRef.current?.contains(document.activeElement)) document.activeElement?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
        // Once for each place it's shown at.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [movingTo]);
    useEffect(() => {
        if (answered.status === 'idle') return;
        if (away()) return;
        if (answered.status === 'done' && focusPressed()) return;
        answerRef.current?.focus();
        // The refs are stable; only a new answer moves focus.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [answered]);
    return (
        <section className={`${styles.box} ${series.workBox}`} aria-labelledby="work-order-heading">
            <h2 className={styles.boxTitle} id="work-order-heading">
                Work order
            </h2>
            <p className={styles.hint}>The order Work lists the series in. A published series needs a place in it.</p>
            {count === 0 ? (
                <p className={series.empty}>Work lists no series yet.</p>
            ) : (
                <ol ref={listRef} className={series.workList} aria-label="Work order">
                    {shown.map((entry, index) => {
                        // By place too, so two series titled alike never share a button's name (contract rule 2).
                        const place = `${index + 1}. ${entry.title}`;
                        return (
                            <li key={entry.id} className={series.workRow} data-series={entry.id}>
                                <span className={series.memberText}>
                                    <span className={series.memberName}>{place}</span>
                                    <span className={series.memberNotes}>
                                        <span className={series.tag} data-visibility={entry.visibility}>
                                            {VISIBILITY_LABEL[entry.visibility]}
                                        </span>
                                    </span>
                                </span>
                                {/* As a photograph's in its series: where the row is narrow, icons alone, each still named (series.module.css). */}
                                <span className={series.memberActions}>
                                    <button type="button" className={styles.button} data-control="up" aria-label={`Move up: ${place}`} onClick={step(entry.id, 'up')} {...offWhile((pending && moving !== entry.id) || index === 0)}>
                                        <ArrowUp size={16} aria-hidden="true" />
                                        <span className={series.actionWord}>Move up</span>
                                    </button>
                                    <button type="button" className={styles.button} data-control="down" aria-label={`Move down: ${place}`} onClick={step(entry.id, 'down')} {...offWhile((pending && moving !== entry.id) || index === count - 1)}>
                                        <ArrowDown size={16} aria-hidden="true" />
                                        <span className={series.actionWord}>Move down</span>
                                    </button>
                                    <button type="button" className={`${styles.button} ${series.takeOut}`} aria-label={`Take off Work: ${place}`} onClick={() => { other(); send('work-order', () => takeOff(entry.id)); }} {...offWhile(pending)}>
                                        <X size={16} aria-hidden="true" />
                                        <span className={series.actionWord}>Take off Work</span>
                                    </button>
                                </span>
                            </li>
                        );
                    })}
                </ol>
            )}
            <SeriesAnswer state={state} regionRef={answerRef} refreshHref="/curation/series" onRefresh={refresh} pinned offers={offers} onPutBack={(undo) => { other(); putBack(undo); }} pending={pending} />
            {work.offWork.length > 0 ? (
                <form className={series.subform} method="post" onSubmit={(event) => { other(); submit('work-order', { fields: { move: 'on' } })(event); }} aria-labelledby="put-on-work-heading" {...submitGate(ready)}>
                    <h3 id="put-on-work-heading">Put on Work</h3>
                    <label className={styles.label}>
                        Series
                        <select className={styles.control} name="seriesId" defaultValue={work.offWork[0].id}>
                            {work.offWork.map((entry) => (
                                <option key={entry.id} value={entry.id}>
                                    {`${entry.title}, ${VISIBILITY_LABEL[entry.visibility].toLowerCase()}`}
                                </option>
                            ))}
                        </select>
                    </label>
                    <div className={styles.actions}>
                        <PressButton className={styles.button} off={pending} working={working('work-order', 'Putting…')}>
                            <Plus size={16} aria-hidden="true" />
                            Put on Work, last
                        </PressButton>
                    </div>
                </form>
            ) : null}
        </section>
    );
}

/**
 * The featured series (#150's 2b): a box for each published series, and
 * each one featured now, whatever its visibility, so it can be unticked.
 * Home starts on any of them, at random, and plays them in their order, so
 * the order is kept: those featured already stay first, then the new ones in
 * the page's order. Through `photos series featured`' path.
 */
export function FeaturedForm({ work, activeRevisionId }: { work: WorkOrderView; activeRevisionId: string | null }) {
    const { state, answered, pending, working, submit, answerRef, away, refresh } = useOrder(orderWork, { version: String(work.version), base: activeRevisionId ?? 'none' });
    // The form submits by hand, so it waits at the submit gate until it has mounted.
    const ready = useHydrated();
    useEffect(() => {
        if (answered.status === 'idle' || away()) return;
        answerRef.current?.focus();
        // The ref is stable; only a new answer moves focus.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [answered]);
    // A publish refuses a published series with no place on Work, featured or not.
    const note = (entry: WorkSeries) => {
        if (entry.visibility !== 'published') return `, ${VISIBILITY_LABEL[entry.visibility].toLowerCase()}`;
        return work.offWork.some(({ id }) => id === entry.id) ? ", not on Work, so it can't publish yet" : '';
    };
    const offered = work.all.filter((entry) => entry.visibility === 'published' || work.featured.includes(entry.id));
    return (
        <section className={`${styles.box} ${series.workBox}`} aria-labelledby="featured-heading">
            <h2 className={styles.boxTitle} id="featured-heading">
                Featured on Home
            </h2>
            {offered.length === 0 ? (
                <p className={series.empty}>No series is published yet, so none can be featured.</p>
            ) : (
                <form key={work.featured.join(' ')} method="post" onSubmit={submit('featured')} aria-labelledby="featured-heading" {...submitGate(ready)}>
                    <fieldset className={`${styles.sequence} ${series.featured}`} aria-describedby="featured-hint">
                        <legend>Featured series</legend>
                        {offered.map((entry) => (
                            <label key={entry.id} className={styles.slot}>
                                <input type="checkbox" name="featured" value={entry.id} defaultChecked={work.featured.includes(entry.id)} />
                                {`${entry.title}${note(entry)}`}
                            </label>
                        ))}
                    </fieldset>
                    <p className={`${styles.hint} ${series.clear}`} id="featured-hint">
                        Home starts on one of these at random each visit, then plays through them all. Only a published series can be featured.
                    </p>
                    <div className={styles.actions}>
                        <PressButton className={styles.button} off={pending} working={working('featured', 'Saving…')}>
                            Save featured
                        </PressButton>
                    </div>
                </form>
            )}
            <SeriesAnswer state={state} regionRef={answerRef} refreshHref="/curation/series" onRefresh={refresh} />
        </section>
    );
}
