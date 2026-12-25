'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDocumentVisible } from '../motion/useDocumentVisible';
import { usePrefersReducedMotion } from '../motion/usePrefersReducedMotion';
import { claimsTouch } from '../viewer/swipe';
import { HOME_CHROME_FADE_MS, HOME_CHROME_FIRST_MS, HOME_CHROME_IDLE_MS, HOME_LOADING_TIMEOUT_MS } from './homeChromeConfig';
import { HOVER, initialChrome, KEYBOARD_FOCUS, MENU, PRESS, reduceChrome, type ChromeEvent, type ChromeState, type IntroPhase } from './homeChrome';
import { ChromeContext, useChromeContext, type ChromeContextValue, type HomeChromeApi, type HomeState } from './useHomeChrome';
import { stepsByKey, stepsByTouch, useHomeStep, type HomeStep } from './useHomeStep';
import styles from './HomeChrome.module.css';

/** The chrome's controls, for the hover and press holds. */
const CONTROL = 'a[href], button, input, select, textarea';
/** Home's navigation, by ID. */
const NAV_ID = 'home-nav';
/** Pressed alone, these only modify another key, so they aren't activity. */
const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta']);
/** Where a second tap leaves the controls up: a near miss of a link in the navigation, or of a button on its glass. */
const NOT_THE_PHOTOGRAPH = '[data-chrome-region="nav"], [data-glass]';
/** A touch longer than this is a press, and one that went CLAIM_SLOP is a drag. */
const TAP_MS = 500;
/** The first gesture's click guard disarms this long after the gesture ends. */
const GUARD_EXPIRY_MS = 500;

/** Keyboard focus is what draws the ring. A browser that can't tell counts it as keyboard focus. */
function isFocusVisible(element: Element): boolean {
  try {
    return element.matches(':focus-visible');
  } catch {
    return true;
  }
}

const holdsPointer = (event: PointerEvent) => event.pointerType === 'mouse' || event.pointerType === 'pen';

const controlIn = (chrome: HTMLElement | null, node: EventTarget | null) => {
  if (!chrome || !(node instanceof Element)) return null;
  const control = node.closest(CONTROL);
  return control && chrome.contains(control) ? control : null;
};

type HomeChromeControllerProps = {
  children: React.ReactNode;
  /** Only a first visit in the tab starts loading. */
  initialLoading: boolean;
  initialIntro: IntroPhase;
  /** #4's state, from the server render; the Home inside reports changes through reportHomeState(). */
  initialHomeState?: HomeState;
  idleMs?: number;
} & { [attribute: `data-${string}`]: string | undefined };

/**
 * The one owner of Home chrome visibility. A first visit starts immersive, with the
 * chrome invisible and untargetable but still in the document, and any intent
 * shows it: a mouse or pen that moves once the intro has settled, focus, a
 * key, a wheel or scroll, or a first tap, which only reveals. An arrow key or a swipe on the clear photograph shows the
 * slideshow's controls alone, for a moment, so the photographs stay in view while they're stepped through. While the
 * opening plays over a photograph that's in, a
 * press or a key other than Tab ends the opening instead. It shows once too, a moment after the opening ends, so a
 * first-time visitor sees whose site it is and that there are controls, and coming back starts with it up. It recedes `idleMs` after the last activity
 * unless a hold stands, or at once for a tap on the photograph while it's up. It renders Home's `<main>` with the state as data
 * attributes, and one setTimeout arms the idle, so mouse movement doesn't
 * re-render Home.
 */
export default function HomeChromeController({
  children,
  initialLoading,
  initialIntro,
  initialHomeState,
  idleMs = HOME_CHROME_IDLE_MS,
  ...dataAttributes
}: HomeChromeControllerProps) {
  const reducedMotion = usePrefersReducedMotion();
  const documentVisible = useDocumentVisible();
  const [state, setState] = useState<ChromeState>(() => initialChrome({ loading: initialLoading, intro: initialIntro }));
  const [homeState, setHomeState] = useState<HomeState | undefined>(initialHomeState);
  const [openingPressed, setOpeningPressed] = useState(false);
  const stateRef = useRef(state);
  const rootRef = useRef<HTMLElement>(null);
  const chromeRef = useRef<HTMLDivElement | null>(null);
  const [chromeElement, setChromeElement] = useState<HTMLDivElement | null>(null);
  const reducedMotionRef = useRef(reducedMotion);
  const lastActivityAt = useRef(0);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fadeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    reducedMotionRef.current = reducedMotion;
  }, [reducedMotion]);

  const clearFade = useCallback(() => {
    if (fadeTimer.current === null) return;
    clearTimeout(fadeTimer.current);
    fadeTimer.current = null;
  }, []);

  // The reducer runs here, against the latest state, so a handler that runs right after another sees its
  // result. The fade's timer starts with the fade, so its end never waits on a render.
  const send = useCallback(
    function send(event: ChromeEvent) {
      const previous = stateRef.current;
      const next = reduceChrome(previous, event);
      if (next === previous) return;
      // Any release, the no-photo one included, starts a fresh full timeout.
      if ([...previous.holds].some((reason) => !next.holds.has(reason))) lastActivityAt.current = Date.now();
      stateRef.current = next;
      if (next.visibility !== previous.visibility) {
        clearFade();
        if (next.visibility === 'receding') {
          fadeTimer.current = setTimeout(() => {
            fadeTimer.current = null;
            send({ type: 'fadeEnded' });
          }, HOME_CHROME_FADE_MS);
        }
      }
      setState(next);
    },
    [clearFade],
  );

  const activity = useCallback(() => {
    lastActivityAt.current = Date.now();
    send({ type: 'activity' });
  }, [send]);

  // Once per visit to Home, a moment after its opening ends, so the photograph is seen clear first, or at once with no
  // opening, as on coming back or with reduced motion: a visitor who does nothing sees the name, the title and the controls
  // for one idle, then the photograph alone. A hidden tab waits until it's looked at.
  const opening = state.loading || state.intro !== 'settled';
  const introduced = useRef(false);
  useEffect(() => {
    if (introduced.current || opening || !documentVisible) return;
    const introduce = () => {
      introduced.current = true;
      activity();
    };
    if (reducedMotion || initialIntro === 'settled') {
      introduce();
      return;
    }
    const timer = setTimeout(introduce, HOME_CHROME_FIRST_MS);
    return () => clearTimeout(timer);
  }, [opening, documentVisible, reducedMotion, initialIntro, activity]);

  // The portrait's first showing ends with the controls' own, or 'now', once the visitor does something: it's gone until
  // the controls rest, and then comes and goes with them, but for an upright phone, where it was there to be met and
  // leaves the middle of the photograph alone from here on (HeroReveal.module.css). Someone coming back to Home has met it.
  const [met, setMet] = useState<'now' | '' | undefined>(initialIntro === 'settled' ? '' : undefined);
  useEffect(() => {
    if (introduced.current && state.visibility === 'immersive') setMet('');
  }, [state.visibility]);
  const reportAct = useCallback(() => {
    if (stateRef.current.intro === 'settled') setMet((before) => before ?? 'now');
  }, []);

  // A step on the clear photograph: the controls alone, then their fade. Whatever wakes the rest fades it in beside them.
  const [step, setStep] = useState<HomeStep>(null);
  const awake = state.visibility !== 'immersive';
  useHomeStep(step, setStep, awake, reducedMotionRef);

  const setHeld = useCallback(
    (reason: string, held: boolean) => {
      const has = stateRef.current.holds.has(reason);
      if (held && !has) send({ type: 'hold', reason });
      else if (!held && has) send({ type: 'release', reason });
    },
    [send],
  );

  const recheckKeyboardFocus = useCallback(() => {
    const chrome = chromeRef.current;
    const active = document.activeElement;
    setHeld(KEYBOARD_FOCUS, !!chrome && active instanceof Element && chrome.contains(active) && isFocusVisible(active));
  }, [setHeld]);

  const clearIdle = useCallback(() => {
    if (idleTimer.current === null) return;
    clearTimeout(idleTimer.current);
    idleTimer.current = null;
  }, []);

  // One timer. When activity moved the deadline, it fires early and waits out the rest.
  const armIdle = useCallback(() => {
    clearIdle();
    const tick = () => {
      idleTimer.current = null;
      if (stateRef.current.visibility !== 'interactive' || stateRef.current.holds.size > 0) return;
      recheckKeyboardFocus();
      if (stateRef.current.holds.size > 0) return;
      const remaining = lastActivityAt.current + idleMs - Date.now();
      if (remaining > 0) {
        idleTimer.current = setTimeout(tick, remaining);
        return;
      }
      send({ type: 'idleElapsed', skipFade: reducedMotionRef.current });
    };
    idleTimer.current = setTimeout(tick, Math.max(0, lastActivityAt.current + idleMs - Date.now()));
  }, [clearIdle, idleMs, recheckKeyboardFocus, send]);

  const holdsKey = [...state.holds].sort().join(' ');

  // The idle runs only while the chrome is up with no hold, in a visible document.
  useEffect(() => {
    if (state.visibility === 'interactive' && state.holds.size === 0 && documentVisible) {
      if (idleTimer.current === null) armIdle();
    } else {
      clearIdle();
    }
  }, [state.visibility, holdsKey, state.holds.size, documentVisible, armIdle, clearIdle]);

  useEffect(
    () => () => {
      clearIdle();
      clearFade();
    },
    [clearIdle, clearFade],
  );

  // Reduced motion skips the fade, one already running included.
  useEffect(() => {
    if (reducedMotion && state.visibility === 'receding') send({ type: 'fadeEnded' });
  }, [reducedMotion, state.visibility, send]);

  // A hidden document drops the hover and press holds and returns Home to immersive, unless something still holds it.
  const pressPointer = useRef<number | null>(null);
  useEffect(() => {
    if (documentVisible) return;
    pressPointer.current = null;
    send({ type: 'documentHidden' });
  }, [documentVisible, send]);

  // Loading ends on the first photograph report, or here. A return visit runs it too, for the photograph alone.
  const awaitingPhoto = state.photo === 'unknown';
  useEffect(() => {
    if (!awaitingPhoto) return;
    const timer = setTimeout(() => send({ type: 'loadingTimedOut' }), HOME_LOADING_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [awaitingPhoto, send]);

  // The first gesture on immersive Home, and the guards that keep it from activating anything.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let gesturePointer: number | null = null;
    /** Where a finger came down on the clear photograph: whether it's a tap or a swipe is known at the lift. */
    let finger: { x: number; y: number } | null = null;
    let clickGuard: { expiry: ReturnType<typeof setTimeout> | null } | null = null;
    let keyGuard: string | null = null;
    let lastPoint: { x: number; y: number } | null = null;
    const frames = new Set<number>();

    const nextFrame = (callback: () => void) => {
      const frame = requestAnimationFrame(() => {
        frames.delete(frame);
        callback();
      });
      frames.add(frame);
    };

    const disarmClickGuard = () => {
      if (clickGuard?.expiry) clearTimeout(clickGuard.expiry);
      clickGuard = null;
    };

    // A mouse or pen that actually moved: a new position since the last move this document saw. The first move only
    // fixes the position, and movementX/Y never count, since Chromium measures them from the last position it
    // recorded, which can be a mouse move it never dispatched, so a resting mouse can report movement.
    const onPointerMove = (event: PointerEvent) => {
      if (!holdsPointer(event)) return;
      const moved = lastPoint !== null && (lastPoint.x !== event.clientX || lastPoint.y !== event.clientY);
      lastPoint = { x: event.clientX, y: event.clientY };
      if (!moved) return;
      // While the intro plays, a mouse only tilts the portrait, as on v1.1.0: it doesn't wake the chrome, so the
      // scrim never dims the portrait under it. Focus, a key, a press, or a wheel still does, and a chrome already
      // up stays up for the mouse as usual.
      if (stateRef.current.intro !== 'settled' && stateRef.current.visibility !== 'interactive') return;
      activity();
    };

    // A press while the opening plays asks for the photograph. Once that's in, it ends the opening, and the controls stay
    // out of its way. Until then, or with the controls already up, it does what it does on the rest of Home.
    const endsOpening = () => {
      const { intro, loading, visibility } = stateRef.current;
      if (intro === 'settled' || loading || visibility !== 'immersive') return false;
      setOpeningPressed(true);
      return true;
    };

    const onPointerDown = (event: PointerEvent) => {
      if (!event.isPrimary) return;
      disarmClickGuard();
      const chrome = chromeRef.current;
      const inChrome = !!chrome && event.target instanceof Node && chrome.contains(event.target);
      if (stateRef.current.visibility === 'immersive') {
        // The receded chrome takes no real pointer, so a press inside it came from a script or assistive technology.
        if (inChrome) {
          activity();
          return;
        }
        if (endsOpening()) return;
        // The reveal gesture. Its click can't reach a control, now visible, under it.
        gesturePointer = event.pointerId;
        root.setAttribute('data-reveal-gesture', '');
        clickGuard = { expiry: null };
        if (event.pointerType === 'touch') finger = { x: event.clientX, y: event.clientY };
        else activity();
        return;
      }
      activity();
      if (controlIn(chrome, event.target)) {
        pressPointer.current = event.pointerId;
        setHeld(PRESS, true);
      }
    };

    // A finger down on the photograph while the controls are up. A second finger or a drag ends it.
    let tap: { pointerId: number; x: number; y: number; t: number } | null = null;
    const onTapStart = (event: PointerEvent) => {
      tap = null;
      if (!event.isPrimary || event.pointerType !== 'touch' || stateRef.current.visibility !== 'interactive') return;
      if (!(event.target instanceof Element) || controlIn(chromeRef.current, event.target) || event.target.closest(NOT_THE_PHOTOGRAPH)) return;
      tap = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, t: event.timeStamp };
    };
    // The second tap puts the controls away, as photo apps do. Anything holding them up still does.
    const onTapEnd = (event: PointerEvent) => {
      const start = tap;
      tap = null;
      if (start === null || event.pointerId !== start.pointerId || event.timeStamp - start.t > TAP_MS) return;
      if (claimsTouch(event.clientX - start.x, event.clientY - start.y) !== null || stateRef.current.holds.size > 0) return;
      // Its click would count as the next activity.
      disarmClickGuard();
      clickGuard = { expiry: setTimeout(disarmClickGuard, GUARD_EXPIRY_MS) };
      send({ type: 'idleElapsed', skipFade: reducedMotionRef.current });
    };
    const onTapCancel = () => {
      tap = null;
    };

    const onPointerEnd = (event: PointerEvent) => {
      if (gesturePointer !== null && event.pointerId === gesturePointer) {
        gesturePointer = null;
        if (finger) {
          const swiped = stepsByTouch(event, finger);
          finger = null;
          if (swiped && stateRef.current.visibility === 'immersive') setStep({ phase: 'shown' });
          else activity();
        }
        nextFrame(() => root.removeAttribute('data-reveal-gesture'));
        if (clickGuard) clickGuard.expiry = setTimeout(disarmClickGuard, GUARD_EXPIRY_MS);
      }
      if (pressPointer.current === event.pointerId) {
        pressPointer.current = null;
        setHeld(PRESS, false);
      }
    };

    const onLostCapture = (event: PointerEvent) => {
      if (pressPointer.current !== event.pointerId) return;
      pressPointer.current = null;
      setHeld(PRESS, false);
    };

    const onClick = (event: MouseEvent) => {
      // The click that ends the reveal gesture never activates anything. The guard doesn't match pointerId,
      // since WebKit gives a tap's click the mouse's, and a click of another primary pointer comes after
      // that pointer's own press, which disarms the guard.
      if (clickGuard && event.detail > 0) {
        event.preventDefault();
        event.stopPropagation();
        disarmClickGuard();
        return;
      }
      // Enter or Space that revealed the chrome doesn't activate the control focus was left on.
      if (keyGuard !== null && event.detail === 0) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      // Assistive technology activating a receded control goes through and reveals the chrome.
      const chrome = chromeRef.current;
      if (stateRef.current.visibility === 'immersive' && chrome && event.target instanceof Node && chrome.contains(event.target)) activity();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      // A lone modifier isn't activity, but the browser may now draw focus as keyboard focus.
      if (MODIFIERS.has(event.key)) {
        recheckKeyboardFocus();
        return;
      }
      const chrome = chromeRef.current;
      const active = document.activeElement;
      if (
        stateRef.current.visibility === 'immersive' &&
        (event.key === 'Enter' || event.key === ' ') &&
        chrome &&
        active &&
        chrome.contains(active)
      ) {
        event.preventDefault();
        keyGuard = event.key;
      }
      // Tab is on its way to a control, which shows itself.
      if (event.key !== 'Tab' && endsOpening()) return;
      reportAct();
      // A step from a clear screen, and the repeats of a key held down, which move nothing. Focus in the chrome shows it all.
      if (stepsByKey(event) && stateRef.current.visibility === 'immersive' && stateRef.current.intro === 'settled' && !(chrome && active && chrome.contains(active))) {
        setStep({ phase: 'shown' });
        return;
      }
      activity();
      recheckKeyboardFocus();
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (keyGuard === null || event.key !== keyGuard) return;
      nextFrame(() => {
        keyGuard = null;
      });
    };

    const onWheel = () => {
      if (!endsOpening()) activity();
    };

    // Before onPointerDown, which wakes the controls: the first tap only shows them.
    root.addEventListener('pointerdown', onTapStart);
    document.addEventListener('pointerup', onTapEnd);
    document.addEventListener('pointercancel', onTapCancel);
    root.addEventListener('pointermove', onPointerMove);
    root.addEventListener('pointerdown', onPointerDown);
    root.addEventListener('click', onClick, true);
    root.addEventListener('wheel', onWheel, { passive: true });
    root.addEventListener('lostpointercapture', onLostCapture);
    document.addEventListener('pointerup', onPointerEnd);
    document.addEventListener('pointercancel', onPointerEnd);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('keyup', onKeyUp, true);
    return () => {
      root.removeEventListener('pointerdown', onTapStart);
      document.removeEventListener('pointerup', onTapEnd);
      document.removeEventListener('pointercancel', onTapCancel);
      root.removeEventListener('pointermove', onPointerMove);
      root.removeEventListener('pointerdown', onPointerDown);
      root.removeEventListener('click', onClick, true);
      root.removeEventListener('wheel', onWheel);
      root.removeEventListener('lostpointercapture', onLostCapture);
      document.removeEventListener('pointerup', onPointerEnd);
      document.removeEventListener('pointercancel', onPointerEnd);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('keyup', onKeyUp, true);
      frames.forEach((frame) => cancelAnimationFrame(frame));
      disarmClickGuard();
      root.removeAttribute('data-reveal-gesture');
    };
  }, [activity, recheckKeyboardFocus, reportAct, send, setHeld]);

  // Focus, hover, scroll, and the open theme menu inside the chrome.
  useEffect(() => {
    const chrome = chromeElement;
    if (!chrome) return;

    const onFocusIn = () => {
      activity();
      recheckKeyboardFocus();
    };
    const onFocusOut = (event: FocusEvent) => {
      if (event.relatedTarget instanceof Node && chrome.contains(event.relatedTarget)) return;
      setHeld(KEYBOARD_FOCUS, false);
    };
    const onPointerOver = (event: PointerEvent) => {
      if (holdsPointer(event) && controlIn(chrome, event.target)) setHeld(HOVER, true);
    };
    const onPointerOut = (event: PointerEvent) => {
      if (holdsPointer(event) && !controlIn(chrome, event.relatedTarget)) setHeld(HOVER, false);
    };
    const onScroll = () => activity();
    // A popover's toggle doesn't bubble, so it's caught on the way down.
    const onToggle = (event: Event) => setHeld(MENU, (event as ToggleEvent).newState === 'open');

    chrome.addEventListener('focusin', onFocusIn);
    chrome.addEventListener('focusout', onFocusOut);
    chrome.addEventListener('pointerover', onPointerOver);
    chrome.addEventListener('pointerout', onPointerOut);
    chrome.addEventListener('scroll', onScroll, { passive: true });
    chrome.addEventListener('toggle', onToggle, true);
    // Hydration fires no focusin, so focus a Tab put in the server HTML's chrome counts here, before any key.
    if (document.activeElement && chrome.contains(document.activeElement)) onFocusIn();
    return () => {
      chrome.removeEventListener('focusin', onFocusIn);
      chrome.removeEventListener('focusout', onFocusOut);
      chrome.removeEventListener('pointerover', onPointerOver);
      chrome.removeEventListener('pointerout', onPointerOut);
      chrome.removeEventListener('scroll', onScroll);
      chrome.removeEventListener('toggle', onToggle, true);
    };
  }, [chromeElement, activity, recheckKeyboardFocus, setHeld]);

  const registerChrome = useCallback((element: HTMLDivElement | null) => {
    chromeRef.current = element;
    setChromeElement(element);
  }, []);

  const hold = useCallback((reason: string) => setHeld(reason, true), [setHeld]);
  const release = useCallback((reason: string) => setHeld(reason, false), [setHeld]);
  const reportPhoto = useCallback((status: 'shown' | 'none') => send({ type: 'photoReported', status }), [send]);
  const reportIntro = useCallback((phase: IntroPhase) => send({ type: 'introReported', phase }), [send]);
  const reportHomeState = useCallback((next: HomeState) => setHomeState(next), []);

  const api = useMemo<HomeChromeApi>(
    () => ({
      visibility: state.visibility,
      loading: state.loading,
      openingPressed,
      isKeyboardHeld: state.holds.has(KEYBOARD_FOCUS),
      isMenuOpen: state.holds.has(MENU),
      holds: state.holds,
      hold,
      release,
      reportPhoto,
      reportIntro,
      reportHomeState,
      reportAct,
    }),
    [state.visibility, state.loading, openingPressed, state.holds, hold, release, reportPhoto, reportIntro, reportHomeState, reportAct],
  );
  const context = useMemo<ChromeContextValue>(() => ({ api, registerChrome }), [api, registerChrome]);

  return (
    <ChromeContext.Provider value={context}>
      {/* The menu scrolls and fades with the rest of the chrome, so it's drawn inside main. A screen reader finds it here,
          before main, where every other page has it. */}
      <div aria-owns={NAV_ID} />
      <main
        ref={rootRef}
        className={styles.root}
        data-page-name="Home"
        data-interface-state={state.visibility}
        data-chrome-holds={holdsKey}
        data-home-loading={String(state.loading)}
        data-home-intro={state.intro}
        data-home-state={homeState}
        data-home-met={met}
        data-home-step={step === null ? undefined : awake ? 'waking' : step.phase}
        {...dataAttributes}
      >
        {children}
      </main>
    </ChromeContext.Provider>
  );
}

interface HomeChromeProps {
  nav?: React.ReactNode;
  /** #4's series identity and entry actions. */
  story?: React.ReactNode;
  sequence?: React.ReactNode;
}

/**
 * The chrome layer over the photograph: navigation at the top, the story,
 * then the sequence controls at the bottom, in DOM, visual, and tab order. It
 * scrolls when large text needs more room. HomeChrome.module.css alone
 * decides whether it shows, so nothing inside sets its own visibility.
 */
export function HomeChrome({ nav, story, sequence }: HomeChromeProps) {
  const { registerChrome } = useChromeContext();
  return (
    <div ref={registerChrome} className={styles.chrome} data-home-chrome="">
      <div id={NAV_ID} data-chrome-region="nav" className={styles.nav}>
        {nav}
      </div>
      <div data-chrome-region="story" className={styles.story}>
        {story}
      </div>
      <div data-chrome-region="sequence" className={styles.sequence}>
        {sequence}
      </div>
    </div>
  );
}

/** The scrim under the chrome, which shows and hides with it. */
export function HomeVignette() {
  return <div className={styles.vignette} aria-hidden="true" data-home-vignette="" />;
}
