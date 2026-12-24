import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import KeepOnTurn from '../KeepOnTurn';

/** Each photograph's top on the screen; every one is 200 px tall, on a screen of 800. */
const tops: Record<string, number> = {};
const back = vi.fn();

const setWidth = (value: number) => Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value });
const resize = () => {
  window.dispatchEvent(new Event('resize'));
  vi.advanceTimersByTime(100);
};
const scroll = () => {
  window.dispatchEvent(new Event('scroll'));
  vi.advanceTimersByTime(200);
};

describe('KeepOnTurn', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    back.mockClear();
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 3000 });
    setWidth(390);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const top = tops[this.id] ?? 0;
      return { top, bottom: top + 200, height: 200 } as DOMRect;
    });
    Element.prototype.scrollIntoView = function (this: Element) {
      back(this.id);
    };
    Object.assign(tops, { 'photo-1': 0, 'photo-2': 310, 'photo-3': 620 });
    render(
      <>
        <a id="photo-1" href="/1" />
        <a id="photo-2" href="/2" />
        <a id="photo-3" href="/3" />
        <KeepOnTurn />
      </>,
    );
    scroll();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('brings the photograph in the middle back when a new width takes it off the screen', () => {
    setWidth(844);
    tops['photo-2'] = 1500;
    resize();
    expect(back).toHaveBeenCalledWith('photo-2');
  });

  it('leaves the page alone while the middle of that photograph shows, and when only the height changes', () => {
    setWidth(844);
    tops['photo-2'] = 700;
    resize();
    tops['photo-2'] = 1500;
    resize();
    expect(back).not.toHaveBeenCalled();
  });

  it("keeps the same photograph for the turn back, whatever the turn's own scroll shows, and the visitor's next one after that", () => {
    setWidth(844);
    resize();
    Object.assign(tops, { 'photo-2': 700, 'photo-3': 300 });
    scroll();
    setWidth(390);
    tops['photo-2'] = -900;
    resize();
    expect(back).toHaveBeenLastCalledWith('photo-2');
    vi.advanceTimersByTime(600);
    scroll();
    setWidth(844);
    tops['photo-3'] = -900;
    resize();
    expect(back).toHaveBeenLastCalledWith('photo-3');
  });
});
