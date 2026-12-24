import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useWhenBackOnline } from '../onlineStatus';

it('asks again when the connection returns, even when the same event renders the component first', () => {
  const [first, second] = [vi.fn(), vi.fn()];
  let render = () => {};
  // Before the hook's own listener, as useOnline's can be. A browser runs what it renders before the next listener.
  const before = () => render();
  window.addEventListener('online', before);
  const { rerender } = renderHook(({ again }) => useWhenBackOnline(true, again), { initialProps: { again: first } });
  render = () => rerender({ again: second });
  window.dispatchEvent(new Event('online'));
  window.removeEventListener('online', before);
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledOnce();
});
