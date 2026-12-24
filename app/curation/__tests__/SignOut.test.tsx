import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SignOut from '../SignOut';
import { NEW_SERIES_KEY, rememberDraft, rememberedDraft } from '../inbox/journey';

const posted = vi.fn(async () => ({ redirected: true, url: `${window.location.href}#signed-out` }));

async function press() {
    render(<SignOut />);
    const button = screen.getByRole('button', { name: 'Sign out' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.submit(button.closest('form')!);
}

beforeEach(() => {
    window.sessionStorage.clear();
    vi.stubGlobal('fetch', posted);
});
afterEach(() => {
    posted.mockClear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('Sign out', () => {
    it('asks before it clears words not saved, and keeps them, still signed in, when told not to', async () => {
        const asked = vi.spyOn(window, 'confirm').mockReturnValue(false);
        rememberDraft('ser_a', 'was', { title: 'Harbor at dusk' });
        await press();
        expect(asked).toHaveBeenCalledWith(expect.stringMatching(/you haven't saved.*Sign out and lose it\?/));
        expect(posted).not.toHaveBeenCalled();
        expect(rememberedDraft('ser_a', 'was')).toEqual({ title: 'Harbor at dusk' });
    });

    it('signs out and clears them when told to', async () => {
        vi.spyOn(window, 'confirm').mockReturnValue(true);
        rememberDraft('ser_a', 'was', { title: 'Harbor at dusk' });
        await press();
        await waitFor(() => expect(rememberedDraft('ser_a', 'was')).toBeNull());
        expect(posted).toHaveBeenCalledTimes(1);
    });

    it("asks nothing when there's nothing to lose", async () => {
        const asked = vi.spyOn(window, 'confirm');
        // What the last Make series was sent as isn't the curator's typing.
        rememberDraft(NEW_SERIES_KEY, 'pressed', { key: 'a' });
        await press();
        await waitFor(() => expect(posted).toHaveBeenCalledTimes(1));
        expect(asked).not.toHaveBeenCalled();
    });
});
