import { act, render } from '@testing-library/react';
import { Profiler, StrictMode, useEffect } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { mediaListenerCounts, setPrefersReducedMotion } from '@/test/matchMedia';
import { setDocumentVisibility } from '@/test/visibility';
import HomeChromeController, { HomeChrome, HomeVignette } from '../HomeChromeController';
import { HOME_CHROME_FADE_MS, HOME_CHROME_FIRST_MS, HOME_CHROME_IDLE_MS, HOME_LOADING_TIMEOUT_MS } from '../homeChromeConfig';
import { HOME_CHROME_STEP_MS } from '../useHomeStep';
import { useHomeChrome, type HomeChromeApi } from '../useHomeChrome';

const IDLE = HOME_CHROME_IDLE_MS;
const FADE = HOME_CHROME_FADE_MS;
/** One animation frame on the fake clock. */
const FRAME = 16;

let api: HomeChromeApi;
let visibilities: string[] = [];

function Probe() {
  const chrome = useHomeChrome();
  api = chrome;
  useEffect(() => {
    visibilities.push(chrome.visibility);
  }, [chrome.visibility]);
  return null;
}

type HomeOptions = { loading?: boolean; onNext?: () => void; onRender?: () => void };

function Home({ loading = false, onNext = () => {}, onRender = () => {} }: HomeOptions) {
  // Profiler's onRender runs once per commit inside it, the controller's included.
  return (
    <StrictMode>
      <Profiler id="home" onRender={onRender}>
        <HomeChromeController initialLoading={loading} initialIntro={loading ? 'loading' : 'settled'} data-testid="home">
          <Probe />
          <div data-testid="photo" />
          <HomeVignette />
          <HomeChrome
            nav={<a href="/gallery">Gallery</a>}
            sequence={
              <button type="button" onClick={onNext}>
                Next
              </button>
            }
          />
        </HomeChromeController>
      </Profiler>
    </StrictMode>
  );
}

/**
 * Settled Home with a photograph on screen, unless `photo` is false or it's loading, once the chrome it comes back with
 * has receded. `fresh` leaves it as it mounts.
 */
function renderHome({ photo = true, fresh = false, ...options }: HomeOptions & { photo?: boolean; fresh?: boolean } = {}) {
  const onNext = vi.fn();
  const view = render(<Home onNext={onNext} {...options} />);
  if (photo && !options.loading) {
    act(() => api.reportPhoto('shown'));
    if (!fresh) recede();
  }
  const main = view.container.querySelector('main')!;
  return {
    ...view,
    onNext,
    main,
    photo: view.getByTestId('photo'),
    chrome: view.container.querySelector<HTMLElement>('[data-home-chrome]')!,
    next: view.getByRole('button', { name: 'Next' }),
    link: view.getByRole('link', { name: 'Gallery' }),
  };
}

const main = () => document.querySelector('main')!;
const state = () => main().dataset.interfaceState;
const holds = () => main().dataset.chromeHolds;

const advance = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

let lastX = 0;
/**
 * A mouse that moved a pixel: a move at its last point, then one a pixel on, since a move only counts from a
 * position the document saw. With `clientX` in the init, the one move it describes.
 */
function move(init: PointerEventInit = {}) {
  const dispatch = (clientX: number) =>
    main().dispatchEvent(
      new PointerEvent('pointermove', { pointerType: 'mouse', pointerId: 1, isPrimary: true, clientX, clientY: 300, movementX: 1, bubbles: true, ...init }),
    );
  act(() => {
    if (init.clientX !== undefined) {
      dispatch(init.clientX);
      return;
    }
    dispatch(lastX);
    lastX += 1;
    dispatch(lastX);
  });
}

function pointer(target: Element, type: string, init: PointerEventInit = {}) {
  const event = new PointerEvent(type, { pointerType: 'touch', pointerId: 7, isPrimary: true, bubbles: true, cancelable: true, ...init });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

/** A click as a pointer ends it, `detail` 1 with its pointerId, or as assistive technology sends it with `detail` 0. */
function click(target: Element, init: PointerEventInit = { detail: 1, pointerId: 7 }) {
  const event = new PointerEvent('click', { bubbles: true, cancelable: true, ...init });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

function key(type: 'keydown' | 'keyup', name: string, target: Element = document.activeElement ?? document.body) {
  const event = new KeyboardEvent(type, { key: name, bubbles: true, cancelable: true });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

/** A revealed chrome that has gone back to immersive with no hold. */
function recede() {
  // React commits between the two, as a browser does, and that commit arms the fade.
  advance(IDLE);
  advance(FADE);
  expect(state()).toBe('immersive');
}

/** What `:focus-visible` reports for the focused element, as a browser decides it. */
let focusVisible: boolean | 'throws' = true;

describe('HomeChromeController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    visibilities = [];
    focusVisible = true;
    const matches = Element.prototype.matches;
    vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector: string) {
      if (selector !== ':focus-visible') return matches.call(this, selector);
      if (focusVisible === 'throws') throw new SyntaxError(`'${selector}' is not a valid selector`);
      return focusVisible && document.activeElement === this;
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('renders Home as an immersive main with its state and extra data attributes, and the chrome in region order', () => {
    const { main, chrome } = renderHome();
    expect(main).toHaveAttribute('data-interface-state', 'immersive');
    expect(main).toHaveAttribute('data-chrome-holds', '');
    expect(main).toHaveAttribute('data-home-loading', 'false');
    expect(main).toHaveAttribute('data-home-intro', 'settled');
    expect(main).toHaveAttribute('data-testid', 'home');
    expect([...chrome.children].map((region) => region.getAttribute('data-chrome-region'))).toEqual(['nav', 'story', 'sequence']);
    expect(document.querySelector('[data-home-vignette]')).toHaveAttribute('aria-hidden', 'true');
    // Receded controls stay in the document, named and focusable.
    expect(chrome.querySelector('[aria-hidden], [inert]')).toBeNull();
  });

  describe('the pointer', () => {
    it('50 mouse moves render Home once, for the reveal, and the chrome recedes a full idle after the last', () => {
      const onRender = vi.fn();
      renderHome({ onRender });
      onRender.mockClear();

      for (let i = 0; i < 50; i += 1) {
        if (i > 0) advance(10);
        move();
      }
      expect(state()).toBe('interactive');
      expect(onRender).toHaveBeenCalledTimes(1);

      advance(IDLE - 1);
      expect(state()).toBe('interactive');
      advance(1);
      expect(state()).toBe('receding');
      advance(FADE - 1);
      expect(state()).toBe('receding');
      advance(1);
      expect(state()).toBe('immersive');
    });

    it('the fade runs on its own timer, so one jump past the idle and the fade ends immersive', () => {
      renderHome();
      move();
      advance(IDLE + FADE);
      expect(state()).toBe('immersive');
    });

    it('the API object only changes on a transition', () => {
      renderHome();
      move();
      const shown = api;
      move();
      advance(IDLE - 1);
      expect(api).toBe(shown);
    });

    it('a move with no movement changes nothing, and one at a new position counts', () => {
      renderHome();
      move({ movementX: 0, movementY: 0, clientX: 50, clientY: 50 });
      expect(state()).toBe('immersive');
      move({ movementX: 0, movementY: 0, clientX: 50, clientY: 50 });
      expect(state()).toBe('immersive');
      move({ movementX: 0, movementY: 0, clientX: 51, clientY: 50 });
      expect(state()).toBe('interactive');
    });

    // Chromium measures movementX/Y from the last position it recorded, which can be a mouse move it never
    // dispatched, so a resting mouse's first move, and later ones, can report movement they didn't make.
    it('reported movement with no new position changes nothing, the first move included', () => {
      renderHome();
      move({ movementX: 640, movementY: 400, clientX: 640, clientY: 400 });
      expect(state()).toBe('immersive');
      move({ movementX: 0, movementY: 0, clientX: 640, clientY: 400 });
      expect(state()).toBe('immersive');
      move({ movementX: 3, movementY: -2, clientX: 640, clientY: 400 });
      expect(state()).toBe('immersive');
      move({ movementX: 0, movementY: 0, clientX: 641, clientY: 400 });
      expect(state()).toBe('interactive');
    });

    it('a pen move reveals and a touch move does not', () => {
      renderHome();
      move({ pointerType: 'touch' });
      expect(state()).toBe('immersive');
      move({ pointerType: 'pen' });
      expect(state()).toBe('interactive');
    });

    it('a move during the fade brings the chrome back for a full idle', () => {
      renderHome();
      move();
      advance(IDLE);
      expect(state()).toBe('receding');
      move();
      expect(state()).toBe('interactive');
      advance(IDLE - 1);
      expect(state()).toBe('interactive');
    });

    it('a wheel on Home and a scroll inside the chrome reveal it', () => {
      const { main, chrome } = renderHome();
      act(() => {
        main.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 40 }));
      });
      expect(state()).toBe('interactive');
      recede();
      act(() => {
        chrome.dispatchEvent(new Event('scroll'));
      });
      expect(state()).toBe('interactive');
    });
  });

  describe('the keyboard', () => {
    it('any key but a lone modifier, or an arrow that steps, reveals the chrome', () => {
      renderHome();
      for (const modifier of ['Shift', 'Control', 'Alt', 'Meta']) key('keydown', modifier, document.body);
      expect(state()).toBe('immersive');
      key('keydown', 'ArrowDown', document.body);
      expect(state()).toBe('interactive');
    });

    it('a lone modifier still re-checks focus, since the browser may now show the ring', () => {
      focusVisible = false;
      const { next } = renderHome();
      act(() => next.focus());
      recede();
      focusVisible = true;
      key('keydown', 'Shift', next);
      expect(holds()).toBe('keyboard-focus');
      expect(state()).toBe('interactive');
    });

    it('keyboard focus in the chrome holds it up, and focus leaving starts a fresh full idle', () => {
      const { link } = renderHome();
      act(() => link.focus());
      expect(state()).toBe('interactive');
      expect(holds()).toBe('keyboard-focus');
      expect(api.isKeyboardHeld).toBe(true);

      advance(IDLE * 3);
      expect(state()).toBe('interactive');

      act(() => link.blur());
      expect(holds()).toBe('');
      expect(api.isKeyboardHeld).toBe(false);
      advance(IDLE - 1);
      expect(state()).toBe('interactive');
      advance(1);
      advance(FADE);
      expect(state()).toBe('immersive');
    });

    it('focus moving between chrome controls keeps the hold', () => {
      const { link, next } = renderHome();
      act(() => link.focus());
      act(() => next.focus());
      expect(holds()).toBe('keyboard-focus');
    });

    it('pointer focus reveals without holding, so the chrome still recedes', () => {
      focusVisible = false;
      const { next } = renderHome();
      act(() => next.focus());
      expect(state()).toBe('interactive');
      expect(holds()).toBe('');
      recede();
      expect(document.activeElement).toBe(next);
    });

    it('a browser that cannot match :focus-visible counts focus as keyboard focus', () => {
      focusVisible = 'throws';
      const { next } = renderHome();
      act(() => next.focus());
      expect(holds()).toBe('keyboard-focus');
    });

    it('a key re-checks focus, so focus that turns keyboard focus holds', () => {
      focusVisible = false;
      const { next } = renderHome();
      act(() => next.focus());
      expect(holds()).toBe('');
      focusVisible = true;
      key('keydown', 'ArrowDown');
      expect(holds()).toBe('keyboard-focus');
    });

    it('the idle re-checks focus before it recedes the chrome', () => {
      focusVisible = false;
      const { next } = renderHome();
      act(() => next.focus());
      expect(holds()).toBe('');
      focusVisible = true;
      advance(IDLE);
      expect(state()).toBe('interactive');
      expect(holds()).toBe('keyboard-focus');
    });

    for (const name of ['Enter', ' ']) {
      it(`${name === ' ' ? 'Space' : name} on a control left focused by a click reveals without activating it`, () => {
        focusVisible = false;
        const { next, onNext } = renderHome();
        act(() => next.focus());
        recede();

        const press = key('keydown', name, next);
        expect(press.defaultPrevented).toBe(true);
        expect(state()).toBe('interactive');
        // The activation a browser would send anyway is dropped.
        const activation = click(next, { detail: 0 });
        expect(activation.defaultPrevented).toBe(true);
        expect(onNext).not.toHaveBeenCalled();

        key('keyup', name, next);
        advance(FRAME);
        click(next, { detail: 0 });
        expect(onNext).toHaveBeenCalledTimes(1);
      });
    }

    for (const name of ['Enter', ' ']) {
      it(`${name === ' ' ? 'Space' : name} with focus outside the chrome is never held back`, () => {
        renderHome();
        expect(document.activeElement).toBe(document.body);
        const press = key('keydown', name, document.body);
        expect(press.defaultPrevented).toBe(false);
        expect(state()).toBe('interactive');
        // A later activation the browser sends is not dropped either.
        expect(click(document.body, { detail: 0 }).defaultPrevented).toBe(false);
      });
    }

    it('Enter on revealed chrome activates as usual', () => {
      focusVisible = false;
      const { next } = renderHome();
      act(() => next.focus());
      const press = key('keydown', 'Enter', next);
      expect(press.defaultPrevented).toBe(false);
    });
  });

  describe('a step on the clear photograph', () => {
    const step = () => main().dataset.homeStep;
    const swipe = (photo: Element, to: number) => {
      pointer(photo, 'pointerdown', { clientX: 300, clientY: 300 });
      pointer(photo, 'pointerup', { clientX: to, clientY: 300 });
    };

    it('shows the slideshow controls alone for a moment, from each arrow key or swipe', () => {
      const { photo } = renderHome();
      key('keydown', 'ArrowRight', document.body);
      expect([state(), step()]).toEqual(['immersive', 'shown']);
      advance(HOME_CHROME_STEP_MS - 1);
      swipe(photo, 180);
      expect([state(), step()]).toEqual(['immersive', 'shown']);
      // From the last step on.
      advance(HOME_CHROME_STEP_MS - 1);
      expect(step()).toBe('shown');
      advance(1);
      expect(step()).toBe('going');
      advance(FADE);
      expect([state(), step()]).toEqual(['immersive', undefined]);
    });

    it('goes without a fade with reduced motion', () => {
      setPrefersReducedMotion(true);
      renderHome();
      key('keydown', 'ArrowLeft', document.body);
      advance(HOME_CHROME_STEP_MS);
      expect(step()).toBeUndefined();
    });

    it('leaves the rest to wake as ever: a tap, a mouse, any other key, and an arrow with the controls up', () => {
      const { photo } = renderHome();
      const wakes: (() => void)[] = [() => swipe(photo, 303), () => move(), () => key('keydown', 'Escape', document.body)];
      for (const wake of wakes) {
        key('keydown', 'ArrowRight', document.body);
        wake();
        expect([state(), step()]).toEqual(['interactive', 'waking']);
        advance(FADE);
        expect(step()).toBeUndefined();
        key('keydown', 'ArrowRight', document.body);
        expect([state(), step()]).toEqual(['interactive', undefined]);
        recede();
      }
    });

    it('shows everything for an arrow while focus is in the chrome, whose ring has to be seen', () => {
      const { next } = renderHome();
      focusVisible = false;
      act(() => next.focus());
      recede();
      focusVisible = true;
      key('keydown', 'ArrowRight', next);
      expect([state(), step()]).toEqual(['interactive', undefined]);
    });

    it('a control it shows takes a tap', () => {
      const { next, onNext } = renderHome();
      key('keydown', 'ArrowRight', document.body);
      pointer(next, 'pointerdown');
      pointer(next, 'pointerup');
      click(next);
      expect(onNext).toHaveBeenCalledTimes(1);
      expect(state()).toBe('interactive');
    });
  });

  describe('hydration', () => {
    /** Server HTML for Home in the document, with `focus` run on it before React hydrates. */
    function hydrateHome(focus: (container: HTMLElement) => void) {
      const onNext = vi.fn();
      const container = document.createElement('div');
      container.innerHTML = renderToString(<Home onNext={onNext} />);
      document.body.appendChild(container);
      focus(container);
      let root: ReturnType<typeof hydrateRoot> | undefined;
      act(() => {
        root = hydrateRoot(container, <Home onNext={onNext} />);
      });
      // Before any assertion, so a failing test leaves no second Home behind for the next.
      onTestFinished(() => {
        act(() => root?.unmount());
        container.remove();
      });
      act(() => api.reportPhoto('shown'));
      return { next: container.querySelector('button')!, onNext };
    }

    it('keyboard focus a Tab put in the server HTML holds the chrome, so the first Enter after hydration activates', () => {
      const { next, onNext } = hydrateHome((container) => container.querySelector('button')!.focus());
      expect(document.activeElement).toBe(next);
      expect(state()).toBe('interactive');
      expect(holds()).toBe('keyboard-focus');

      const press = key('keydown', 'Enter', next);
      expect(press.defaultPrevented).toBe(false);
      expect(click(next, { detail: 0 }).defaultPrevented).toBe(false);
      expect(onNext).toHaveBeenCalledTimes(1);
    });

    it('pointer focus in the server HTML reveals without holding, so the chrome still recedes', () => {
      focusVisible = false;
      const { next } = hydrateHome((container) => container.querySelector('button')!.focus());
      expect(document.activeElement).toBe(next);
      expect(state()).toBe('interactive');
      expect(holds()).toBe('');
      recede();
    });

    it('focus outside the chrome at hydration holds nothing', () => {
      hydrateHome(() => {});
      expect(holds()).toBe('');
    });
  });

  describe('the first gesture', () => {
    it('a tap on immersive Home only reveals, and its click never activates the control now under it', () => {
      const { main, photo, next, onNext } = renderHome();
      const down = pointer(photo, 'pointerdown');
      expect(down.defaultPrevented).toBe(false);
      // It may yet be a swipe.
      expect(state()).toBe('immersive');
      expect(main).toHaveAttribute('data-reveal-gesture');

      pointer(photo, 'pointerup');
      expect(state()).toBe('interactive');
      expect(main).toHaveAttribute('data-reveal-gesture');
      advance(FRAME);
      expect(main).not.toHaveAttribute('data-reveal-gesture');

      // WebKit can send the click to the control that just appeared under the finger.
      const consumed = click(next);
      expect(consumed.defaultPrevented).toBe(true);
      expect(onNext).not.toHaveBeenCalled();

      // The next, targeted tap goes through.
      pointer(next, 'pointerdown');
      pointer(next, 'pointerup');
      click(next);
      expect(onNext).toHaveBeenCalledTimes(1);
    });

    it('the click guard disarms 500 ms after the gesture ends', () => {
      const { photo, next, onNext } = renderHome();
      pointer(photo, 'pointerdown');
      pointer(photo, 'pointerup');
      advance(499);
      expect(click(next).defaultPrevented).toBe(true);
      recede();

      pointer(photo, 'pointerdown');
      pointer(photo, 'pointerup');
      advance(500);
      click(next);
      expect(onNext).toHaveBeenCalledTimes(1);
    });

    it("takes the reveal tap's click whatever pointer it names, as WebKit names the mouse's", () => {
      const { photo, next, onNext } = renderHome();
      pointer(photo, 'pointerdown', { pointerId: 0 });
      pointer(photo, 'pointerup', { pointerId: 0 });
      expect(click(next, { detail: 1, pointerId: 1, pointerType: 'mouse' }).defaultPrevented).toBe(true);
      expect(onNext).not.toHaveBeenCalled();
    });

    it("a second pointer's press disarms the guard, so its own click goes through", () => {
      const { photo, next, onNext } = renderHome();
      pointer(photo, 'pointerdown');
      pointer(photo, 'pointerup');
      pointer(next, 'pointerdown', { pointerType: 'mouse', pointerId: 1 });
      pointer(next, 'pointerup', { pointerType: 'mouse', pointerId: 1 });
      click(next, { detail: 1, pointerId: 1 });
      expect(onNext).toHaveBeenCalledTimes(1);
    });

    it('a mouse click on immersive Home reveals the same way', () => {
      const { photo, next, onNext } = renderHome();
      pointer(photo, 'pointerdown', { pointerType: 'mouse', pointerId: 1 });
      pointer(photo, 'pointerup', { pointerType: 'mouse', pointerId: 1 });
      // A mouse click has no pointerId in some browsers.
      const event = new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true });
      act(() => {
        next.dispatchEvent(event);
      });
      expect(event.defaultPrevented).toBe(true);
      expect(onNext).not.toHaveBeenCalled();
    });

    it('pointercancel ends the gesture like pointerup', () => {
      const { main, photo, next, onNext } = renderHome();
      pointer(photo, 'pointerdown');
      pointer(photo, 'pointercancel');
      advance(FRAME);
      expect(main).not.toHaveAttribute('data-reveal-gesture');
      advance(500);
      click(next);
      expect(onNext).toHaveBeenCalledTimes(1);
    });

    it('a second finger neither starts a gesture nor ends the first one', () => {
      const { main, photo } = renderHome();
      pointer(photo, 'pointerdown', { pointerId: 8, isPrimary: false });
      expect(state()).toBe('immersive');
      expect(main).not.toHaveAttribute('data-reveal-gesture');

      pointer(photo, 'pointerdown');
      pointer(photo, 'pointerdown', { pointerId: 8, isPrimary: false });
      pointer(photo, 'pointerup', { pointerId: 8, isPrimary: false });
      advance(FRAME);
      expect(main).toHaveAttribute('data-reveal-gesture');
      pointer(photo, 'pointerup');
      advance(FRAME);
      expect(main).not.toHaveAttribute('data-reveal-gesture');
    });

    it('a tap on revealed or fading chrome is never consumed', () => {
      const { next, onNext } = renderHome();
      move();
      pointer(next, 'pointerdown');
      pointer(next, 'pointerup');
      click(next);
      expect(onNext).toHaveBeenCalledTimes(1);

      advance(IDLE);
      expect(state()).toBe('receding');
      pointer(next, 'pointerdown');
      expect(state()).toBe('interactive');
      pointer(next, 'pointerup');
      click(next);
      expect(onNext).toHaveBeenCalledTimes(2);
    });

    it('a pointerdown dispatched on a receded control comes from a script or assistive technology, and passes unconsumed', () => {
      const { main, next, onNext } = renderHome();
      const down = pointer(next, 'pointerdown');
      expect(down.defaultPrevented).toBe(false);
      expect(state()).toBe('interactive');
      expect(main).not.toHaveAttribute('data-reveal-gesture');
      click(next);
      expect(onNext).toHaveBeenCalledTimes(1);
    });

    it('assistive technology activating a receded control works on the first attempt and reveals the chrome', () => {
      const { next, onNext } = renderHome();
      const activation = click(next, { detail: 0 });
      expect(activation.defaultPrevented).toBe(false);
      expect(onNext).toHaveBeenCalledTimes(1);
      expect(state()).toBe('interactive');
    });
  });

  describe('a second tap on the photograph', () => {
    /** The first tap, which only shows the controls, and its click. */
    const reveal = (photo: Element) => {
      pointer(photo, 'pointerdown');
      pointer(photo, 'pointerup');
      click(photo);
      expect(state()).toBe('interactive');
    };

    it('puts the controls away, and its click does not bring them back', () => {
      const { photo, chrome } = renderHome();
      reveal(photo);
      advance(1000);
      // Up, the chrome's own layer covers the photograph.
      pointer(chrome, 'pointerdown');
      expect(state()).toBe('interactive');
      pointer(chrome, 'pointerup');
      expect(state()).toBe('receding');
      advance(FADE);
      click(chrome);
      expect(state()).toBe('immersive');
      reveal(photo);
    });

    it('goes at once with reduced motion', () => {
      setPrefersReducedMotion(true);
      const { photo, chrome } = renderHome();
      reveal(photo);
      pointer(chrome, 'pointerdown');
      pointer(chrome, 'pointerup');
      click(chrome);
      expect(state()).toBe('immersive');
    });

    it('leaves them for a drag, a long press, a mouse, a cancelled touch, a control, and a miss in the navigation', () => {
      const { photo, chrome, next } = renderHome();
      reveal(photo);
      pointer(chrome, 'pointerdown', { clientX: 200 });
      pointer(chrome, 'pointerup', { clientX: 140 });
      expect(state()).toBe('interactive');
      pointer(chrome, 'pointerdown');
      advance(501);
      pointer(chrome, 'pointerup');
      expect(state()).toBe('interactive');
      pointer(chrome, 'pointerdown', { pointerType: 'mouse' });
      pointer(chrome, 'pointerup', { pointerType: 'mouse' });
      expect(state()).toBe('interactive');
      pointer(chrome, 'pointerdown');
      pointer(chrome, 'pointercancel');
      pointer(chrome, 'pointerup');
      expect(state()).toBe('interactive');
      for (const target of [next, chrome.querySelector('[data-chrome-region="nav"]')!]) {
        pointer(target, 'pointerdown');
        pointer(target, 'pointerup');
        expect(state()).toBe('interactive');
      }
    });

    it('leaves them while anything holds them up', () => {
      const { photo, chrome } = renderHome();
      reveal(photo);
      act(() => api.hold('dialog'));
      pointer(chrome, 'pointerdown');
      pointer(chrome, 'pointerup');
      expect(state()).toBe('interactive');
    });
  });

  describe('hover and press', () => {
    it('a mouse resting on a control holds the chrome, moving to another control keeps it, and leaving starts a fresh idle', () => {
      const { next, link, photo } = renderHome();
      move();
      pointer(next, 'pointerover', { pointerType: 'mouse', pointerId: 1 });
      expect(holds()).toBe('hover');
      advance(IDLE * 2);
      expect(state()).toBe('interactive');

      pointer(next, 'pointerout', { pointerType: 'mouse', pointerId: 1, relatedTarget: link });
      expect(holds()).toBe('hover');
      pointer(link, 'pointerout', { pointerType: 'mouse', pointerId: 1, relatedTarget: photo });
      expect(holds()).toBe('');
      advance(IDLE - 1);
      expect(state()).toBe('interactive');
      advance(1);
      expect(state()).toBe('receding');
    });

    it('resting on the photograph or the chrome background does not hold, and neither does touch', () => {
      const { chrome, next } = renderHome();
      move();
      pointer(chrome, 'pointerover', { pointerType: 'mouse', pointerId: 1 });
      pointer(next, 'pointerover', { pointerType: 'touch' });
      expect(holds()).toBe('');
      recede();
    });

    it('a press on a control holds until pointerup, then starts a fresh idle', () => {
      const { next } = renderHome();
      move();
      pointer(next, 'pointerdown');
      expect(holds()).toBe('press');
      advance(IDLE * 2);
      expect(state()).toBe('interactive');
      pointer(next, 'pointerup');
      expect(holds()).toBe('');
      advance(IDLE - 1);
      expect(state()).toBe('interactive');
      advance(1);
      expect(state()).toBe('receding');
    });

    for (const end of ['pointercancel', 'lostpointercapture']) {
      it(`${end} releases the press`, () => {
        const { next } = renderHome();
        move();
        pointer(next, 'pointerdown');
        pointer(next, end);
        expect(holds()).toBe('');
      });
    }

    it('a press outside the controls does not hold', () => {
      const { photo } = renderHome();
      move();
      pointer(photo, 'pointerdown', { pointerType: 'mouse', pointerId: 1 });
      expect(holds()).toBe('');
    });
  });

  describe('a hidden document', () => {
    it('drops hover and press and returns Home to immersive, which stays until the next intent', () => {
      const { next } = renderHome();
      move();
      pointer(next, 'pointerover', { pointerType: 'mouse', pointerId: 1 });
      pointer(next, 'pointerdown', { pointerType: 'mouse', pointerId: 1 });
      expect(holds()).toBe('hover press');

      act(() => setDocumentVisibility('hidden'));
      expect(state()).toBe('immersive');
      expect(holds()).toBe('');
      // The idle is cleared, and the photograph already ended the loading deadline.
      expect(vi.getTimerCount()).toBe(0);

      act(() => setDocumentVisibility('visible'));
      advance(IDLE * 2);
      expect(state()).toBe('immersive');
    });

    it('the open theme menu holds the chrome, so its choices still take a tap, and closing it starts the idle', () => {
      const { chrome } = renderHome();
      const menu = chrome.appendChild(document.createElement('div'));
      const toggle = (newState: string) => act(() => void menu.dispatchEvent(Object.assign(new Event('toggle'), { newState })));
      toggle('open');
      expect(holds()).toBe('menu');
      advance(IDLE * 2);
      expect(state()).toBe('interactive');
      toggle('closed');
      expect(holds()).toBe('');
      advance(IDLE - 1);
      expect(state()).toBe('interactive');
      advance(1);
      expect(state()).toBe('receding');
      menu.remove();
    });

    it('a consumer hold such as a dialog keeps the chrome up across it, and its release starts the idle', () => {
      renderHome();
      act(() => api.hold('dialog'));
      expect(state()).toBe('interactive');
      expect(holds()).toBe('dialog');

      act(() => setDocumentVisibility('hidden'));
      act(() => setDocumentVisibility('visible'));
      advance(IDLE * 2);
      expect(state()).toBe('interactive');
      expect(api.holds).toEqual(new Set(['dialog']));

      act(() => api.release('dialog'));
      advance(IDLE - 1);
      expect(state()).toBe('interactive');
      advance(1);
      advance(FADE);
      expect(state()).toBe('immersive');
    });

    it('keyboard focus keeps the chrome up across it', () => {
      const { link } = renderHome();
      act(() => link.focus());
      act(() => setDocumentVisibility('hidden'));
      expect(state()).toBe('interactive');
      expect(holds()).toBe('keyboard-focus');
    });

    it('stops the idle while hidden, so a chrome left up by a hold does not time out in the background', () => {
      renderHome();
      act(() => api.hold('dialog'));
      act(() => setDocumentVisibility('hidden'));
      act(() => api.release('dialog'));
      advance(IDLE * 2);
      expect(state()).toBe('interactive');
      act(() => setDocumentVisibility('visible'));
      recede();
    });
  });

  describe('loading', () => {
    it('a first visit ends loading at 6000 ms with nothing shown, and holds the chrome up until a photograph is', () => {
      renderHome({ loading: true });
      expect(main()).toHaveAttribute('data-home-loading', 'true');
      advance(HOME_LOADING_TIMEOUT_MS - 1);
      expect(main()).toHaveAttribute('data-home-loading', 'true');
      expect(state()).toBe('immersive');

      advance(1);
      expect(main()).toHaveAttribute('data-home-loading', 'false');
      expect(state()).toBe('interactive');
      expect(holds()).toBe('no-photo');
      advance(IDLE * 3);
      expect(state()).toBe('interactive');

      // The photograph arriving releases the hold, and the chrome stays a full idle before it recedes.
      act(() => api.reportPhoto('shown'));
      expect(holds()).toBe('');
      advance(IDLE - 1);
      expect(state()).toBe('interactive');
      advance(1);
      advance(FADE);
      expect(state()).toBe('immersive');
    });

    it('a photograph shown ends loading at once and stays immersive, and a moment after the intro settles on its own report the chrome shows for one idle', () => {
      renderHome({ loading: true });
      act(() => api.reportPhoto('shown'));
      expect(main()).toHaveAttribute('data-home-loading', 'false');
      expect(main()).toHaveAttribute('data-home-intro', 'loading');
      expect(state()).toBe('immersive');

      act(() => api.reportIntro('revealing'));
      expect(main()).toHaveAttribute('data-home-intro', 'revealing');
      act(() => api.reportIntro('settled'));
      expect(main()).toHaveAttribute('data-home-intro', 'settled');
      // The photograph alone first.
      advance(HOME_CHROME_FIRST_MS - 1);
      expect(state()).toBe('immersive');
      advance(1);
      expect(state()).toBe('interactive');
      expect(holds()).toBe('');
      advance(IDLE - 1);
      expect(state()).toBe('interactive');
      advance(1);
      advance(FADE);
      expect(state()).toBe('immersive');
      advance(HOME_LOADING_TIMEOUT_MS);
      expect(state()).toBe('immersive');
    });

    it('says once the first showing is over, for the portrait on a phone, and not while the opening plays', () => {
      renderHome({ loading: true });
      act(() => api.reportPhoto('shown'));
      act(() => api.reportIntro('settled'));
      advance(HOME_CHROME_FIRST_MS);
      advance(IDLE);
      expect(state()).toBe('receding');
      expect(main()).not.toHaveAttribute('data-home-met');
      advance(FADE);
      expect(main()).toHaveAttribute('data-home-met');
      move();
      expect(state()).toBe('interactive');
      expect(main()).toHaveAttribute('data-home-met');
    });

    it("ends the portrait's first showing as soon as the visitor acts, until the controls next rest", () => {
      for (const visitorActs of [() => act(() => api.reportAct()), () => key('keydown', 'ArrowRight'), () => key('keydown', 'Tab')]) {
        const { unmount } = renderHome({ loading: true });
        act(() => api.reportPhoto('shown'));
        act(() => api.reportIntro('settled'));
        advance(HOME_CHROME_FIRST_MS);
        expect(state()).toBe('interactive');
        expect(main()).not.toHaveAttribute('data-home-met');
        key('keydown', 'Shift');
        expect(main()).not.toHaveAttribute('data-home-met');
        visitorActs();
        expect(main()).toHaveAttribute('data-home-met', 'now');
        advance(IDLE);
        advance(FADE);
        expect(state()).toBe('immersive');
        expect(main()).toHaveAttribute('data-home-met', '');
        // Later acts leave it as it is: it comes and goes with the controls.
        visitorActs();
        expect(main()).toHaveAttribute('data-home-met', '');
        unmount();
      }
    });

    it('counts the portrait as met from the start for someone coming back to Home', () => {
      renderHome({ fresh: true });
      expect(state()).toBe('interactive');
      expect(main()).toHaveAttribute('data-home-met', '');
    });

    it('keeps the portrait for the end of an opening the visitor cut short', () => {
      renderHome({ loading: true });
      act(() => api.reportPhoto('shown'));
      key('keydown', 'ArrowRight');
      act(() => api.reportAct());
      expect(main()).not.toHaveAttribute('data-home-met');
    });

    it('with no intro to play, as under reduced motion, the chrome waits for the photograph, and for nothing after it', () => {
      setPrefersReducedMotion(true);
      renderHome({ loading: true });
      act(() => api.reportIntro('settled'));
      expect(state()).toBe('immersive');
      act(() => api.reportPhoto('shown'));
      expect(state()).toBe('interactive');
    });

    it('an opening that ends in a hidden tab shows the chrome once the tab is looked at', () => {
      renderHome({ loading: true });
      act(() => setDocumentVisibility('hidden'));
      act(() => api.reportPhoto('shown'));
      act(() => api.reportIntro('settled'));
      advance(IDLE * 2);
      expect(state()).toBe('immersive');
      act(() => setDocumentVisibility('visible'));
      advance(HOME_CHROME_FIRST_MS);
      expect(state()).toBe('interactive');
    });

    it('coming back starts with the chrome up, for one idle, and in a hidden tab once it is looked at', () => {
      const first = renderHome({ fresh: true });
      expect(state()).toBe('interactive');
      advance(IDLE - 1);
      expect(state()).toBe('interactive');
      recede();
      expect(state()).toBe('immersive');
      first.unmount();

      setDocumentVisibility('hidden');
      renderHome({ fresh: true });
      advance(IDLE * 2);
      act(() => setDocumentVisibility('visible'));
      expect(state()).toBe('interactive');
    });

    it("a mouse that moves while the intro plays leaves the chrome asleep, as v1.1.0's did, and focus or a key still wakes it", () => {
      const { link } = renderHome({ loading: true });
      // The photograph is up, and the intro is still on its way out.
      act(() => api.reportPhoto('shown'));
      for (const phase of ['loading', 'revealing'] as const) {
        act(() => api.reportIntro(phase));
        move();
        move();
        expect(state(), phase).toBe('immersive');
      }
      // A key wakes it at once, and the mouse then keeps it up as usual.
      key('keydown', 'Tab', link);
      expect(state()).toBe('interactive');
      advance(IDLE - 1);
      move();
      advance(1);
      expect(state()).toBe('interactive');
      recede();
      expect(state()).toBe('immersive');
      // Once the intro settles, a move wakes it.
      act(() => api.reportIntro('settled'));
      move();
      expect(state()).toBe('interactive');
    });

    const PRESSES: [string, () => void][] = [
      ['a tap', () => void [pointer(main(), 'pointerdown'), pointer(main(), 'pointerup')]],
      ['a click', () => void pointer(main(), 'pointerdown', { pointerType: 'mouse', pointerId: 1 })],
      ['a key', () => void key('keydown', 'Enter')],
      ['a wheel', () => act(() => void main().dispatchEvent(new WheelEvent('wheel', { bubbles: true })))],
    ];
    it.each(PRESSES)('%s during the opening ends it, with no controls over it, once the photograph is in', (_name, press) => {
      renderHome({ loading: true });
      act(() => api.reportPhoto('shown'));
      expect(api.openingPressed).toBe(false);
      press();
      expect(api.openingPressed).toBe(true);
      expect(state()).toBe('immersive');
      act(() => api.reportIntro('settled'));
      expect(state()).toBe('immersive');
      press();
      expect(state()).toBe('interactive');
    });

    it.each(PRESSES)('%s while the photograph is still on its way shows the controls, as anywhere on Home', (_name, press) => {
      renderHome({ loading: true });
      press();
      expect(api.openingPressed).toBe(false);
      expect(state()).toBe('interactive');
    });

    it('keyboard focus on a nav control wakes the chrome during the intro', () => {
      const { link } = renderHome({ loading: true });
      move();
      expect(state()).toBe('immersive');
      act(() => link.focus());
      expect(state()).toBe('interactive');
    });

    it('no photograph ends loading at once and holds the chrome up', () => {
      renderHome({ loading: true });
      act(() => api.reportPhoto('none'));
      expect(main()).toHaveAttribute('data-home-loading', 'false');
      expect(state()).toBe('interactive');
      expect(holds()).toBe('no-photo');
      advance(HOME_LOADING_TIMEOUT_MS + IDLE);
      expect(state()).toBe('interactive');
    });

    it('a photograph reported before the deadline clears it, so no timer outlives loading', () => {
      renderHome({ loading: true });
      expect(vi.getTimerCount()).toBe(1);
      act(() => api.reportPhoto('shown'));
      expect(vi.getTimerCount()).toBe(0);
    });

    it('a return visit starts with loading over and still holds the chrome when no photograph arrives', () => {
      renderHome({ photo: false });
      expect(main()).toHaveAttribute('data-home-loading', 'false');
      advance(HOME_LOADING_TIMEOUT_MS);
      expect(holds()).toBe('no-photo');
      expect(state()).toBe('interactive');
    });
  });

  describe('reduced motion', () => {
    it('goes straight from interactive to immersive', () => {
      setPrefersReducedMotion(true);
      renderHome();
      move();
      advance(IDLE);
      expect(state()).toBe('immersive');
      expect(visibilities).not.toContain('receding');
    });

    it('switched on mid-fade ends the fade at once', () => {
      renderHome();
      move();
      advance(IDLE);
      expect(state()).toBe('receding');
      act(() => setPrefersReducedMotion(true));
      expect(state()).toBe('immersive');
    });

    it('switched on mid-session skips the next fade', () => {
      renderHome();
      visibilities = [];
      move();
      act(() => setPrefersReducedMotion(true));
      move();
      advance(IDLE);
      expect(state()).toBe('immersive');
      expect(visibilities).not.toContain('receding');
    });
  });

  it('mounting and unmounting under StrictMode leaves no timer, frame, or listener behind', () => {
    const added: [EventTarget, string, unknown, boolean][] = [];
    const removed: typeof added = [];
    const capture = (options?: boolean | AddEventListenerOptions | EventListenerOptions) => (typeof options === 'boolean' ? options : !!options?.capture);
    const view = render(<div />);
    const add = EventTarget.prototype.addEventListener;
    const remove = EventTarget.prototype.removeEventListener;
    vi.spyOn(EventTarget.prototype, 'addEventListener').mockImplementation(function (this: EventTarget, type, listener, options) {
      added.push([this, type, listener, capture(options)]);
      add.call(this, type, listener, options);
    });
    vi.spyOn(EventTarget.prototype, 'removeEventListener').mockImplementation(function (this: EventTarget, type, listener, options) {
      removed.push([this, type, listener, capture(options)]);
      remove.call(this, type, listener, options);
    });
    const media = { ...mediaListenerCounts };

    view.rerender(<Home />);
    const photo = view.getByTestId('photo');
    const next = view.getByRole('button', { name: 'Next' });
    move();
    pointer(next, 'pointerover', { pointerType: 'mouse', pointerId: 1 });
    act(() => api.hold('dialog'));
    act(() => api.release('dialog'));
    pointer(next, 'pointerout', { pointerType: 'mouse', pointerId: 1, relatedTarget: photo });
    recede();
    // Leave a gesture's frame, its click guard, the idle, and the loading deadline all pending.
    pointer(photo, 'pointerdown');
    pointer(photo, 'pointerup');
    expect(vi.getTimerCount()).toBe(4);
    expect(added.length).toBeGreaterThan(0);

    view.rerender(<div />);
    expect(vi.getTimerCount()).toBe(0);
    const unmatched = added.filter(([target, type, listener, useCapture]) => {
      const index = removed.findIndex((entry) => entry[0] === target && entry[1] === type && entry[2] === listener && entry[3] === useCapture);
      if (index === -1) return true;
      removed.splice(index, 1);
      return false;
    });
    expect(unmatched.map(([target, type]) => `${(target as Node).nodeName ?? 'window'} ${type}`)).toEqual([]);
    expect(mediaListenerCounts.added - media.added).toBeGreaterThan(0);
    expect(mediaListenerCounts.added - media.added).toBe(mediaListenerCounts.removed - media.removed);
  });
});
