import { createElement } from 'react';
import { act, fireEvent, screen } from '@testing-library/react';
import type { InboxActionState, InboxDetail, SeriesOption } from '@/lib/curation/inbox-view';
import type ItemActions from '../ItemActions';

export const sent: { action: string; form: FormData }[] = [];

/** Every item action, answering that it's done, with its form kept in `sent`. */
export function doneActions() {
    const make = (action: string) => async (_previous: InboxActionState, form: FormData) => {
        sent.push({ action, form });
        return { status: 'done', action, eventId: String(form.get('eventId')), message: 'Done.', serial: sent.length };
    };
    return Object.fromEntries(['approve', 'edit', 'defer', 'dismiss', 'retry', 'reopen', 'confirm', 'bind', 'archive', 'restore', 'release', 'resolve', 'leaveOut', 'listAgain'].map((name) => [`${name}Item`, make(name)]));
}

export const EVT = `evt_${'1'.padStart(24, '0')}`;
export const P = (n: number) => `ph_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const SERIES = [
    { id: 'ser_kutch', label: 'Kutch', visibility: 'published', members: [{ photoId: P(9), shortId: 'ph_9' }] },
    { id: 'ser_monsoon', label: 'Monsoon', visibility: 'draft', members: [] },
] as unknown as SeriesOption[];
export const CAN = { approve: true, edit: true, defer: true, dismiss: true, retry: false, reopen: false, confirm: false, bind: false, archive: false };

export const detail = (overrides: Partial<InboxDetail> = {}) =>
    ({
        id: EVT, version: 3, type: 'new', status: 'open', group: 'judgment', title: 'Uncurated photograph', photoId: P(9), shortId: 'ph_9', sourcePath: 'trips/harbor-1.jpg',
        suggestions: { series: null, placement: null }, edits: null, placed: null, lastApprovedSeries: null, decisions: [], linkedFiles: [], suggestedFiles: [], arrivalPaths: [], restores: null, release: false,
        references: [], replacement: null, primaryUnavailable: null, confirmUnavailable: null, can: CAN,
        ...overrides,
    }) as unknown as InboxDetail;

/** The item's forms, as the page shows them. `Actions` is ItemActions, imported once the test has mocked its actions. */
export const itemOf = (Actions: typeof ItemActions) => (overrides: Partial<InboxDetail> = {}) => {
    const shown = detail(overrides);
    return createElement(Actions, { key: shown.id, detail: shown, order: [EVT], open: [], activeRevisionId: null, series: SERIES, seriesProblem: null });
};
export const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })));

export function freshPage() {
    sent.length = 0;
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    window.scrollTo = (() => undefined) as typeof window.scrollTo;
}
