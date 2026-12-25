'use client';

import { Fragment, startTransition, useActionState, useCallback, useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Check } from 'lucide-react';
import styles from '../curator.module.css';
import { EARLIER_ROW, keepPage } from '../keepPage';
import { bulkItems } from './actions';
import { alreadyThere, madeOnly, makeSeriesFirst, NEW_SERIES, useMadeSeries } from './newSeries';
import NewSeriesTitle from './NewSeriesTitle';
import { useKeptText } from './useKeptText';
import ErrorSummary, { type SummaryEntry } from './ErrorSummary';
import { carryDraft, forgetPicks, holdsDraft, lastSeries, rememberedPicks, rememberSeries } from './journey';
import { boxesOf, pressTick, sayTicked, setTicks, TICKED_EVENT, type Ticked } from './ticks';
import { keepEnterOffChoices, submitGate, submitOff, useHydrated } from './useHydrated';
import { oneLine } from '@/lib/catalog/plain-text';
import { BULK_FORM_ID, BULK_IDLE, BULK_KINDS, bulkNotes, DEFER_LABEL, NO_DESCRIPTION_NOTE, type InboxBulkState } from '@/lib/curation/inbox-view';
import { describeHref, describeLabel } from '@/lib/curation/series-view';

/** What a ticked row can take: an approval, only Decide later, or, once it's approved in no series, being left out on purpose or listed again. */
type Takes = 'approve' | 'defer' | 'leaveOut' | 'listAgain';

export interface BulkRow {
    /** The row's name of its own (rowLabels()), which its checkbox says after "Select". */
    label: string;
    /** The row's link, which the error summary repeats for an item it left alone. */
    href: string;
    photoId?: string | null;
}

interface BulkActionsProps {
    /** The active revision the page showed, which every item is checked against. */
    base: string | null;
    rows: Record<string, BulkRow>;
    canDefer: boolean;
    canUnassign: boolean;
    /** The series Put in series offers, by ID, each named as an item's own form names it. */
    series: { id: string; label: string }[];
    /** The first checkbox's ID, which a refusal about the selection links to. */
    firstPick: string | null;
}

const sendBulk = keepPage(bulkItems);
/** Why an approval left a row alone: what's typed on it is in this tab only, which the server can't see. */
const HELD_WORDS = "It has words you haven't saved. Open it first.";

let serial = 0;

/** Sends the ticked rows, with the series New series… asks for made first. */
async function sendRows(previous: InboxBulkState, form: FormData): Promise<InboxBulkState> {
    if (form.get('intent') !== 'series') return sendBulk(previous, form);
    const first = await makeSeriesFirst(form);
    if ('lost' in first) return previous;
    if ('refused' in first) {
        serial += 1;
        const { message, field } = first.refused;
        return { status: 'invalid', kind: 'series', message, field: field === 'title' ? 'newSeries' : 'series', results: [], serial: -serial };
    }
    const state = await sendBulk(previous, form);
    const { made } = first;
    if (made === null || state === previous || state.status === 'idle') return state;
    return { ...state, made, message: state.status === 'done' ? `${made.said} ${state.message}` : madeOnly(made, 'the approval', state.message) };
}
const BULK_HINT = 'Leave unassigned approves into the draft, with no series.';
/** Its place while only files the watcher couldn't process are ticked. */
const NONE_NEW = 'Only new photographs are approved, and none is ticked.';

/**
 * #14 (A8): the list's bulk Decide later (the mockup's "Leave in draft"), Leave unassigned and Put in series, under
 * the rows it acts on. Its bar shows once a row is ticked, and stays at the bottom edge while the rows scroll, with how many are ticked,
 * so it's there from any row and in nobody's way before. The answer takes its place there. The rows stay in the list's
 * own lists, as before A8, and each one a bulk action can take has a checkbox that belongs to this form by its `form`
 * attribute (BULK_FORM_ID). Its value is the row's item and the version the page showed, so the server checks every
 * item against what the curator saw, as one action does. What went through is said once in the polite region. What was
 * left alone, or a selection the server refused, is an error summary that takes focus and links each record, or the
 * checkboxes. The answers stay until the next press, but one with nothing left to look at goes with the next tick. The
 * form has no plain-post route, so it waits at the submit gate until it has mounted (useHydrated.ts): with scripts
 * running, a press before that does nothing, never a plain POST.
 */
export default function BulkActions({ base, rows, canDefer, canUnassign, series: listed, firstPick }: BulkActionsProps) {
    const [state, dispatch, pending] = useActionState(sendRows, BULK_IDLE);
    const ready = useHydrated();
    // The rows Decide later was sent for, each with its version. It saves nothing typed on them, so each draft moves on
    // to the version the answer made, one on, as it does from the item's own page.
    const deferred = useRef<string[]>([]);
    // Put in series asks which one, starting from the last one this tab approved into, as an item's own form offers it.
    const [choosing, setChoosing] = useState(false);
    const [into, setInto] = useState('');
    const sentInto = useRef('');
    // One made here is offered, and chosen, until the page's own list has it.
    const made = useMadeSeries();
    const series = made === null || listed.some((option) => option.id === made.id) ? listed : [...listed, { id: made.id, label: `${made.title} (draft)` }];
    const making = into === NEW_SERIES;
    const newTitle = useKeptText('bulk-new-series', () => setInto(NEW_SERIES));
    const setNewTitle = newTitle.setText;
    const madeBefore = useRef(made);
    useEffect(() => {
        if (made === madeBefore.current) return;
        madeBefore.current = made;
        if (made === null || !making) return;
        setInto(made.id);
        setNewTitle('');
    }, [made, making, setNewTitle]);
    const choose = () => {
        const last = lastSeries();
        if (into === '' && last !== null && series.some((option) => option.id === last)) setInto(last);
        setChoosing(!choosing);
    };
    // Before a row that moved to another group looks for its tick: leaving it out changes no version, so its value is the same.
    useLayoutEffect(() => {
        if (state.status === 'idle') return;
        const done = new Set(state.results.filter((result) => result.status === 'done').map((result) => result.eventId));
        forgetPicks(rememberedPicks().filter((pick) => done.has(pick.split(':')[0])));
    }, [state]);
    useEffect(() => {
        if (state.status === 'idle') return;
        const done = new Set(state.results.filter((result) => result.status === 'done').map((result) => result.eventId));
        for (const entry of deferred.current) {
            const [id, version] = entry.split(':');
            if (done.has(id)) carryDraft(id, Number(version), Number(version) + 1);
        }
        deferred.current = [];
        if (state.kind === 'series' && done.size > 0) rememberSeries(state.made?.id ?? sentInto.current);
        if (state.status === 'done') setChoosing(false);
    }, [state]);
    const formRef = useRef<HTMLFormElement>(null);
    const intoRef = useRef<HTMLButtonElement>(null);
    const answerRef = useRef<HTMLDivElement>(null);
    // The rows' own boxes hold the ticks, so the bar counts them there: after every tick, and whenever the rows changed.
    const [count, setCount] = useState({ ticked: 0, fresh: 0, leaveOut: 0, listAgain: 0, all: 0 });
    const lastTicked = useRef<HTMLInputElement | null>(null);
    const recount = useCallback(() => {
        const all = boxesOf(formRef.current);
        const ticked = all.filter((box) => box.checked);
        const taking = (what: Takes) => ticked.filter((box) => box.dataset.takes === what).length;
        const now = { ticked: ticked.length, fresh: taking('approve'), leaveOut: taking('leaveOut'), listAgain: taking('listAgain'), all: all.length };
        setCount((was) => ((Object.keys(now) as (keyof typeof now)[]).every((key) => was[key] === now[key]) ? was : now));
    }, []);
    useEffect(recount, [recount, rows, state]);
    useEffect(() => {
        const heard = ({ target }: Event) => {
            if (!(target instanceof HTMLInputElement) || target.form?.id !== BULK_FORM_ID) return;
            lastTicked.current = target.checked ? target : null;
            recount();
        };
        // A folder's box, or a range, sets the rows' own boxes, which say nothing themselves.
        const set = (event: Event) => {
            const { ticked, from } = (event as CustomEvent<Ticked>).detail;
            lastTicked.current = ticked ? from : null;
            recount();
        };
        document.addEventListener('change', heard);
        document.addEventListener(TICKED_EVENT, set);
        return () => {
            document.removeEventListener('change', heard);
            document.removeEventListener(TICKED_EVENT, set);
        };
    }, [recount]);
    const picked = count.ticked > 0;
    /** Nothing ticked is a new photograph, which is all an approval takes (gc-10). */
    const noneNew = picked && count.fresh === 0;
    /** Every row ticked is approved already, so the bar offers only what one of those can take. */
    const settled = picked && count.leaveOut + count.listAgain === count.ticked;
    useEffect(() => {
        // The bar comes up over the foot of the list, so a row ticked there scrolls clear of it.
        const box = picked ? lastTicked.current : null;
        (box?.closest('li') ?? box?.closest('label'))?.scrollIntoView?.({ block: 'nearest' });
    }, [picked]);
    const tickAll = (ticked: boolean) => {
        const change = setTicks(boxesOf(formRef.current), ticked);
        // Clearing takes the bar away, and the focus with it, so it goes back to the first row that was ticked.
        if (!ticked) change[0]?.focus({ preventScroll: true });
    };
    // The bar goes with the ticks once every row went through, so the focus its button held moves to the answer.
    useEffect(() => {
        if (state.status === 'done' && (document.activeElement === document.body || formRef.current?.contains(document.activeElement))) answerRef.current?.focus({ preventScroll: true });
    }, [state]);
    // The last press: the rows as they were then, since an approved one leaves the list, and the ones it left out.
    const [press, setPress] = useState<{ rows: Record<string, BulkRow>; held: string[]; into: string; sent: boolean; serial: number }>({ rows: {}, held: [], into: '', sent: true, serial: 0 });
    // A tick, or a series picked, answers the refusal that asked for it, so that goes with it, and so does an answer that all went
    // through, which would only stand in the next selection's way. The boxes are the form's own, out in the rows.
    const [ticked, setTicked] = useState<typeof state | null>(null);
    useEffect(() => {
        if (state.status !== 'invalid' && state.status !== 'done') return;
        const heard = ({ target }: Event) => {
            if ((target instanceof HTMLInputElement && target.checked && target.form?.id === BULK_FORM_ID) || (target instanceof HTMLSelectElement && target.id === 'bulk-series') || (target instanceof HTMLInputElement && target.id === 'bulk-new-series')) setTicked(state);
        };
        const set = (event: Event) => {
            if ((event as CustomEvent<Ticked>).detail.ticked) setTicked(state);
        };
        document.addEventListener('change', heard);
        document.addEventListener(TICKED_EVENT, set);
        return () => {
            document.removeEventListener('change', heard);
            document.removeEventListener(TICKED_EVENT, set);
        };
    }, [state]);
    const submit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        // As ItemActions: while the action is out, aria-disabled, never `disabled`, so a focused button keeps focus.
        if (pending) return;
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        // Only a bulk button sends this form, so a submit no bulk button made, as Enter on a box can be, sends nothing.
        // Where Enter on a box would press the first button, the box stops it (PickBox). The form's data takes the
        // checked boxes the form owns by their `form` attribute, outside it in the rows.
        if (!(submitter instanceof HTMLButtonElement) || submitter.name !== 'intent' || !(BULK_KINDS as readonly string[]).includes(submitter.value)) return;
        const approves = submitter.value === 'unassigned' || submitter.value === 'series';
        if (noneNew && approves) return;
        const form = new FormData(event.currentTarget);
        form.set(submitter.name, submitter.value);
        // An approval saves only what the server holds, so a row with words typed here and not saved isn't sent.
        const picked = form.getAll('items').map(String);
        const held = approves ? picked.filter((value) => holdsDraft(value.split(':')[0])) : [];
        const sent = picked.length === 0 || held.length < picked.length;
        if (held.length > 0) {
            form.delete('items');
            for (const value of picked) if (!held.includes(value)) form.append('items', value);
        }
        setPress({ rows, held: held.map((value) => value.split(':')[0]), into: submitter.value === 'series' ? into : '', sent, serial: press.serial + 1 });
        if (!sent) return;
        sentInto.current = into;
        deferred.current = submitter.value === 'defer' ? form.getAll('items').map(String) : [];
        startTransition(() => dispatch(form));
    };
    const off = submitOff(pending);
    const approveOff = submitOff(pending || noneNew);
    // A press that sent nothing has no answer from the server, and the one before it is about another press.
    const answered = state.status === 'idle' || state === ticked || !press.sent ? null : state;
    const held = pending ? [] : press.held.map((eventId) => ({ eventId, message: HELD_WORDS }));
    const left = [...held, ...(answered?.results.filter((result) => result.status !== 'done') ?? [])];
    const rowOf = (eventId: string): BulkRow => rows[eventId] ?? press.rows[eventId] ?? { label: 'An item no longer on this page', href: `/curation/inbox?item=${eventId}#item` };
    // A press that got no answer may have done these already, so nothing here says they weren't: once for them all, where they're all it left.
    const earlier = left.filter((result) => result.message === EARLIER_ROW).length;
    const allEarlier = earlier > 0 && earlier === left.length;
    const leftTitle = allEarlier ? 'Your earlier press may have gone through. Refresh to see.' : left.length === 1 ? '1 item was left as it is' : `${left.length} items were left as they are`;
    const entries: SummaryEntry[] = left.map((result) => ({ text: rowOf(result.eventId).label, href: rowOf(result.eventId).href, ...(allEarlier ? {} : { note: result.message }) }));
    // A8 review S1: what items that went through said of their own, with the headline, each thing once.
    const notes = bulkNotes(answered?.results ?? []);
    /** Where the ones with no description are described, from the first on: the page of the series they went into. In none, each item is all there is. */
    const describeAt = (eventIds: readonly string[]) => (press.into ? describeHref(press.into, rowOf(eventIds[0]).photoId ?? undefined) : null);
    const went = answered?.status === 'done' || answered?.status === 'partial';
    return (
        <form method="post" onSubmit={submit} aria-label="Bulk actions" id={BULK_FORM_ID} ref={formRef} className={styles.bulk} data-picked={picked || undefined} {...submitGate(ready)}>
            <input type="hidden" name="base" value={base ?? 'none'} />
            <div className={styles.bulkBar}>
                <p className={styles.bulkCount}>
                    {/* Said as it changes, since the bar comes up away from the box that brought it. */}
                    <span role="status" aria-label="Rows selected">
                        {picked ? `${count.ticked} selected` : ''}
                    </span>
                    {count.ticked < count.all ? (
                        <button type="button" className={styles.bulkAll} onClick={() => tickAll(true)}>
                            Select all {count.all}
                        </button>
                    ) : null}
                    <button type="button" className={styles.bulkAll} onClick={() => tickAll(false)}>
                        Clear
                    </button>
                </p>
                {canDefer && !settled ? (
                    // Short on screen beside the second, so both fit one row beside the count that says what they act on; the name always says it.
                    <button type="submit" name="intent" value="defer" className={styles.button} aria-label={`${DEFER_LABEL} on selected`} {...off}>
                        {canUnassign ? DEFER_LABEL : `${DEFER_LABEL} on selected`}
                    </button>
                ) : null}
                {canUnassign && !settled ? (
                    <button type="submit" name="intent" value="unassigned" className={styles.button} aria-label="Leave unassigned: selected rows" aria-describedby="bulk-unassigned-hint" {...approveOff}>
                        Leave unassigned
                    </button>
                ) : null}
                {canUnassign && !settled ? (
                    <button type="button" className={styles.button} aria-expanded={choosing && !noneNew} aria-controls="bulk-into" aria-describedby={noneNew ? 'bulk-unassigned-hint' : undefined} onClick={() => noneNew || choose()} {...submitOff(noneNew)}>
                        Put in series
                    </button>
                ) : null}
                {count.leaveOut > 0 ? (
                    <button type="submit" name="intent" value="leaveOut" className={styles.button} aria-label="Leave out on purpose: selected rows" {...off}>
                        Leave out on purpose
                    </button>
                ) : null}
                {count.listAgain > 0 ? (
                    <button type="submit" name="intent" value="listAgain" className={styles.button} aria-label="List again: selected rows" {...off}>
                        List again
                    </button>
                ) : null}
            </div>
            {canUnassign ? (
                <div className={styles.bulkInto} id="bulk-into" hidden={!choosing || noneNew}>
                    <label htmlFor="bulk-series">Series for the selected rows</label>
                    <select className={styles.control} id="bulk-series" name="series" value={into} onChange={(event) => setInto(event.target.value)} onKeyDown={keepEnterOffChoices}>
                        <option value="">Choose a series</option>
                        {series.map((option) => (
                            <option key={option.id} value={option.id}>
                                {option.label}
                            </option>
                        ))}
                        <option value={NEW_SERIES}>New series…</option>
                    </select>
                    {making ? (
                        <NewSeriesTitle
                            id="bulk-new-series"
                            value={newTitle.text}
                            readOnly={pending}
                            onChange={(event) => setNewTitle(oneLine(event.target.value))}
                            // Enter would press the form's first button, Decide later: it presses the one beside it.
                            onKeyDown={(event) => {
                                if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                                event.preventDefault();
                                intoRef.current?.click();
                            }}
                            error={answered?.status === 'invalid' && answered.field === 'newSeries' ? answered.message : null}
                            twin={alreadyThere(newTitle.text, listed.map((option) => ({ label: option.label.replace(/ \((?:draft|hidden)\)$/, '') })))}
                        />
                    ) : null}
                    <button ref={intoRef} type="submit" name="intent" value="series" className={styles.button} aria-label="Approve selected into this series" {...approveOff}>
                        Approve
                    </button>
                </div>
            ) : null}
            {canUnassign && !settled ? (
                <p className={styles.hint} id="bulk-unassigned-hint">
                    {noneNew ? NONE_NEW : BULK_HINT}
                </p>
            ) : null}
            {/* What went through, said once. A refusal of the whole selection is the summary's alone. */}
            <div role="status" aria-label="Bulk answer" className={styles.bulkAnswer} ref={answerRef} tabIndex={-1}>
                {answered && answered.status !== 'invalid' && (went || earlier === 0) ? (
                    // In the done tone and with its check, as an item's own answer, unless nothing went through.
                    <div key={answered.serial} className={went ? `${styles.notice} ${styles.arrival}` : undefined} data-tone={went ? 'done' : undefined}>
                        {went ? <Check size={17} aria-hidden="true" /> : null}
                        <div>
                            <p>{answered.message}</p>
                            {notes.map((note) => {
                                const describe = note.text === NO_DESCRIPTION_NOTE ? describeAt(note.eventIds) : null;
                                return describe ? (
                                    <Fragment key={note.text}>
                                        <p>Publishing waits until {note.eventIds.length === 1 ? 'it has' : 'each has'} a description.</p>
                                        <a className={styles.linkButton} href={describe}>
                                            {describeLabel(note.eventIds.length)}
                                        </a>
                                    </Fragment>
                                ) : (
                                    <p key={note.text}>
                                        {note.text}:{' '}
                                        {note.eventIds.map((eventId, index) => (
                                            <Fragment key={eventId}>
                                                {index > 0 ? ', ' : null}
                                                <a href={rowOf(eventId).href}>{rowOf(eventId).label}</a>
                                            </Fragment>
                                        ))}
                                    </p>
                                );
                            })}
                        </div>
                    </div>
                ) : null}
            </div>
            {answered?.status === 'invalid' ? (
                <ErrorSummary id="bulk-summary" title={answered.message} focusKey={answered.serial} state="invalid" entries={answered.field === 'newSeries' ? [{ text: 'The title of the new series', href: '#bulk-new-series', target: 'bulk-new-series' }] : answered.field === 'series' ? [{ text: 'The series to put them in', href: '#bulk-series', target: 'bulk-series' }] : firstPick ? [{ text: 'The items to select', href: `#${firstPick}`, target: firstPick }] : []} />
            ) : left.length > 0 ? (
                <ErrorSummary id="bulk-summary" title={leftTitle} focusKey={press.sent ? (answered?.serial ?? 0) : -press.serial} state={answered?.status ?? 'refused'} tone={allEarlier ? 'change' : undefined} entries={entries} />
            ) : null}
        </form>
    );
}

/**
 * A row's checkbox for the bulk actions, which InboxList's Pick puts beside the row's link. It's this form's by its
 * `form` attribute, and its own client component so that it takes keepEnterOffChoices(): Enter on a ticked box would
 * otherwise send this form by its first button, Decide later on selected. The tab keeps its tick, so opening an item to
 * look at it and coming back leaves the selection as it was. Only the rows on the page are ever sent. With Shift held,
 * a press ticks every row from the last one pressed (pressTick()).
 */
export function PickBox({ id, value, takes = 'approve' }: { id: string; value: string; takes?: Takes }) {
    const ref = useRef<HTMLInputElement>(null);
    useEffect(() => {
        if (!ref.current || ref.current.checked || !rememberedPicks().includes(value)) return;
        ref.current.checked = true;
        sayTicked({ ticked: false, from: null });
    }, [value]);
    const press = (event: ChangeEvent<HTMLInputElement>) => {
        const { shiftKey } = event.nativeEvent as MouseEvent;
        pressTick(event.target, shiftKey === true);
        if (shiftKey) event.target.focus({ preventScroll: true });
    };
    // Shift would otherwise select the text of the rows between, and leave them marked.
    return <input ref={ref} onMouseDown={(event) => event.shiftKey && event.preventDefault()} onChange={press} autoComplete="off" className={styles.pickBox} type="checkbox" name="items" data-takes={takes} form={BULK_FORM_ID} id={id} value={value} onKeyDown={keepEnterOffChoices} />;
}
