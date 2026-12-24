'use client';

import { startTransition, useActionState, useMemo, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { keepPage } from '../keepPage';
import { UNSENT, useLatest, useTurn } from './useTurn';
import { IDLE_ORDER, type OrderActionState } from '@/lib/curation/series-view';

/**
 * What #150's 2b ordering sections share: one server action each, its
 * answer, and the two ways a section sends a form. A row's buttons send
 * their few fields from code, as `<button type="button">`s (contract rule
 * 1); a form with fields of its own submits them by hand, not through
 * `<form action>`, so React never resets it after a refusal. Either way the
 * form carries what the page showed: the version of the record it changes
 * and the live revision, which the server checks under the lock. The
 * sections of one page take turns (useTurn.ts), so a press in one while
 * another's change is out waits for it, and carries the version after it.
 */

/** What a button says while an action is out, or when it can't act here: unavailable, but focusable still (#1's focus contract). */
export const offWhile = (off: boolean) => ({ 'aria-disabled': off || undefined, 'data-off': off ? 'true' : undefined });

type OrderAction = (previous: OrderActionState, form: FormData) => Promise<OrderActionState>;

/** What makes a change again as it was before: the operation Put it back sends, and what's said beside it once the change's own answer has gone. */
export interface Undo {
    /** What it undoes. A later change of the same kind takes its place, and nothing else does. */
    kind: string;
    op: string;
    fields: () => Record<string, string>;
    /** What it's about, so an offer that can't be kept any more isn't made. */
    id: string;
    text: string;
    /** Where in the list it was, from 0. */
    index?: number;
    /** The chapter the photograph started, which a move or Remove leaves with the next one. */
    chapter?: string;
    /** What the change left behind, to tell whether it still stands: for a move, the order, so the same row moved on from there is one longer move, put back in one; else the place or point it had. */
    left?: string;
}

/** What a press sends: its fields, and what would undo it, or which undo it is. */
export interface Press {
    fields: Record<string, string>;
    undo?: Undo;
    undoes?: Undo;
}

/** A press, or what works one out as it goes, from the page then. Null sends nothing. */
export type Sending = Press | ((form: FormData) => Press | null);

/** What a section offers to put back, and whether it's the last answer's own, which then says it. */
export interface Offer {
    undo: Undo;
    fresh: boolean;
}

interface Sent extends Omit<Press, 'fields'> {
    form: FormData;
    shown: string;
}

/**
 * The last answer, and what can be put back. Only a change that was made adds an undo, and only one put back takes it
 * away: a press that was refused, or got no answer, leaves each as it was. One that got no answer may have been written
 * all the same, so what would undo it is kept too, for when the page shows that it was.
 */
interface Kept {
    answer: OrderActionState;
    undos: Readonly<Record<string, Undo>>;
    lost: Readonly<Record<string, Undo>>;
    /** The one the last answer added. */
    fresh: Undo | null;
    /** What the page showed when the answer's press went. */
    shown: string;
}

const NOTHING_YET: Kept = { answer: IDLE_ORDER, undos: {}, lost: {}, fresh: null, shown: '' };

export function useOrder(action: OrderAction, carried: Record<string, string>) {
    const run = useMemo(() => {
        const kept = keepPage(action);
        return async (previous: Kept, { form, shown, undo, undoes }: Sent): Promise<Kept> => {
            const answer = await kept(previous.answer, form);
            if (answer === previous.answer) return undo ? { ...previous, lost: { ...previous.lost, [undo.kind]: undo } } : previous;
            if (answer.status !== 'done') return { ...previous, answer, fresh: null, shown };
            const left = (from: Readonly<Record<string, Undo>>, now: Undo | undefined) => Object.fromEntries(Object.entries(from).filter(([kind, one]) => one !== undoes && kind !== now?.kind));
            return { answer, undos: { ...left(previous.undos, undo), ...(undo ? { [undo.kind]: undo } : {}) }, lost: left(previous.lost, undo), fresh: undo ?? null, shown };
        };
    }, [action]);
    const [last, dispatch, out] = useActionState(run, NOTHING_YET);
    const answered = last.answer;
    const shown = `${carried.version} ${carried.base}`;
    const { busy, unsent, old, take, away } = useTurn(shown, answered, out);
    const answerRef = useRef<HTMLDivElement>(null);
    const latest = useLatest({ carried, shown });
    const router = useRouter();
    /** The form the last press was in, or null for a row's button, which shows what it did by itself. */
    const [pressed, setPressed] = useState<string | null>(null);
    const go = (form: FormData, op: string, sending: Sending, more = false, of: string | null = null) => {
        // One of this section's own is out or waiting: a press sends nothing, but for more of the same move.
        if (busy && !more) return;
        setPressed(of);
        take(() => {
            const press = typeof sending === 'function' ? sending(form) : sending;
            if (press === null) return false;
            const { fields, ...rest } = press;
            for (const [name, value] of Object.entries({ ...latest.current.carried, op, ...fields })) form.set(name, value);
            startTransition(() => dispatch({ form, shown: latest.current.shown, ...rest }));
            return true;
        });
    };
    /** A row's button: the operation and its fields. */
    const send = (op: string, sending: Sending = { fields: {} }) => go(new FormData(), op, sending);
    /** More of the move that's out: it goes once that one is answered, worked out then, however many presses there were. */
    const sendMore = (op: string, sending: () => Press | null) => go(new FormData(), op, sending, true);
    /** A form's submit: the operation, its fields, and any the form doesn't hold. `of` tells the form from another with the same operation. */
    const submit = (op: string, sending: Sending = { fields: {} }, of = op) => (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        go(new FormData(event.currentTarget), op, sending, false, of);
    };
    const putBack = (undo: Undo) => send(undo.op, () => ({ fields: undo.fields(), undoes: undo }));
    /**
     * What `kind` can put back, while `holds` says the page is still as that change left it. With `lost`, also what a
     * press that got no answer did, where the page shows by itself that it was made.
     */
    const offer = (kind: string, holds: (undo: Undo) => boolean, lost = false): Offer[] => {
        const undo = [lost ? last.lost[kind] : undefined, last.undos[kind]].find((one) => one !== undefined && holds(one));
        return undo ? [{ undo, fresh: undo === last.fresh && state === answered }] : [];
    };
    /** Refresh reads the page again in place, so what can be put back, and what was typed, is still there after it. */
    const refresh = () => {
        answerRef.current?.focus();
        router.refresh();
    };
    // What the section shows: not an answer a change in another section has since made old, nor a "changed since" the
    // page has caught up with. `answered` is what the server said last, which focus follows.
    const past = old || (answered.status === 'stale' && last.shown !== shown);
    const state: OrderActionState = useMemo(() => (unsent ? { status: 'busy', action: 'move', message: UNSENT, serial: 0 } : past ? IDLE_ORDER : answered), [unsent, past, answered]);
    /** What a form's button says while its own press is out, or waits its turn. */
    const working = (of: string, word: string) => (busy && pressed === of ? word : null);
    return { state, answered, pending: busy, working, send, sendMore, submit, answerRef, away: () => answered.status === 'done' && away(answerRef.current?.closest('section')), undos: last.undos, offer, putBack, refresh };
}

/** The answer's words when it's about `name`, shown by that field. */
export const errorFor = (state: OrderActionState, name: string) => (state.status === 'invalid' && state.field === name ? state.message : null);
