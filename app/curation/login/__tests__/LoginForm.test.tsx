import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LoginForm from '../LoginForm';

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
const around = vi.hoisted(() => ({ window: null as unknown }));
vi.mock('@/components/site/framedBy', () => ({ framedBy: () => around.window }));

// The sign-in form's own part: what it shows and says. What a passphrase is checked against, counted and locked by is
// the server's (lib/curation/auth), and e2e/curator-login.spec.ts holds the two together. Test values only.

const posted = vi.fn(() => new Promise<Response>(() => undefined));
const field = () => screen.getByLabelText<HTMLInputElement>('Passphrase');
const signIn = () => screen.getByRole('button', { name: 'Sign in' });
const ready = () => waitFor(() => expect(signIn()).toBeEnabled());

beforeEach(() => void vi.stubGlobal('fetch', posted));
afterEach(() => {
  posted.mockClear();
  around.window = null;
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

  it('shows what is typed only while asked to, keeps it, and hides it again before it is sent', async () => {
    const { container } = render(<LoginForm failed={false} refusal={null} />);
    await ready();
    expect(field()).toHaveAttribute('type', 'password');
    fireEvent.input(field(), { target: { value: 'typed here' } });
    field().focus();
    const show = screen.getByRole('button', { name: 'Show' });
    expect(show).toHaveAccessibleDescription('Passphrase');
    expect(show).toHaveAttribute('type', 'button');
    // The press leaves the focus, and a phone's keyboard, with the field.
    expect(fireEvent.mouseDown(show)).toBe(false);
    fireEvent.click(show);
    expect(field()).toHaveAttribute('type', 'text');
    expect(field()).toHaveValue('typed here');
    for (const [name, value] of [['spellcheck', 'false'], ['autocapitalize', 'none'], ['autocorrect', 'off'], ['autocomplete', 'current-password']]) expect(field()).toHaveAttribute(name, value);
    // The page keeps no copy of it: not in its markup, and not in the tab's storage.
    expect(container.innerHTML).not.toContain('typed here');
    expect(sessionStorage).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(field()).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    fireEvent.click(signIn());
    expect(field()).toHaveAttribute('type', 'password');
    expect(posted).toHaveBeenCalledTimes(1);
  });

  it('during the lock sends nothing, takes no typing and says when it ends, then opens again by itself', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 24, 14, 20, 30));
    render(<LoginForm failed={false} describedBy="curator-login-notice" refusal={null} lockedFor={12 * 60_000} />);
    const line = () => screen.getByRole('alert');
    // 14:32:31 by this screen's clock, so by 14:33.
    const until = new Date(2026, 11, 24, 14, 33).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    expect(line()).toHaveTextContent(`Sign-in is paused until ${until}, after five wrong passphrases.`);
    expect(field()).toHaveAccessibleDescription(/^Sign-in is paused/);
    expect(field()).toHaveAttribute('readonly');
    expect(field()).not.toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Show' })).toBeNull();
    // Unavailable but focusable, as while a post is on its way.
    expect(signIn()).toHaveAttribute('aria-disabled', 'true');
    expect(signIn()).toBeEnabled();
    fireEvent.click(signIn());
    fireEvent.submit(field().form!);
    expect(posted).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(12 * 60_000));
    expect(signIn()).toHaveAttribute('aria-disabled', 'true');
    act(() => void vi.advanceTimersByTime(1000));
    expect(signIn()).not.toHaveAttribute('aria-disabled');
    expect(field()).not.toHaveAttribute('readonly');
    expect(line()).toHaveTextContent("You can sign in again now. If those five wrong tries weren't yours, someone else can reach the curator.");
    fireEvent.input(field(), { target: { value: 'typed here' } });
    fireEvent.click(signIn());
    expect(posted).toHaveBeenCalledTimes(1);
  });

  it("in a preview's frame, stays there after a wrong passphrase, emptied and focused, and the page around it stays too", async () => {
    const location = { pathname: '/curation/preview/rev_1', search: '', assign: vi.fn(), reload: vi.fn(), replace: vi.fn() };
    around.window = { location };
    const answer = (path: string) => posted.mockResolvedValueOnce({ redirected: true, url: `${window.location.origin}${path}` } as Response);
    render(<LoginForm failed={false} refusal={null} />);
    await ready();
    answer('/curation/login?failed=1');
    fireEvent.input(field(), { target: { value: 'typed here' } });
    fireEvent.click(signIn());
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/curation/login?failed=1'));
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(field()).toHaveValue('');
    expect(field()).toHaveFocus();
    expect(location.assign).not.toHaveBeenCalled();
    expect(location.replace).not.toHaveBeenCalled();
    await ready();
    answer('/curation');
    fireEvent.input(field(), { target: { value: 'typed again' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(location.replace).toHaveBeenCalledWith('/curation/preview/rev_1'));
    // A reload would have Firefox open the frame at the sign-in again, which it refuses to frame.
    expect(location.reload).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledTimes(1);
  });

  it('opens again as a phone that was put away comes back, whose timers stood still', () => {
    vi.useFakeTimers();
    render(<LoginForm failed={false} refusal={null} lockedFor={60_000} />);
    vi.setSystemTime(Date.now() + 61_000);
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(signIn()).not.toHaveAttribute('aria-disabled');
  });
});
