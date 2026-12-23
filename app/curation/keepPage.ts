import { useMemo } from 'react';
import { unstable_isUnrecognizedActionError, unstable_rethrow } from 'next/navigation';
import { useHydrated } from './inbox/useHydrated';
import { fetchInboxSummary } from '@/lib/curation/inbox-watch';

/**
 * A press whose answer never came: the phone lost its signal, the sign-in ended, or a new version was deployed while
 * the page was open. The server action rejects then, and left alone the rejection takes the whole screen down to the
 * site's "Something went wrong". Instead the page stays as it was, and PressLost, under every curator header, says so.
 */
export type Lost = 'unreachable' | 'signed-out' | 'updated';

/** Its detail is a Lost, or null once another press starts. */
export const PRESS_LOST_EVENT = 'curation-press-lost';

const say = (lost: Lost | null) => window.dispatchEvent(new CustomEvent(PRESS_LOST_EVENT, { detail: lost }));

async function reasonFor(error: unknown): Promise<Lost> {
    if (unstable_isUnrecognizedActionError(error)) return 'updated';
    // The error doesn't say why, so the Inbox's own check is asked: it answers signed out as such.
    return (await fetchInboxSummary(null, null)).kind === 'signed-out' ? 'signed-out' : 'unreachable';
}

/** The action, with a rejection said by PressLost and the state left as it was. Next's own signals pass through. */
export function keepPage<State, Form>(action: (previous: State, form: Form) => Promise<State>) {
    return async (previous: State, form: Form): Promise<State> => {
        say(null);
        try {
            return await action(previous, form);
        } catch (error) {
            unstable_rethrow(error);
            say(await reasonFor(error));
            return previous;
        }
    };
}

/** keepPage() for a `<form action>`: the plain action in the server's HTML, whose form still posts without JavaScript, then the kept one. */
export function useKeptAction<State, Form>(action: (previous: State, form: Form) => Promise<State>) {
    const ready = useHydrated();
    const kept = useMemo(() => keepPage(action), [action]);
    return ready ? kept : action;
}
