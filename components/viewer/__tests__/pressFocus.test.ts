import { fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { focusAfterPress, watchPresses } from '../pressFocus';

describe('focus moved by a press', () => {
    let stop: () => void;
    let button: HTMLButtonElement;
    beforeEach(() => {
        stop = watchPresses();
        button = document.body.appendChild(document.createElement('button'));
    });
    afterEach(() => {
        stop();
        document.body.innerHTML = '';
        vi.restoreAllMocks();
    });

    it('asks for no ring after a pointer, and lets go first of focus that already shows one', () => {
        const focus = vi.spyOn(button, 'focus');
        const blur = vi.spyOn(button, 'blur');
        const ring = vi.spyOn(button, 'matches').mockReturnValue(true);
        fireEvent.pointerDown(document.body);
        focusAfterPress(button, { preventScroll: true });
        expect(focus).toHaveBeenLastCalledWith({ preventScroll: true, focusVisible: false });
        expect(blur).not.toHaveBeenCalled();
        focusAfterPress(button);
        expect(blur).toHaveBeenCalledTimes(1);
        expect(document.activeElement).toBe(button);
        ring.mockReturnValue(false);
        focusAfterPress(button);
        expect(blur).toHaveBeenCalledTimes(1);
    });

    it('leaves a key\'s to the browser, which keeps its ring', () => {
        const focus = vi.spyOn(button, 'focus');
        fireEvent.pointerDown(document.body);
        fireEvent.keyDown(document.body, { key: 'Enter' });
        focusAfterPress(button, { preventScroll: true });
        expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
    });
});
