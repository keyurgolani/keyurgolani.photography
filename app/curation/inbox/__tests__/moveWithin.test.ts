import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { moveOn, navigation, takeArrival } from '../journey';

const evt = (n: number) => `evt_${String(n).padStart(24, '0')}`;
const arrival = (to: string | null) => ({ to, from: evt(1), fromName: 'a.jpg', message: 'Approved.' });

describe('opening the next item (fc-17)', () => {
    const load = vi.spyOn(navigation, 'replace').mockImplementation(() => undefined);
    beforeEach(() => {
        load.mockClear();
        window.sessionStorage.clear();
    });
    afterEach(() => void (navigation.within = null));

    it('stays in the page while the Inbox is there to do it, and carries the answer along', () => {
        const within = vi.fn();
        navigation.within = within;
        moveOn(arrival(evt(2)));
        expect(within).toHaveBeenCalledExactlyOnceWith(`/curation/inbox?item=${evt(2)}#item`);
        expect(load).not.toHaveBeenCalled();
        expect(takeArrival(evt(2))).toMatchObject({ message: 'Approved.' });
    });

    it('loads the page for the empty inbox, and wherever the page can’t do it', () => {
        moveOn(arrival(evt(2)));
        expect(load).toHaveBeenLastCalledWith(`/curation/inbox?item=${evt(2)}#item`);
        navigation.within = vi.fn();
        moveOn(arrival(null));
        expect(navigation.within).not.toHaveBeenCalled();
        expect(load).toHaveBeenLastCalledWith('/curation/inbox');
    });
});
