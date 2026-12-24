import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FreshOnReturn from '../FreshOnReturn';

const refresh = vi.fn();
const router = { refresh };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const SHOWN = `rev_${'a'.repeat(64)}`;
const NEXT = `rev_${'b'.repeat(64)}`;
let served: string | null;
const ask = vi.fn(async () => new Response(null, { headers: served === null ? {} : { 'X-Catalog-Revision': served } }));

beforeEach(() => {
    served = SHOWN;
    vi.stubGlobal('fetch', ask);
    document.body.innerHTML = `<main data-catalog-revision="${SHOWN}"></main>`;
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    refresh.mockClear();
    ask.mockClear();
    document.body.innerHTML = '';
});

const show = (persisted: boolean) => act(async () => {
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }));
});

describe('a page the browser kept while the visitor was on another site', () => {
    it('asks nothing on a first load, and on a return asks which revision is live', async () => {
        render(<FreshOnReturn />);
        await show(false);
        expect(ask).not.toHaveBeenCalled();
        await show(true);
        expect(ask).toHaveBeenCalledExactlyOnceWith('/api/ready', { cache: 'no-store' });
        // The same revision: a refresh would move Home to another photograph.
        expect(refresh).not.toHaveBeenCalled();
    });

    it('takes the new content once another revision is live', async () => {
        served = NEXT;
        render(<FreshOnReturn />);
        await show(true);
        expect(refresh).toHaveBeenCalledOnce();
    });

    it('stays as it was left offline, or while nothing is served', async () => {
        render(<FreshOnReturn />);
        ask.mockRejectedValueOnce(new TypeError('offline'));
        await show(true);
        served = null;
        await show(true);
        expect(refresh).not.toHaveBeenCalled();
    });

    it('asks too when Back loaded the stored page instead of the kept one', async () => {
        served = NEXT;
        vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type: 'back_forward' } as unknown as PerformanceEntry]);
        await act(async () => void render(<FreshOnReturn />));
        expect(refresh).toHaveBeenCalledOnce();
    });

    it('takes a theme chosen meanwhile, as from another tab', async () => {
        const told = vi.fn();
        window.addEventListener('storage', told);
        render(<FreshOnReturn />);
        await show(true);
        expect(told).toHaveBeenCalledOnce();
        expect((told.mock.calls[0][0] as StorageEvent).key).toBe('theme');
        window.removeEventListener('storage', told);
    });

    it('stops listening when it goes', async () => {
        render(<FreshOnReturn />).unmount();
        await show(true);
        expect(ask).not.toHaveBeenCalled();
    });
});
