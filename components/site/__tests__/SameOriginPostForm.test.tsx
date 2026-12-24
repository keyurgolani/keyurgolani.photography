import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { framedBy } from '../framedBy';
import SameOriginPostForm from '../SameOriginPostForm';

afterEach(() => {
  vi.unstubAllGlobals();
});

async function failOnce(alertBeforeButton: boolean) {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network down')));
  const { container } = render(
    <SameOriginPostForm action="/api/curation/login" submitLabel="Sign in" alertBeforeButton={alertBeforeButton}>
      <input aria-label="Passphrase" name="passphrase" defaultValue="x" />
      <p data-testid="refusal">That didn&apos;t sign you in.</p>
    </SameOriginPostForm>,
  );
  const button = screen.getByRole('button', { name: 'Sign in' });
  await vi.waitFor(() => expect(button).toBeEnabled());
  fireEvent.submit(container.querySelector('form')!);
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent("That didn't go through. Reload the page and try again.");
  return { alert, button, refusal: screen.getByTestId('refusal') };
}

describe('SameOriginPostForm', () => {
  it('marks the form settled once the button is enabled, so its first enable never fades', async () => {
    const { container } = render(<SameOriginPostForm action="/api/curation/login" submitLabel="Sign in" />);
    const button = screen.getByRole('button', { name: 'Sign in' });
    await vi.waitFor(() => expect(button).toBeEnabled());
    expect(container.querySelector('form')).toHaveAttribute('data-settled', 'true');
  });

  it('keeps the button focusable while the post is on its way, says it is unavailable, and posts once', async () => {
    let answer: (response: Response) => void = () => undefined;
    const fetch = vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)));
    vi.stubGlobal('fetch', fetch);
    const { container } = render(<SameOriginPostForm action="/api/curation/login" submitLabel="Sign in" pendingLabel="Signing in…" />);
    const button = screen.getByRole('button', { name: 'Sign in' });
    await vi.waitFor(() => expect(button).toBeEnabled());
    button.focus();
    const form = container.querySelector('form')!;
    fireEvent.submit(form);
    // aria-disabled, not disabled: a focused button that turns disabled drops focus to the page's body.
    await vi.waitFor(() => expect(button).toHaveAttribute('aria-disabled', 'true'));
    expect(button).toBeEnabled();
    expect(button).toHaveFocus();
    expect(button).toHaveTextContent('Signing in…');
    expect(form).toHaveAttribute('aria-busy', 'true');
    fireEvent.submit(form);
    expect(fetch).toHaveBeenCalledTimes(1);
    answer(new Response(null, { status: 500 }));
    await vi.waitFor(() => expect(button).not.toHaveAttribute('aria-disabled'));
  });

  it('runs onDone only when the post went through', async () => {
    const onDone = vi.fn();
    const { container } = render(<SameOriginPostForm action="/api/curation/logout" submitLabel="Sign out" onDone={onDone} />);
    const button = screen.getByRole('button', { name: 'Sign out' });
    await vi.waitFor(() => expect(button).toBeEnabled());
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ redirected: false }));
    fireEvent.submit(container.querySelector('form')!);
    await screen.findByRole('alert');
    expect(onDone).not.toHaveBeenCalled();
    // The same page's fragment, so jsdom follows the answer without loading anything.
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ redirected: true, url: `${window.location.href}#signed-out` }));
    fireEvent.submit(container.querySelector('form')!);
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  });

  it("puts the line that says a post didn't go through under the fields, ahead of the button, when asked", async () => {
    const { alert, button, refusal } = await failOnce(true);
    // After the server's refusal and the field, before the button: one home for every refusal.
    expect(refusal.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(alert.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps that line after the button otherwise, as Sign out has it', async () => {
    const { alert, button } = await failOnce(false);
    expect(button.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('posts nothing when asked first and told no', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const { container } = render(<SameOriginPostForm action="/api/curation/logout" submitLabel="Sign out" confirm={() => false} />);
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled());
    fireEvent.submit(container.querySelector('form')!);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("takes the page around it with it only in a frame of this site's own", () => {
    const at = (origin: string, top?: unknown) => ({ location: { origin }, top }) as unknown as Window;
    const own = at('http://127.0.0.1:3001');
    expect(framedBy(window)).toBeNull();
    expect(framedBy(at('http://127.0.0.1:3001', own))).toBe(own);
    expect(framedBy(at('http://127.0.0.1:3001', at('https://elsewhere.example')))).toBeNull();
    // A browser throws on reading another site's location.
    const barred = Object.defineProperty({}, 'location', { get: () => { throw new DOMException('Blocked', 'SecurityError'); } });
    expect(framedBy(at('http://127.0.0.1:3001', barred))).toBeNull();
  });
});
