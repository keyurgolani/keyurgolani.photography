import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LoginForm from '../LoginForm';

// The sign-in form's own part: what it shows and says. What a passphrase is checked against, counted and locked by is
// the server's (lib/curation/auth), and e2e/curator-login.spec.ts holds the two together. Test values only.

const posted = vi.fn(() => new Promise<Response>(() => undefined));
const field = () => screen.getByLabelText<HTMLInputElement>('Passphrase');
const signIn = () => screen.getByRole('button', { name: 'Sign in' });
const ready = () => waitFor(() => expect(signIn()).toBeEnabled());

beforeEach(() => void vi.stubGlobal('fetch', posted));
afterEach(() => {
  posted.mockClear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const REFUSED = <p id="curator-login-notice">That didn&apos;t sign you in.</p>;

describe('the sign-in form', () => {
  it('sent empty, says so under the field in place of the browser bubble, and posts nothing', async () => {
    render(<LoginForm failed describedBy="curator-login-notice" refusal={REFUSED} />);
    await ready();
    expect(field()).toHaveAccessibleDescription("That didn't sign you in.");
    signIn().focus();
    // jsdom checks a pressed form as a browser does; false: the bubble was turned away.
    let shown = true;
    field().addEventListener('invalid', (event) => queueMicrotask(() => (shown = !event.defaultPrevented)));
    fireEvent.click(signIn());
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter your passphrase.');
    expect(shown).toBe(false);
    expect(field()).toHaveFocus();
    expect(field()).toHaveAccessibleDescription('Enter your passphrase.');
    expect(screen.queryByText("That didn't sign you in.")).toBeNull();
    expect(posted).not.toHaveBeenCalled();
    fireEvent.input(field(), { target: { value: 'x' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
