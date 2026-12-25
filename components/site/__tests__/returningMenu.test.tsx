import { act, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useReturningMenu } from '../returningMenu';

const HEIGHT = 56;

function Menu({ on = true }: { on?: boolean }) {
  const nav = useRef<HTMLElement>(null);
  const { place, room } = useReturningMenu(nav, on);
  return (
    <>
      <nav ref={nav} data-place={place ?? 'top'}>
        <a href="/work">Work</a>
        <div data-testid="end" />
      </nav>
      <div data-testid="room">{room}</div>
      <a href="/photo">A photograph</a>
    </>
  );
}

const place = () => screen.getByRole('navigation').dataset.place;
type Hand = 'touchstart' | 'wheel' | 'pointerdown' | null;
/** Scrolls there as a finger does, or as `hand` does, in steps, each read in its own frame. Null is a page that moves on its own. */
const scrollTo = async (to: number, step = 20, hand: Hand = 'touchstart') => {
  if (hand) window.dispatchEvent(new Event(hand));
  while (window.scrollY !== to) {
    const left = to - window.scrollY;
    await jumpTo(window.scrollY + Math.sign(left) * Math.min(step, Math.abs(left)));
  }
};
const jumpTo = (to: number) =>
  act(async () => {
    vi.stubGlobal('scrollY', to);
    window.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(20);
  });
const at = (element: HTMLElement, top: number) =>
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({ top, bottom: top + 40, height: 40 } as DOMRect);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout'] });
  vi.stubGlobal('scrollY', 0);
  vi.stubGlobal('innerHeight', 800);
  vi.stubGlobal('visualViewport', Object.assign(new EventTarget(), { scale: 1 }));
  vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(5000);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(HEIGHT);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the returning menu', () => {
  it('goes with the page, comes on scrolling up, goes on scrolling on, and is in its own place at the top', async () => {
    render(<Menu />);
    await scrollTo(40);
    expect(place()).toBe('top');
    await scrollTo(1000);
    expect(place()).toBe('ready');
    await scrollTo(980);
    expect(place(), 'a finger settling').toBe('ready');
    await scrollTo(940);
    expect(place()).toBe('back');
    await scrollTo(1000);
    expect(place()).toBe('away');
    await scrollTo(20);
    expect(place()).toBe('back');
    await scrollTo(0);
    expect(place()).toBe('top');
  });

  it('says the room it leaves, as it was in its own place', async () => {
    render(<Menu />);
    const box = at(screen.getByRole('navigation'), 0);
    await scrollTo(1000);
    expect(screen.getByTestId('room')).toHaveTextContent('40');
    box.mockReturnValue({ top: -56, bottom: 0, height: 56 } as DOMRect);
    await scrollTo(900);
    expect(place()).toBe('back');
    expect(screen.getByTestId('room')).toHaveTextContent('40');
  });

  it('is for the pages that ask', async () => {
    render(<Menu on={false} />);
    await scrollTo(1000);
    await scrollTo(700);
    expect(place()).toBe('top');
  });

  it.each(['wheel', 'pointerdown'] as const)('takes more than a notch of a wheel to come, or as much of a trackpad or the scrollbar (%s)', async (hand) => {
    render(<Menu />);
    await scrollTo(1000, 20, hand);
    await scrollTo(880, 120, hand);
    expect(place(), 'one notch').toBe('ready');
    await scrollTo(760, 120, hand);
    expect(place(), 'a second').toBe('back');
    await scrollTo(880, 120, hand);
    expect(place()).toBe('away');
    for (let drift = 0; drift < 4; drift++) {
      await scrollTo(840, 8, hand);
      await scrollTo(880, 8, hand);
    }
    expect(place(), 'a trackpad under a resting hand').toBe('away');
  });

  it('never comes for a page that moves on its own, or by a key, a link or a narrower window', async () => {
    render(<Menu />);
    await scrollTo(3000, 20, null);
    await scrollTo(2800, 20, null);
    expect(place(), 'before any hand').toBe('ready');
    const others: [string, () => void][] = [
      ['a key', () => window.dispatchEvent(new Event('keydown'))],
      ['a link', () => window.dispatchEvent(new Event('click'))],
      ['a narrower window', () => {
        vi.stubGlobal('innerWidth', window.innerWidth - 100);
        window.dispatchEvent(new Event('resize'));
      }],
    ];
    for (const [name, move] of others) {
      await scrollTo(3000, 20, 'wheel');
      move();
      await scrollTo(2700, 20, null);
      expect(place(), name).toBe('ready');
      // What it moved isn't added to the visitor's own next scroll.
      await scrollTo(2620, 20, 'wheel');
      expect(place(), name).toBe('ready');
    }
    await scrollTo(2500, 20, 'wheel');
    expect(place()).toBe('back');
    window.dispatchEvent(new Event('keydown'));
    await scrollTo(2460, 20, null);
    expect(place(), 'and a key takes it off').toBe('away');
  });

  it("isn't put off by a phone's own bars, which change the height alone", async () => {
    render(<Menu />);
    await scrollTo(1000);
    vi.stubGlobal('innerHeight', 740);
    window.dispatchEvent(new Event('resize'));
    await scrollTo(940, 20, null);
    expect(place()).toBe('back');
  });

  it('stays off while a photograph is open over the page, and as it closes', async () => {
    render(<Menu />);
    await scrollTo(1000, 20, 'wheel');
    const photograph = document.body.appendChild(document.createElement('dialog'));
    photograph.setAttribute('open', '');
    await scrollTo(700, 20, 'wheel');
    expect(place()).toBe('ready');
    photograph.remove();
    await scrollTo(500, 20, null);
    expect(place()).toBe('ready');
    await scrollTo(300, 20, 'wheel');
    expect(place()).toBe('back');
  });

  it("takes neither a page put elsewhere nor the spring back at the page's foot for a scroll up", async () => {
    render(<Menu />);
    await scrollTo(3000);
    await jumpTo(1200);
    expect(place()).toBe('ready');
    // 800 px of screen on 5000 of page: the foot is at 4200, and a phone lets it be pulled past.
    await scrollTo(4280);
    await scrollTo(4200);
    expect(place()).toBe('ready');
    await scrollTo(4160);
    expect(place()).toBe('back');
  });

  it('stays at the top where large text gives it a second row, and comes once it has one again', async () => {
    render(<Menu />);
    const [start, end] = [at(screen.getByRole('link', { name: 'Work' }), 0), at(screen.getByTestId('end'), 40)];
    start.mockReturnValue({ top: 0, bottom: 40, height: 40 } as DOMRect);
    await scrollTo(1000);
    await scrollTo(900);
    expect(place()).toBe('top');
    end.mockReturnValue({ top: 0, bottom: 40, height: 40 } as DOMRect);
    await scrollTo(1000);
    await scrollTo(900);
    expect(place()).toBe('back');
  });

  it('stays off a pinched page, and goes when one is pinched', async () => {
    render(<Menu />);
    await scrollTo(1000);
    await scrollTo(900);
    expect(place()).toBe('back');
    Object.assign(window.visualViewport!, { scale: 2 });
    await act(async () => {
      window.visualViewport!.dispatchEvent(new Event('resize'));
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(place()).toBe('away');
    await scrollTo(800);
    expect(place()).toBe('away');
  });

  it("never covers what holds the keyboard's focus, and comes for focus of its own", async () => {
    render(<Menu />);
    await scrollTo(1000);
    const photograph = screen.getByRole('link', { name: 'A photograph' });
    vi.spyOn(photograph, 'matches').mockReturnValue(true);
    act(() => photograph.focus());
    const box = at(photograph, 30);
    await scrollTo(900);
    expect(place()).toBe('ready');
    box.mockReturnValue({ top: 200, bottom: 240, height: 40 } as DOMRect);
    await scrollTo(860);
    expect(place()).toBe('back');
    box.mockReturnValue({ top: 30, bottom: 70, height: 40 } as DOMRect);
    await scrollTo(840);
    expect(place()).toBe('away');
    const nav = screen.getByRole('navigation');
    const held = vi.spyOn(nav, 'querySelector').mockImplementation((selector) => (selector === ':focus-visible' && nav.contains(document.activeElement) ? document.activeElement : null));
    act(() => screen.getByRole('link', { name: 'Work' }).focus());
    expect(place()).toBe('back');
    await scrollTo(900);
    expect(place(), 'held while the keyboard is in it').toBe('back');
    held.mockReturnValue(null);
    await scrollTo(920);
    expect(place()).toBe('away');
  });
});
