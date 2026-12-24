import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import OnePress from '../OnePress';

const heard = vi.fn();

function press(name: string, at: number, { x = 100, ...init }: MouseEventInit & { x?: number } = {}) {
  const target = screen.getByText(name);
  const event = createEvent.click(target, { detail: 1, clientX: x, clientY: 100, ...init });
  Object.defineProperty(event, 'timeStamp', { value: at });
  fireEvent(target, event);
}

describe('OnePress', () => {
  beforeEach(() => {
    heard.mockClear();
    render(
      <div
        onClickCapture={(event) => {
          event.preventDefault();
          heard((event.target as Element).textContent);
        }}
      >
        <a href="/work/a">Series</a>
        <a href="/work/a/photo/ph_1">Photograph</a>
        <button data-viewer-close="">Close</button>
        <button>Show more</button>
        <a href="https://example.com/">Elsewhere</a>
        <OnePress />
      </div>,
    );
  });
  const names = () => heard.mock.calls.map(([name]) => name as string);

  it.each(['Series', 'Close'])('stops the second half of a double press on %s from pressing what came under it', (first) => {
    press(first, 1000);
    press('Photograph', 1180);
    expect(names()).toEqual([first]);
    press('Photograph', 1500);
    expect(names()).toEqual([first, 'Photograph']);
  });

  it('asks for a link once', () => {
    press('Series', 1000);
    press('Series', 1100);
    expect(names()).toEqual(['Series']);
  });

  it('lets a second press farther away, and a keyboard press, through', () => {
    press('Series', 1000);
    press('Photograph', 1200, { x: 200 });
    press('Close', 1300, { x: 200, detail: 0 });
    expect(names()).toEqual(['Series', 'Photograph', 'Close']);
  });

  it('holds nothing back after a press that changes nothing here', () => {
    press('Show more', 1000);
    press('Photograph', 1100);
    press('Elsewhere', 2000);
    press('Photograph', 2100);
    expect(names()).toEqual(['Show more', 'Photograph', 'Elsewhere', 'Photograph']);
  });
});
