import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { notFound } from 'next/navigation';
import { UnrecognizedActionError } from 'next/dist/client/components/unrecognized-action-error';
import { keepPage } from '../keepPage';
import styles from '../curator.module.css';
import PressLost from '../PressLost';
import { SIGNED_OUT_ANSWER } from '@/lib/curation/auth/answers';

/** jsdom has no popovers: it never shows one, so its role counts as hidden here. */
const SHOWN = { hidden: true };
/** What the summary route answers a signed-in page. */
const SUMMARY = { state: 'ready', readAt: '2026-12-23T10:00:00.000Z', cursor: 0, arrived: null, needsJudgment: 0, waiting: 0, placed: 0, unplaced: 0, total: 0, unreadable: 0, watcher: { state: 'running' }, item: null };
const refused = async () => {
    throw new Error('An unexpected response was received from the server.');
};
const press = (action: (previous: string, form: null) => Promise<string>) => act(async () => expect(await keepPage(action)('as it was', null)).toBe('as it was'));

afterEach(() => vi.unstubAllGlobals());

describe('a press that got no answer', () => {
    it('keeps the page, and says the connection is why when the curator is out of reach', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
        render(<PressLost />);
        expect(screen.queryByRole('alert', SHOWN)).toBeNull();
        await press(refused);
        // Not "nothing was saved": only the answer may have been lost.
        expect(screen.getByRole('alert', SHOWN)).toHaveTextContent(/can't be reached, so that may not have been saved.*press the button again/);
        // The next press takes it away.
        await act(async () => expect(await keepPage(async () => 'answered')('as it was', null)).toBe('answered'));
        expect(screen.queryByRole('alert', SHOWN)).toBeNull();
    });

    it("stands on a phone's action bar while that is in sight, and otherwise at the top", async () => {
        vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
        const place = async (bar: { top: number; width: number } | null) => {
            const { unmount } = render(
                <>
                    {bar ? <div className={styles.reviewActions} ref={(element) => void (element && (element.getBoundingClientRect = () => bar as DOMRect))} /> : null}
                    <PressLost />
                </>,
            );
            await press(refused);
            const { top, bottom } = screen.getByRole('alert', SHOWN).style;
            unmount();
            return [top, bottom];
        };
        vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(390);
        const high = window.innerHeight;
        expect(await place({ top: high - 68, width: 390 })).toEqual(['auto', '80px']);
        // Scrolled past, not there yet, a wide screen's, which is its panel's width, or none on the page.
        for (const bar of [{ top: -200, width: 390 }, { top: high + 40, width: 390 }, { top: high - 68, width: 320 }, null]) expect(await place(bar)).toEqual(['', '']);
        vi.restoreAllMocks();
    });

    it('offers Sign in, in a new tab, when the server turned the press away', async () => {
        const fetched = vi.fn();
        vi.stubGlobal('fetch', fetched);
        render(<PressLost />);
        await press(async () => {
            throw new Error(SIGNED_OUT_ANSWER);
        });
        expect(screen.getByRole('alert', SHOWN)).toHaveTextContent("You're signed out, so that wasn't saved.");
        expect(fetched).not.toHaveBeenCalled();
        const link = screen.getByRole('link', { name: /^Sign in/, ...SHOWN });
        expect(link).toHaveAttribute('href', '/curation/login');
        expect(link).toHaveAttribute('target', '_blank');
    });

    it("doesn't say nothing was saved when only the answer was lost, and the session ended after", async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response('Unauthorized', { status: 401 })));
        render(<PressLost />);
        await press(refused);
        expect(screen.getByRole('alert', SHOWN)).toHaveTextContent("You're signed out, and what you pressed may have been saved before that.");
        expect(screen.getByRole('alert', SHOWN)).not.toHaveTextContent("wasn't saved");
        expect(screen.getByRole('link', { name: /^Sign in/, ...SHOWN })).toHaveAttribute('href', '/curation/login');
    });

    it('says so once you have signed in again in another tab, and not before', async () => {
        let status = 401;
        vi.stubGlobal('fetch', vi.fn(async () => (status === 200 ? new Response(JSON.stringify(SUMMARY)) : new Response('Unauthorized', { status }))));
        render(<PressLost />);
        await press(async () => {
            throw new Error(SIGNED_OUT_ANSWER);
        });
        const back = () => act(async () => void window.dispatchEvent(new Event('focus')));
        await back();
        expect(screen.getByRole('alert', SHOWN)).toHaveTextContent("You're signed out");
        status = 200;
        await back();
        expect(screen.getByRole('alert', SHOWN)).toHaveTextContent("You're signed in again. This page is as you left it. Press the button again.");
        expect(screen.queryByRole('link', SHOWN)).toBeNull();
        // Out again later: the next lost press says that, not this.
        status = 401;
        await press(refused);
        expect(screen.getByRole('alert', SHOWN)).toHaveTextContent("You're signed out, and what you pressed may have been saved");
        status = 200;
        await back();
        expect(screen.getByRole('alert', SHOWN)).toHaveTextContent('if your press was saved, the answer will say so');
    });

    it('offers Refresh when the curator was updated since the page opened', async () => {
        render(<PressLost />);
        await press(async () => {
            throw new UnrecognizedActionError('Server Action "x" was not found on the server.');
        });
        expect(screen.getByRole('alert', SHOWN)).toHaveTextContent('The curator was updated while this page was open');
        expect(screen.getByRole('button', { name: 'Refresh', ...SHOWN })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Close', ...SHOWN }));
        expect(screen.queryByRole('alert', SHOWN)).toBeNull();
    });

    it("lets Next's own signals through", async () => {
        await expect(keepPage(async (): Promise<string> => notFound())('as it was', null)).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK|NEXT_NOT_FOUND/);
    });
});

describe('the press after one that got no answer', () => {
    const lose = <State,>(state: State, fields: Record<string, string>) => {
        vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
        return keepPage<State, FormData>(refused)(state, formOf(fields));
    };
    const formOf = (fields: Record<string, string>) => {
        const form = new FormData();
        for (const [name, value] of Object.entries(fields)) form.set(name, value);
        return form;
    };
    const stale = { status: 'stale', message: 'This changed since the page loaded, so nothing was written.' };
    const answers = <State,>(state: State, fields: Record<string, string>) => keepPage<State, FormData>(async () => state)(state, formOf(fields));

    it.each([
        ['an item', { eventId: 'evt_a', version: '3' }],
        ['a series, from any of its sections', { op: 'move', seriesId: 'ser_a', photoId: 'ph_a', version: '3' }],
        ['Work order, whichever series is moved', { op: 'work-order', seriesId: 'ser_b', version: '3' }],
    ])("says a stale answer may be the earlier press's, for %s", async (_, fields) => {
        expect(await answers(stale, fields)).toBe(stale);
        await lose(stale, fields);
        expect(await answers(stale, fields)).toMatchObject({ status: 'stale', message: expect.stringMatching(/^Your earlier press.*may have been saved.*This one wrote nothing/) });
        // From a newer version of it, or another record, the change is someone else's.
        expect(await answers(stale, { ...fields, version: '4' })).toBe(stale);
        expect(await answers(stale, { eventId: 'evt_other', version: '3' })).toBe(stale);
        // Any other answer is as it was.
        const done = { status: 'done', message: 'Saved.' };
        expect(await answers(done, fields)).toBe(done);
    });

    it('knows Work order from the series it moves', async () => {
        await lose(stale, { op: 'featured', version: '8' });
        expect(await answers(stale, { op: 'work-order', seriesId: 'ser_c', version: '8' })).not.toBe(stale);
        expect(await answers(stale, { op: 'move', seriesId: 'ser_c', version: '8' })).toBe(stale);
    });

    it("says it for a bulk action's own rows, and for Publish's review fixes", async () => {
        await lose(stale, { items: 'evt_b:2' });
        const bulk = { status: 'refused', results: [{ eventId: 'evt_b', ...stale }, { eventId: 'evt_c', ...stale }] };
        const { results } = await answers(bulk, { items: 'evt_b:2' });
        expect(results[0].message).toMatch(/^Your earlier press/);
        expect(results[1]).toBe(bulk.results[1]);
        await lose(stale, { kind: 'photo', id: 'ph_b', version: '5' });
        const moved = { answer: { kind: 'fix-refused', rowId: 'chg', text: 'The order changed since the page loaded.', moved: true } };
        expect((await answers(moved, { photoId: 'ph_b', version: '5' })).answer.text).toMatch(/^Your earlier press/);
        const inbox = { answer: { kind: 'fix-refused', rowId: 'chg', text: 'Decide it in the Inbox first.' } };
        expect(await answers(inbox, { photoId: 'ph_b', version: '5' })).toBe(inbox);
    });

    it('stays with someone else when the server turned the first press away', async () => {
        await keepPage<typeof stale, FormData>(async () => {
            throw new Error(SIGNED_OUT_ANSWER);
        })(stale, formOf({ eventId: 'evt_d', version: '1' }));
        expect(await answers(stale, { eventId: 'evt_d', version: '1' })).toBe(stale);
    });
});
