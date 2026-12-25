import { useSyncExternalStore } from 'react';
import { createSeries } from '../series/actions';
import { keepPage } from '../keepPage';
import { forgetDraft, INBOX_SERIES_KEY as KEY, rememberDraft, rememberedDraft } from './journey';
import type { MadeSeries } from '@/lib/curation/inbox-view';
import { IDLE_SERIES, NOTHING_PUBLIC, type SeriesActionState } from '@/lib/curation/series-view';

/**
 * New series… in the Inbox's lists of series: a press that approves into it, or saves it, makes the draft series first,
 * by New series' own action, then goes on with that series in the form. Two writes, so the first can stand without the
 * second: the series made is offered, and chosen, from then on (useMadeSeries()), and the answer says so.
 */

/** What the lists send for it, which no series' ID is. */
export const NEW_SERIES = 'new';
/** The title's field, in both forms. The action never sees it. */
export const NEW_SERIES_TITLE = 'newSeriesTitle';

const create = keepPage(createSeries);
type Refused = Exclude<SeriesActionState, { status: 'idle' }>;
type First = { made: MadeSeries | null } | { refused: Refused } | { lost: true };

let latest: MadeSeries | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
};

/** The series the last press here made, or null: once it's made, whatever became of the rest of that press. */
export const useMadeSeries = () => useSyncExternalStore(subscribe, () => latest, () => null);

/** From getRandomValues, which a page not on https has too, unlike randomUUID. */
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');

/** Makes the series `form` asks for and puts it in the form's place, or answers why not, and then nothing else is sent. */
export async function makeSeriesFirst(form: FormData): Promise<First> {
    const title = form.get(NEW_SERIES_TITLE);
    form.delete(NEW_SERIES_TITLE);
    if (form.get('series') !== NEW_SERIES) return { made: null };
    // The same key until a series is made, kept before it's sent, so a press after a lost answer never makes a second one.
    const key = rememberedDraft(KEY, 'pressed')?.key ?? newKey();
    rememberDraft(KEY, 'pressed', { key });
    const asked = new FormData();
    asked.set('base', String(form.get('base')));
    asked.set('title', typeof title === 'string' ? title : '');
    asked.set('key', key);
    const state = await create(IDLE_SERIES, asked);
    if (state.status === 'idle') return { lost: true };
    if (state.status !== 'done' || state.seriesId === null) return { refused: state };
    forgetDraft(KEY);
    latest = { id: state.seriesId, title: state.title ?? 'The new series', said: state.message.replace(` ${NOTHING_PUBLIC}`, '') };
    for (const listener of listeners) listener();
    form.set('series', latest.id);
    return { made: latest };
}

/** What an answer says when the series was made and the rest of the press didn't go through. */
export const madeOnly = (made: MadeSeries, what: string, message: string) => `${made.said} It's chosen in the list now, but ${what} didn't finish. ${message}`;

/** Whether a title typed for a new series is one the list has already. */
export const alreadyThere = (title: string, series: readonly { label: string }[]): boolean => {
    const key = title.trim().toLocaleLowerCase('en');
    return key !== '' && series.some((option) => option.label.trim().toLocaleLowerCase('en') === key);
};
