import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const HERE = '/work/harbor';
/** The browser's history, as much of it as BackTravel reads. */
const navigation = Object.assign(new EventTarget(), { currentEntry: { key: 'work' } });
const router = vi.fn();
let intercept = vi.fn();
let BackTravel: typeof import('../BackTravel').default;
const removals: (() => void)[] = [];

/** Work, left at 900 by a press, then the series, at the top. */
function openSeries() {
    window.history.replaceState({}, '', '/work');
    const page = render(<><a href={HERE}>Harbor</a><BackTravel /></>);
    window.scrollY = 900;
    const link = page.getByRole('link');
    link.addEventListener('click', (event) => event.preventDefault());
    link.click();
    page.unmount();
    navigation.currentEntry = { key: 'series' };
    window.history.replaceState({}, '', HERE);
    window.scrollY = 0;
    return render(<BackTravel />);
}
function traverse(more: Record<string, unknown> = {}, url = '/work', key = 'work') {
    navigation.dispatchEvent(
        Object.assign(new Event('navigate'), {
            navigationType: 'traverse',
            canIntercept: true,
            hasUAVisualTransition: false,
            destination: { url: new URL(url, window.location.href).href, key, sameDocument: true },
            intercept,
            ...more,
        }),
    );
}
const pop = (more: Record<string, unknown> = {}) => window.dispatchEvent(Object.assign(new PopStateEvent('popstate', { state: { from: 'browser' } }), more));

describe('BackTravel', () => {
    beforeEach(async () => {
        vi.useFakeTimers();
        vi.resetModules();
        // Its listeners stay for the whole visit, so each test takes its own away.
        for (const target of [window, document, navigation]) {
            const add = target.addEventListener.bind(target);
            vi.spyOn(target, 'addEventListener').mockImplementation((type: string, listener: unknown, options?: unknown) => {
                add(type, listener as EventListener, options as boolean);
                removals.push(() => target.removeEventListener(type, listener as EventListener, options as boolean));
            });
        }
        navigation.currentEntry = { key: 'work' };
        vi.stubGlobal('navigation', navigation);
        Object.assign(document, { startViewTransition: () => undefined });
        window.scrollTo = vi.fn() as typeof window.scrollTo;
        intercept = vi.fn();
        router.mockReset();
        BackTravel = (await import('../BackTravel')).default;
    });
    afterEach(() => {
        removals.splice(0).forEach((remove) => remove());
        Reflect.deleteProperty(document, 'startViewTransition');
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        vi.useRealTimers();
        window.scrollY = 0;
    });

    it('on Back to Work, holds the browser’s scroll, tells the router outside the browser’s own event, and lands where Work was left', async () => {
        const series = openSeries();
        window.addEventListener('popstate', router);
        removals.push(() => window.removeEventListener('popstate', router));
        traverse();
        expect(intercept).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ scroll: 'manual', focusReset: 'manual' }));
        const landed = vi.fn();
        intercept.mock.calls[0][0].handler().then(landed);
        pop();
        expect(router).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(router).toHaveBeenCalledOnce();
        expect(router.mock.calls[0][0].state).toEqual({ from: 'browser' });
        series.unmount();
        render(<BackTravel />);
        expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 900, behavior: 'instant' });
        await vi.advanceTimersByTimeAsync(0);
        expect(landed).toHaveBeenCalled();
    });

    it.each([
        ['the browser draws its own swipe', { hasUAVisualTransition: true }, '/work', 'work'],
        ['the browser can’t say whether it does', { hasUAVisualTransition: undefined }, '/work', 'work'],
        ['the page wasn’t left in this visit', {}, '/work', 'unknown'],
        ['it goes to a photograph', {}, `${HERE}/photo/ph_1`, 'work'],
        ['it goes Home', {}, '/', 'work'],
        ['a link was pressed', { navigationType: 'push' }, '/work', 'work'],
    ])('leaves it all to the browser and the router when %s', (_, more, url, key) => {
        openSeries();
        window.addEventListener('popstate', router);
        removals.push(() => window.removeEventListener('popstate', router));
        traverse(more, url, key);
        pop();
        expect(intercept).not.toHaveBeenCalled();
        expect(router).toHaveBeenCalledOnce();
    });

    it('leaves it to them with less motion asked for, and with no view transitions', () => {
        openSeries();
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        traverse();
        vi.stubGlobal('matchMedia', () => ({ matches: false }));
        Reflect.deleteProperty(document, 'startViewTransition');
        traverse();
        expect(intercept).not.toHaveBeenCalled();
    });

    it('passes on at once an event the browser says it has animated, and drops a Back that another has overtaken', () => {
        openSeries();
        window.addEventListener('popstate', router);
        removals.push(() => window.removeEventListener('popstate', router));
        traverse();
        pop({ hasUAVisualTransition: true });
        expect(router).toHaveBeenCalledOnce();
        traverse();
        pop();
        traverse();
        pop();
        vi.advanceTimersByTime(1);
        expect(router).toHaveBeenCalledTimes(2);
    });

    it('undoes, on the page still here, the scroll a browser puts back all the same', () => {
        openSeries();
        Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 9000 });
        window.scrollY = 40;
        traverse();
        window.scrollY = 900;
        window.dispatchEvent(new Event('scroll'));
        expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 40, behavior: 'instant' });
        Reflect.deleteProperty(document.documentElement, 'scrollHeight');
    });
});
