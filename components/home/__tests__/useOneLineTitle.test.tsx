import { act, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useOneLineTitle } from '../useOneLineTitle';

function Copy({ title }: { title: string }) {
  const copy = useRef<HTMLDivElement>(null);
  useOneLineTitle(copy, title);
  return (
    <div ref={copy} data-testid="copy">
      <h1 style={{ lineHeight: '60px' }}>{title}</h1>
    </div>
  );
}

describe('useOneLineTitle', () => {
  afterEach(() => vi.restoreAllMocks());

  it("marks the copy while the title takes one line at its own width, and measures again with the window's", () => {
    let height = 60;
    // Measured with the mark on, which is what gives the title its own width.
    const marked: boolean[] = [];
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      marked.push(this.parentElement!.hasAttribute('data-one-line'));
      return height;
    });
    const view = render(<Copy title="Small Wonders" />);
    expect(view.getByTestId('copy')).toHaveAttribute('data-one-line');
    height = 120;
    act(() => void window.dispatchEvent(new Event('resize')));
    expect(view.getByTestId('copy')).not.toHaveAttribute('data-one-line');
    height = 60;
    view.rerender(<Copy title="Coastline" />);
    expect(view.getByTestId('copy')).toHaveAttribute('data-one-line');
    expect(marked.every(Boolean)).toBe(true);
  });
});
