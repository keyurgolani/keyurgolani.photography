import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The popover's styles stand in as a component that hands its onReady to the test, so the test decides when they land.
const styles = vi.hoisted(() => ({ ready: null as null | (() => void), mounted: 0 }));
vi.mock('../ThemeMenuPopoverStyles', () => ({
  default: function PopoverStyles({ onReady }: { onReady: () => void }) {
    styles.mounted++;
    styles.ready = onReady;
    return null;
  },
}));

const setChoice = vi.hoisted(() => vi.fn());
vi.mock('../ThemeContext', () => ({
  useThemeChoice: () => ({ choice: 'system', theme: 'dark', setChoice }),
}));

import ThemeMenu from '../ThemeMenu';

const button = () => screen.getByRole('button', { name: /^Theme:/ });
const radio = (name: RegExp) => screen.getByRole('radio', { name, hidden: true });
const nextTask = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

let showPopover: ReturnType<typeof vi.fn>;

beforeEach(() => {
  styles.ready = null;
  styles.mounted = 0;
  setChoice.mockClear();
  showPopover = vi.fn();
  // jsdom has no popover API.
  Object.defineProperty(HTMLElement.prototype, 'showPopover', { value: showPopover, configurable: true });
});

afterEach(() => {
  delete (HTMLElement.prototype as { showPopover?: unknown }).showPopover;
});

describe('ThemeMenu', () => {
  it('renders every name and both "now" notes on the server, for CSS to pick from before React runs', () => {
    const html = renderToString(<ThemeMenu />);
    for (const name of ['System', 'Light', 'Bright', 'Dark', 'Black']) expect(html).toContain(`>${name}</span>`);
    expect(html).toContain('data-now="light"');
    expect(html).toContain('data-now="dark"');
    expect(html).toContain('data-theme-control=""');
    // No popovertarget until the styles are in, so the popover never opens unstyled.
    expect(html).not.toContain('popovertarget');
  });

  it('has a tooltip for the pointer that a screen reader never hears', () => {
    render(<ThemeMenu />);
    expect(screen.getByTitle('Theme')).toHaveAttribute('aria-hidden', 'true');
    expect(button()).not.toHaveAccessibleDescription();
  });

  it('holds a press made before the styles land, marked busy, and opens the menu once they do (R2-P3-3)', async () => {
    render(<ThemeMenu />);
    expect(button()).not.toHaveAttribute('popovertarget');
    // The press is the page's alone: the browser's own part of it would close the menu if the styles landed mid-press.
    expect(fireEvent.click(button())).toBe(false);
    expect(button()).toHaveAttribute('aria-busy', 'true');
    // The styles' module loads lazily, after the press.
    await waitFor(() => expect(styles.ready).not.toBeNull());
    expect(showPopover).not.toHaveBeenCalled();
    await act(async () => styles.ready!());
    expect(showPopover).toHaveBeenCalledTimes(1);
    expect(button()).not.toHaveAttribute('aria-busy');
    expect(button()).toHaveAttribute('popovertarget');
  });

  it("spends a finger's tap beside the open menu on closing it, and lets a mouse's click through", () => {
    const followed = vi.fn((event: React.MouseEvent) => event.preventDefault());
    render(
      <>
        <ThemeMenu />
        <a href="/work" onClick={followed}>
          Cover
        </a>
      </>,
    );
    const cover = screen.getByRole('link', { name: 'Cover' });
    const menu = document.querySelector<HTMLElement>('[popover]')!;
    let open = true;
    // jsdom has no :popover-open.
    vi.spyOn(menu, 'matches').mockImplementation((selector) => selector === ':popover-open' && open);
    const press = (pointerType: string, target: HTMLElement = cover) => fireEvent(target, Object.assign(new Event('pointerdown', { bubbles: true }), { pointerType }));

    press('touch');
    // The browser's own light dismiss comes before the click.
    open = false;
    fireEvent.click(cover);
    expect(followed).not.toHaveBeenCalled();
    // The next tap, with the menu closed, follows the link.
    press('touch');
    fireEvent.click(cover);
    expect(followed).toHaveBeenCalledTimes(1);

    open = true;
    press('mouse');
    fireEvent.click(cover);
    expect(followed).toHaveBeenCalledTimes(2);
    // A press that turned into a scroll leaves the next click alone.
    press('touch');
    fireEvent(cover, new Event('pointercancel', { bubbles: true }));
    fireEvent.click(cover);
    expect(followed).toHaveBeenCalledTimes(3);
    // A tap inside the menu is the menu's.
    press('touch', menu);
    fireEvent.click(radio(/^Light/));
    expect(setChoice).toHaveBeenLastCalledWith('light', { animate: false });
  });

  it('loads the styles when the pointer or focus reaches the button, and opens natively once they are in', async () => {
    render(<ThemeMenu />);
    fireEvent.focus(button());
    expect(styles.mounted).toBeGreaterThan(0);
    await act(async () => styles.ready!());
    expect(button()).toHaveAttribute('popovertarget');
    fireEvent.click(button());
    // The native popovertarget opens it; nothing waits, so nothing is marked busy.
    expect(button()).not.toHaveAttribute('aria-busy');
    expect(showPopover).not.toHaveBeenCalled();
  });

  it('closes when focus moves on past it, and not within it or to nowhere', () => {
    const hidePopover = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'hidePopover', { value: hidePopover, configurable: true });
    render(
      <>
        <ThemeMenu />
        <a href="/work">Next</a>
      </>,
    );
    const next = screen.getByRole('link', { name: 'Next' });
    fireEvent.blur(button(), { relatedTarget: radio(/^System/) });
    fireEvent.blur(radio(/^System/), { relatedTarget: button() });
    fireEvent.blur(radio(/^System/), { relatedTarget: null });
    expect(hidePopover).not.toHaveBeenCalled();
    fireEvent.blur(radio(/^System/), { relatedTarget: next });
    expect(hidePopover).toHaveBeenCalledTimes(1);
    fireEvent.blur(button(), { relatedTarget: next });
    expect(hidePopover).toHaveBeenCalledTimes(2);
    delete (HTMLElement.prototype as { hidePopover?: unknown }).hidePopover;
  });

  it('closes once its button has scrolled out of view, and not before', () => {
    const hidePopover = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'hidePopover', { value: hidePopover, configurable: true });
    let see: (isIntersecting: boolean) => void = () => undefined;
    const observe = vi.fn();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
          see = (isIntersecting) => callback([{ isIntersecting }]);
        }
        observe = observe;
        disconnect = vi.fn();
      },
    );
    render(<ThemeMenu />);
    expect(observe).toHaveBeenCalledWith(button());
    see(true);
    expect(hidePopover).not.toHaveBeenCalled();
    see(false);
    expect(hidePopover).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
    delete (HTMLElement.prototype as { hidePopover?: unknown }).hidePopover;
  });

  it("crossfades a pointer's choice and not a keyboard's (P3-12)", async () => {
    render(<ThemeMenu />);
    const group = screen.getByRole('group', { name: 'Theme', hidden: true });
    fireEvent.pointerDown(group);
    fireEvent.click(radio(/^Light/));
    expect(setChoice).toHaveBeenLastCalledWith('light', { animate: true });
    fireEvent.pointerUp(window);
    await nextTask();
    // An arrow key changes the radio with no press.
    fireEvent.click(radio(/^Bright/));
    expect(setChoice).toHaveBeenLastCalledWith('bright', { animate: false });
  });

  it('leaves no listener behind once a press is over (D6)', async () => {
    render(<ThemeMenu />);
    // From here on, so the menu's own standing listeners aren't counted.
    const add = vi.spyOn(window, 'addEventListener');
    const group = screen.getByRole('group', { name: 'Theme', hidden: true });
    fireEvent.pointerDown(group);
    const signals = add.mock.calls.filter(([type]) => type === 'pointerup' || type === 'pointercancel').map(([, , options]) => (options as AddEventListenerOptions).signal);
    expect(signals).toHaveLength(2);
    fireEvent.pointerUp(window);
    expect(signals.every((signal) => signal?.aborted)).toBe(true);
    add.mockRestore();
  });

  it("takes an arrow key on the open menu's button to the checked choice, and leaves the key alone while it's closed", () => {
    render(<ThemeMenu />);
    let open = false;
    const menu = document.querySelector<HTMLElement>('[popover]')!;
    // jsdom has no :popover-open.
    vi.spyOn(menu, 'matches').mockImplementation((selector) => selector === ':popover-open' && open);
    act(() => button().focus());
    // fireEvent returns false when the key's own action, a scroll, was stopped.
    expect(fireEvent.keyDown(button(), { key: 'ArrowDown' })).toBe(true);
    expect(button()).toHaveFocus();
    open = true;
    expect(fireEvent.keyDown(button(), { key: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(button(), { key: 'ArrowLeft', altKey: true }), "the browser's Back").toBe(true);
    expect(button()).toHaveFocus();
    expect(fireEvent.keyDown(button(), { key: 'ArrowDown' })).toBe(false);
    expect(radio(/^System/)).toHaveFocus();
    expect(setChoice).not.toHaveBeenCalled();
  });

  it('forgets a press that chose nothing, so the next arrow key does not crossfade (L1)', async () => {
    render(<ThemeMenu />);
    const group = screen.getByRole('group', { name: 'Theme', hidden: true });
    // A press on the legend, or a drag off a row: no change.
    fireEvent.pointerDown(group);
    fireEvent.pointerUp(window);
    await nextTask();
    fireEvent.click(radio(/^Dark/));
    expect(setChoice).toHaveBeenLastCalledWith('dark', { animate: false });
  });

  it('takes no route down when the styles fail to load (L8), and asks again on the next press', async () => {
    vi.resetModules();
    let down = true;
    vi.doMock('../ThemeMenuPopoverStyles', () => {
      if (down) throw new Error('chunk failed to load');
      return {
        default: function PopoverStyles({ onReady }: { onReady: () => void }) {
          styles.ready = onReady;
          return null;
        },
      };
    });
    const { default: Menu } = await import('../ThemeMenu');
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(<Menu />);
    fireEvent.click(button());
    expect(button()).not.toHaveAttribute('popovertarget');
    // The press stops waiting once the load has failed, so the button isn't left busy (D5).
    await waitFor(() => expect(button()).not.toHaveAttribute('aria-busy'));
    expect(showPopover).not.toHaveBeenCalled();
    // Still down: this press asks, fails and stops waiting too.
    fireEvent.click(button());
    expect(button()).toHaveAttribute('aria-busy', 'true');
    await waitFor(() => expect(button()).not.toHaveAttribute('aria-busy'));
    // The connection is back: the press opens the menu once the styles are in.
    down = false;
    fireEvent.click(button());
    await waitFor(() => expect(styles.ready).not.toBeNull());
    await act(async () => styles.ready!());
    expect(showPopover).toHaveBeenCalledTimes(1);
    expect(button()).not.toHaveAttribute('aria-busy');
    quiet.mockRestore();
    vi.doUnmock('../ThemeMenuPopoverStyles');
  });
});
