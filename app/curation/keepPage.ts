import { useMemo } from 'react';
import { unstable_isUnrecognizedActionError, unstable_rethrow } from 'next/navigation';
import { useHydrated } from './inbox/useHydrated';
import { SIGNED_OUT_ANSWER } from '@/lib/curation/auth/answers';
import type { BulkResult } from '@/lib/curation/inbox-view';
import { fetchInboxSummary } from '@/lib/curation/inbox-watch';
import type { Answer } from '@/lib/curation/publish-facts';

/**
 * A press whose answer never came: the phone lost its signal, the sign-in ended, or a new version was deployed while
 * the page was open. The server action rejects then, and left alone the rejection takes the whole screen down to the
 * site's "Something went wrong". Instead the page stays as it was, and PressLost, under every curator header, says so.
 */
export type Lost = 'unreachable' | 'signed-out' | 'signed-out-since' | 'updated';

/** Its detail is a Lost, or null once another press starts. */
export const PRESS_LOST_EVENT = 'curation-press-lost';

const say = (lost: Lost | null) => window.dispatchEvent(new CustomEvent(PRESS_LOST_EVENT, { detail: lost }));

/** Whether the session is live now, by the Inbox's own check, which reads and never renews it. */
export const isSignedIn = async () => (await fetchInboxSummary(null, null)).kind === 'summary';

async function reasonFor(error: unknown): Promise<Lost> {
    if (unstable_isUnrecognizedActionError(error)) return 'updated';
    // The proxy's own refusal, whose words Next passes on: the press got no further, so nothing was saved.
    if (error instanceof Error && error.message === SIGNED_OUT_ANSWER) return 'signed-out';
    // Any other error doesn't say why, so the Inbox's own check is asked: it answers signed out as such. That's the
    // session now, which can have ended after the press was saved and its answer lost.
    return (await fetchInboxSummary(null, null)).kind === 'signed-out' ? 'signed-out-since' : 'unreachable';
}

/**
 * The records a press that got no answer was about, each at the version its page showed. It may have been saved, and
 * then the next press from that version is refused as out of date, which mustn't read as someone else's change.
 */
const unanswered = new Set<string>();

/** What a refused press says then, in place of "changed since the page loaded, so nothing was written". */
export const EARLIER_PRESS = 'Your earlier press, the one that got no answer, may have been saved. This one wrote nothing.';

/** What one row of a bulk action says then. */
export const EARLIER_ROW = `${EARLIER_PRESS} Open it to see.`;

/** Whether a press on this record, from this version of it, got no answer. */
export const pressUnanswered = (id: string, version: number) => unanswered.has(`${id}:${version}`);

/** The records a form changes, as its fields name them. A bulk form's rows are written that way already. */
function recordsOf(form: unknown): string[] {
    if (!(form instanceof FormData)) return [];
    if (!form.has('version')) return form.getAll('items').map(String);
    // Work order and Featured name a series, but the record they change, and its version, are the site's.
    const site = form.get('op') === 'work-order' || form.get('op') === 'featured';
    const id = site ? 'site' : (form.get('eventId') ?? form.get('seriesId') ?? form.get('id') ?? form.get('photoId'));
    return [`${id}:${form.get('version')}`];
}

/** The answer, with a refusal that an earlier press of the owner's own may have caused said as that. */
function afterUnanswered<State>(state: State, records: string[]): State {
    if (typeof state !== 'object' || state === null || !records.some((record) => unanswered.has(record))) return state;
    const { status, results, answer } = state as { status?: string; results?: BulkResult[]; answer?: Answer | null };
    if (status === 'stale') return { ...state, message: `${EARLIER_PRESS} Refresh to see it.` };
    if (answer?.kind === 'fix-refused' && answer.moved) return { ...state, answer: { ...answer, text: EARLIER_PRESS } };
    if (!results) return state;
    const mine = (id: string) => records.some((record) => record.startsWith(`${id}:`) && unanswered.has(record));
    return { ...state, results: results.map((result) => (result.status === 'stale' && mine(result.eventId) ? { ...result, message: EARLIER_ROW } : result)) };
}

/** The action, with a rejection said by PressLost and the state left as it was. Next's own signals pass through. */
export function keepPage<State, Form>(action: (previous: State, form: Form) => Promise<State>) {
    return async (previous: State, form: Form): Promise<State> => {
        say(null);
        try {
            return afterUnanswered(await action(previous, form), recordsOf(form));
        } catch (error) {
            unstable_rethrow(error);
            const lost = await reasonFor(error);
            if (lost === 'unreachable' || lost === 'signed-out-since') for (const record of recordsOf(form)) unanswered.add(record);
            say(lost);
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
