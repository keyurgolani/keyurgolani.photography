import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { notFound } from 'next/navigation';
import { UnrecognizedActionError } from 'next/dist/client/components/unrecognized-action-error';
import { keepPage } from '../keepPage';
import PressLost from '../PressLost';

/** jsdom has no popovers: it never shows one, so its role counts as hidden here. */
const SHOWN = { hidden: true };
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

    it('offers Sign in, in a new tab, when the session ended', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response('Unauthorized', { status: 401 })));
        render(<PressLost />);
        await press(refused);
        expect(screen.getByRole('alert', SHOWN)).toHaveTextContent("You're signed out, so that wasn't saved.");
        const link = screen.getByRole('link', { name: /^Sign in/, ...SHOWN });
        expect(link).toHaveAttribute('href', '/curation/login');
        expect(link).toHaveAttribute('target', '_blank');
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
