'use client';

import { startTransition, useActionState, useMemo, useRef, type FormEvent } from 'react';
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

/** A press's fields, or what works them out as it goes, from the page then. Null sends nothing. */
export type Fields = Record<string, string> | (() => Record<string, string> | null);

export function useOrder(action: OrderAction, carried: Record<string, string>) {
    const kept = useMemo(() => keepPage(action), [action]);
    const [answered, dispatch, out] = useActionState(kept, IDLE_ORDER);
    const { busy, unsent, old, take } = useTurn(`${carried.version} ${carried.base}`, answered, out);
    const answerRef = useRef<HTMLDivElement>(null);
    const latest = useLatest(carried);
    const go = (form: FormData, op: string, fields: Fields) => {
        // One of this section's own is out or waiting: a press sends nothing.
        if (busy) return;
        take(() => {
            const filled = typeof fields === 'function' ? fields() : fields;
            if (filled === null) return false;
            for (const [name, value] of Object.entries({ ...latest.current, op, ...filled })) form.set(name, value);
            startTransition(() => dispatch(form));
            return true;
        });
    };
    /** A row's button: the operation and its fields. */
    const send = (op: string, fields: Fields = {}) => go(new FormData(), op, fields);
    /** A form's submit: the operation, its fields, and any the form doesn't hold. */
    const submit = (op: string, fields: Fields = {}) => (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        go(new FormData(event.currentTarget), op, fields);
    };
    // What the section shows: not an answer a change in another section has since made old. `answered` is what the server said last, which focus follows.
    const state: OrderActionState = useMemo(() => (unsent ? { status: 'busy', action: 'move', message: UNSENT, serial: 0 } : old ? IDLE_ORDER : answered), [unsent, old, answered]);
    return { state, answered, pending: busy, send, submit, answerRef };
}

/** The answer's words when it's about `name`, shown by that field. */
export const errorFor = (state: OrderActionState, name: string) => (state.status === 'invalid' && state.field === name ? state.message : null);
