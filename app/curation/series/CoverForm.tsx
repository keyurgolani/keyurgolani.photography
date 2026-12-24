'use client';

import { useEffect, useRef, type MouseEvent, type ReactNode, type RefObject } from 'react';
import styles from '../curator.module.css';
import DraftNote from '../inbox/DraftNote';
import { submitGate, useHydrated } from '../inbox/useHydrated';
import { useKeptChoice } from '../inbox/useKeptText';
import { orderSeries } from './actions';
import Thumbnail from './Thumbnail';
import { errorFor, offWhile, useOrder, type Press } from './useOrder';
import { useLatest } from './useTurn';
import SeriesAnswer from './SeriesAnswer';
import series from './series.module.css';
import { IDLE_ORDER, placeLabel, type SequencePhoto, type SeriesOrderView } from '@/lib/curation/series-view';

/** A focal point as the page shows it: a percentage, to a tenth, from the record's 0 to 1. */
const percentOf = (value: number) => String(Math.round(value * 1000) / 10);

type Cover = SeriesOrderView['cover'];

/** A press on the photograph as percentages of it, to a tenth, as the fields take them. */
function pointOf(event: MouseEvent<HTMLElement>): { x: string; y: string } {
    const box = event.currentTarget.getBoundingClientRect();
    const share = (at: number, size: number) => percentOf(size > 0 ? Math.min(1, Math.max(0, at / size)) : 0.5);
    return { x: share(event.clientX - box.left, box.width), y: share(event.clientY - box.top, box.height) };
}

/** A typed percentage as the mark's place, or null while it isn't one. */
const placeOf = (typed: string) => (typed.trim() !== '' && Number(typed) >= 0 && Number(typed) <= 100 ? `${Number(typed)}%` : null);

/**
 * The chosen photograph, whole, so what a crop would leave out shows: the
 * w400 WebP the sequence's rows use, never the original. Hidden from a
 * screen reader, whose list and number fields say the same.
 */
function ChosenPhoto({ photo, point, onPoint }: { photo: SequencePhoto | undefined; point?: { x: string; y: string } | null; onPoint?: (point: { x: string; y: string }) => void }) {
    if (!photo?.thumbnailUrl) return null;
    const left = point ? placeOf(point.x) : null;
    const top = point ? placeOf(point.y) : null;
    return (
        <span className={series.chosenPhoto} data-focal={onPoint ? 'true' : undefined} aria-hidden="true" onClick={onPoint ? (event) => onPoint(pointOf(event)) : undefined}>
            <img src={photo.thumbnailUrl} alt="" decoding="async" />
            {left !== null && top !== null ? <span className={series.focalMark} style={{ left, top }} /> : null}
        </span>
    );
}

/**
 * The series' photographs, small, under a list that names them: a press on one chooses it there, since a photograph is
 * known by sight sooner than by its title. On a phone it's one row to swipe. Hidden from a screen reader and out of the
 * tab order, as ChosenPhoto is: the list does the same.
 */
function PhotoStrip({ photos, photoId, onChoose }: { photos: SequencePhoto[]; photoId: string; onChoose: (photoId: string) => void }) {
    const strip = useRef<HTMLSpanElement>(null);
    // The one chosen, also from the list, is in view. Only the strip moves, never the page.
    useEffect(() => {
        const row = strip.current;
        const at = row?.querySelector<HTMLElement>('[data-chosen]');
        if (row && at) row.scrollLeft = at.offsetLeft - (row.clientWidth - at.offsetWidth) / 2;
    }, [photoId]);
    const choose = (event: MouseEvent<HTMLElement>) => {
        const pressed = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-choose]')?.dataset.choose : undefined;
        if (pressed) onChoose(pressed);
    };
    return (
        <span ref={strip} className={series.strip} aria-hidden="true" tabIndex={-1} onClick={choose}>
            {photos.map((photo) => (
                <span key={photo.id} data-choose={photo.id} data-chosen={photo.id === photoId ? 'true' : undefined}>
                    <Thumbnail url={photo.thumbnailUrl} />
                </span>
            ))}
        </span>
    );
}

interface CoverFieldsProps {
    seriesId: string;
    photos: SequencePhoto[];
    cover: Cover;
    options: ReactNode;
    coverRef: RefObject<HTMLSelectElement | null>;
    focalRef: RefObject<HTMLInputElement | null>;
    coverError: string | null;
    focalError: string | null;
}

type Point = { x: string; y: string };

/** What a cover holds besides its photograph, to tell two apart: its focal point as the record has it, and the wide place. */
const heldBy = (cover: NonNullable<Cover>) => `${cover.focalPoint ? `${cover.focalPoint.x},${cover.focalPoint.y}` : 'none'}${cover.wide ? ' wide' : ''}`;

const MIDDLE: Point = { x: percentOf(0.5), y: percentOf(0.5) };

/** What the cover form holds before it's set. */
interface Choice {
    photoId: string;
    set: boolean;
    point: Point;
}

/** The choice as a tab keeps it. */
const keptOf = ({ photoId, set, point }: Choice): Record<string, string> => ({ photoId, focal: set ? 'set' : 'none', ...point });
const choiceOf = ({ photoId, focal, x, y }: Record<string, string>): Choice => ({ photoId, set: focal === 'set', point: { x, y } });
/** A typed percentage to a tenth, as the page shows a stored one. */
const tenth = (typed: string) => (typed.trim() === '' ? '' : percentOf(Number(typed) / 100));

/** The cover's list, its photograph, and its focal point. A press on the photograph, or a typed number, chooses "At the point below". */
function CoverFields({ seriesId, photos, cover, options, coverRef, focalRef, coverError, focalError }: CoverFieldsProps) {
    const focal = cover?.focalPoint ?? null;
    const stored: Choice = { photoId: cover?.photoId ?? '', set: focal !== null, point: { x: percentOf(focal?.x ?? 0.5), y: percentOf(focal?.y ?? 0.5) } };
    const sameAsStored = (one: Choice) => one.photoId === stored.photoId && one.set === stored.set && (!one.set || (tenth(one.point.x) === stored.point.x && tenth(one.point.y) === stored.point.y));
    const isHere = (id: string) => id === '' || photos.some((photo) => photo.id === id);
    const choice = useKeptChoice(`cover:${seriesId}`, (fields) => sameAsStored(choiceOf(fields)), (fields) => !isHere(fields.photoId));
    const chosen = choice.chosen ? choiceOf(choice.chosen) : stored;
    const setChosen = (next: Choice) => choice.choose(keptOf(next));
    // One taken out of the series can't be the cover, and the browser would show the first photograph in its place, with
    // this one's focal point. So the form goes back to the stored cover, and to this choice if the photograph is put back.
    const now = isHere(chosen.photoId) ? chosen : stored;
    const { photoId, set, point } = now;
    // A focal point is a place in one photograph, so another one starts with none, and the stored cover with its own.
    const choose = (next: string) => setChosen(next === stored.photoId ? stored : { photoId: next, set: false, point: MIDDLE });
    const setSet = (on: boolean) => setChosen({ ...now, set: on });
    const place = (next: Point) => setChosen({ ...now, point: next, set: true });
    return (
        <>
            <label className={styles.label}>
                Cover photograph
                <select ref={coverRef} className={styles.control} name="photoId" value={photoId} onChange={(event) => choose(event.target.value)} aria-invalid={coverError ? true : undefined} aria-describedby={coverError ? 'cover-error' : undefined}>
                    {cover === null ? <option value="">Choose the cover</option> : null}
                    {options}
                </select>
            </label>
            {coverError ? (
                <p className={styles.fieldError} id="cover-error" data-state="invalid">
                    {coverError}
                </p>
            ) : null}
            <PhotoStrip photos={photos} photoId={photoId} onChoose={choose} />
            {cover === null ? <p className={styles.hint}>The series has no cover. A published series needs one before a publish.</p> : null}
            <ChosenPhoto photo={photos.find((photo) => photo.id === photoId)} point={set ? point : null} onPoint={place} />
            <fieldset className={`${styles.sequence} ${series.focal}`} aria-labelledby="focal-legend" aria-describedby="focal-hint">
                <legend id="focal-legend">Focal point</legend>
                <label className={styles.slot}>
                    <input type="radio" name="focal" value="none" checked={!set} onChange={() => setSet(false)} />
                    None: crop around the middle
                </label>
                <label className={styles.slot}>
                    <input type="radio" name="focal" value="set" checked={set} onChange={() => setSet(true)} />
                    At the point below
                </label>
                <div className={series.focalPoint}>
                    <label className={styles.label}>
                        Across, %
                        <input ref={focalRef} className={styles.control} type="number" name="focalX" min={0} max={100} step={0.1} inputMode="decimal" value={point.x} onChange={(event) => place({ ...point, x: event.target.value })} aria-invalid={focalError ? true : undefined} aria-describedby={focalError ? 'focal-error' : undefined} />
                    </label>
                    <label className={styles.label}>
                        Down, %
                        <input className={styles.control} type="number" name="focalY" min={0} max={100} step={0.1} inputMode="decimal" value={point.y} onChange={(event) => place({ ...point, y: event.target.value })} aria-invalid={focalError ? true : undefined} aria-describedby={focalError ? 'focal-error' : undefined} />
                    </label>
                </div>
            </fieldset>
            {sameAsStored(now) ? null : <DraftNote kept={choice.kept} />}
        </>
    );
}

/** The opening photograph's list and its photograph. */
function OpeningField({ seriesId, photos, openingPhotoId, options }: { seriesId: string; photos: SequencePhoto[]; openingPhotoId: string | null; options: ReactNode }) {
    const stored = openingPhotoId ?? 'none';
    const isHere = (id: string) => id === 'none' || photos.some((photo) => photo.id === id);
    const choice = useKeptChoice(`opening:${seriesId}`, (fields) => fields.photoId === stored, (fields) => !isHere(fields.photoId));
    const chosen = choice.chosen?.photoId ?? stored;
    const setPhotoId = (next: string) => choice.choose({ photoId: next });
    // As the cover's: a choice that left the series goes back to the stored one.
    const photoId = isHere(chosen) ? chosen : stored;
    return (
        <>
            <label className={styles.label}>
                Opening photograph
                <select className={styles.control} name="photoId" value={photoId} onChange={(event) => setPhotoId(event.target.value)} aria-describedby="opening-hint">
                    <option value="none">None: open on the first photograph</option>
                    {options}
                </select>
            </label>
            <PhotoStrip photos={photos} photoId={photoId} onChoose={setPhotoId} />
            {/* None opens on the first, so that's the one shown. */}
            <ChosenPhoto photo={photoId === 'none' ? photos[0] : photos.find((photo) => photo.id === photoId)} />
            {photoId === stored ? null : <DraftNote kept={choice.kept} />}
        </>
    );
}

/**
 * A series' cover, with its focal point, and its opening photograph
 * (#150's 2b), each one of its photographs, chosen from a list and set with
 * a button. Pressing a small photograph chooses it in the list. The chosen photograph shows whole under them, and a press on
 * the cover's sets the focal point there. The focal point is two numbers too,
 * across and down, so nothing here needs a pointer. Each form opens on what the series holds, and is
 * keyed by it, so the page's refresh after a change opens it on what was
 * stored.
 */
export default function CoverForm({ seriesId, order, activeRevisionId }: { seriesId: string; order: SeriesOrderView; activeRevisionId: string | null }) {
    const { state, answered, pending, submit, answerRef, away, offer, putBack, refresh } = useOrder(orderSeries, { seriesId, version: String(order.version), base: activeRevisionId ?? 'none' });
    // Both forms submit by hand, so each waits at the submit gate until it has mounted.
    const ready = useHydrated();
    const coverRef = useRef<HTMLSelectElement>(null);
    const focalRef = useRef<HTMLInputElement>(null);
    // One action, two forms: each has its own answer, under the button that was pressed.
    const openingAnswerRef = useRef<HTMLDivElement>(null);
    const opened = state.status !== 'idle' && state.action === 'opening';
    useEffect(() => {
        if (answered.status === 'idle' || away()) return;
        const field = answered.status === 'invalid' ? answered.field : undefined;
        ((field === 'cover' ? coverRef.current : field === 'focal' ? focalRef.current : null) ?? (opened ? openingAnswerRef : answerRef).current)?.focus();
        // The refs are stable; only a new answer moves focus.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [answered]);
    const { photos, cover } = order;
    const latest = useLatest(order);
    // Each worked out as it goes, so what it puts back is what it replaced.
    const coverPress = (): Press => {
        const { cover: was, photos: now } = latest.current;
        const photo = now.find((entry) => entry.id === was?.photoId);
        if (!was || !photo) return { fields: {} };
        const wasCover = was.focalPoint ? `${was.focalPoint.x},${was.focalPoint.y}` : 'none';
        return { fields: {}, undo: { kind: 'cover', op: 'cover', id: photo.id, left: heldBy(was), text: `${photo.name} was the cover before${was.focalPoint ? ', with a focal point of its own' : ''}.`, fields: () => ({ photoId: photo.id, back: 'yes', wasCover, ...(was.wide ? { wasWide: 'yes' } : {}) }) } };
    };
    const openingPress = (): Press => {
        const { openingPhotoId: was, photos: now } = latest.current;
        const photo = now.find((entry) => entry.id === was);
        return { fields: {}, undo: { kind: 'opening', op: 'opening', id: photo?.id ?? 'none', text: photo ? `${photo.name} was the opening photograph before.` : 'The series had no opening photograph before.', fields: () => ({ photoId: photo?.id ?? 'none' }) } };
    };
    const isHere = (id: string) => photos.some((photo) => photo.id === id);
    const lastCover = offer('cover', ({ id, left }) => isHere(id) && (cover?.photoId !== id || left !== heldBy(cover)));
    const lastOpening = offer('opening', ({ id }) => (id === 'none' ? order.openingPhotoId !== null : isHere(id) && order.openingPhotoId !== id));
    const coverError = errorFor(state, 'cover');
    const focalError = errorFor(state, 'focal');
    const options = photos.map((photo, index) => (
        <option key={photo.id} value={photo.id}>
            {placeLabel(index, photo.name)}
        </option>
    ));
    return (
        <section className={series.section} aria-labelledby="cover-heading">
            <h2 id="cover-heading">Cover and opening photograph</h2>
            {photos.length === 0 ? (
                <p className={series.empty}>Add photographs first: the cover and the opening photograph are two of them.</p>
            ) : (
                <>
                    {/* noValidate: the server words a refusal, by the field, rather than the browser. */}
                    <form key={`cover:${cover ? `${cover.photoId}:${heldBy(cover)}` : ''}`} className={series.subform} method="post" noValidate onSubmit={submit('cover', coverPress)} aria-labelledby="cover-form-heading" {...submitGate(ready)}>
                        <h3 id="cover-form-heading">Cover</h3>
                        <CoverFields seriesId={seriesId} photos={photos} cover={cover} options={options} coverRef={coverRef} focalRef={focalRef} coverError={coverError} focalError={focalError} />
                        {focalError ? (
                            <p className={styles.fieldError} id="focal-error" data-state="invalid">
                                {focalError}
                            </p>
                        ) : null}
                        <p className={styles.hint} id="focal-hint">
                            Where a crop of the cover keeps its centre: 0% across is the left edge, and 0% down the top.
                        </p>
                        <label className={styles.slot}>
                            <input type="checkbox" name="wide" value="yes" defaultChecked={cover?.wide === true} aria-describedby="wide-hint" />
                            Take the wide place on Work
                        </label>
                        <p className={styles.hint} id="wide-hint">
                            On a computer Work shows two covers side by side, one wide and one narrow. Choose this for a cover that needs its whole width. The order stays, and if both ask, nothing changes.
                        </p>
                        <div className={styles.actions}>
                            <button type="submit" className={styles.button} {...offWhile(pending)}>
                                Set cover
                            </button>
                        </div>
                    </form>
                    <SeriesAnswer state={opened ? IDLE_ORDER : state} regionRef={answerRef} refreshHref={`/curation/series/${seriesId}`} onRefresh={refresh} offers={lastCover} onPutBack={putBack} pending={pending} />
                    <form key={`opening:${order.openingPhotoId ?? ''}`} className={series.subform} method="post" onSubmit={submit('opening', openingPress)} aria-labelledby="opening-form-heading" {...submitGate(ready)}>
                        <h3 id="opening-form-heading">Opening photograph</h3>
                        <OpeningField seriesId={seriesId} photos={photos} openingPhotoId={order.openingPhotoId} options={options} />
                        <p className={styles.hint} id="opening-hint">
                            The photograph Home opens on while this series is featured.
                        </p>
                        <div className={styles.actions}>
                            <button type="submit" className={styles.button} {...offWhile(pending)}>
                                Set opening photograph
                            </button>
                        </div>
                    </form>
                    <SeriesAnswer state={opened ? state : IDLE_ORDER} regionRef={openingAnswerRef} refreshHref={`/curation/series/${seriesId}`} onRefresh={refresh} offers={lastOpening} onPutBack={putBack} pending={pending} />
                </>
            )}
        </section>
    );
}
