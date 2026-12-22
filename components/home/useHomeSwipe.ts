'use client';

import { useEffect, useRef, type RefObject } from 'react';
import { claimsTouch, clearOfEdges, isPinched, reduceSwipe, SWIPE_IDLE, swipesWith, type SwipeInput, type SwipeState } from '../viewer/swipe';
import type { ViewerStep } from '../viewer/viewerKeys';

/** What keeps its own press: the navigation, whose menu opens over the photograph, and every control. */
const OWN_PRESS = '[data-chrome-region="nav"], a[href], button, input, select, textarea';

/**
 * A sideways swipe on Home moves one photograph, by the Viewer's own rule
 * (viewer/swipe.ts): a touch or a pen, never a mouse, clear of the window's
 * edges, one finger. It listens on Home's `<main>` around `inside`, so it
 * works over the photograph and over the story alike. The photograph doesn't
 * follow the finger: the move is the slideshow's own change, at the lift.
 * HomeChrome.module.css's `touch-action` leaves vertical scroll and pinch
 * zoom to the browser, and while the page is pinched in (`data-pinched` on
 * the main) every drag pans it. Off until `enabled`, once the opening is over.
 */
export function useHomeSwipe(inside: RefObject<HTMLElement | null>, { enabled, onStep }: { enabled: boolean; onStep: (step: ViewerStep) => void }) {
  const stepRef = useRef(onStep);
  useEffect(() => {
    stepRef.current = onStep;
  }, [onStep]);

  useEffect(() => {
    const root = inside.current?.closest('main');
    const viewport = window.visualViewport;
    if (!root || !viewport) return;
    const update = () => root.toggleAttribute('data-pinched', isPinched(viewport.scale));
    update();
    viewport.addEventListener('resize', update);
    return () => {
      viewport.removeEventListener('resize', update);
      root.removeAttribute('data-pinched');
    };
  }, [inside]);

  useEffect(() => {
    const root = inside.current?.closest('main');
    if (!root || !enabled) return;
    let state: SwipeState = SWIPE_IDLE;
    const apply = (input: SwipeInput) => {
      const result = reduceSwipe(state, input);
      state = result.state;
      if (result.step !== null) stepRef.current(result.step);
    };
    const onDown = (event: PointerEvent) => {
      const eligible =
        swipesWith(event.pointerType) &&
        clearOfEdges(event.clientX, window.innerWidth) &&
        !isPinched(window.visualViewport?.scale) &&
        event.target instanceof Element &&
        event.target.closest(OWN_PRESS) === null;
      apply({ type: 'down', pointerId: event.pointerId, x: event.clientX, y: event.clientY, t: event.timeStamp, primary: event.isPrimary, eligible });
    };
    const onMove = (event: PointerEvent) => apply({ type: 'move', pointerId: event.pointerId, x: event.clientX, y: event.clientY, t: event.timeStamp });
    const onUp = (event: PointerEvent) => apply({ type: 'up', pointerId: event.pointerId, x: event.clientX, y: event.clientY, t: event.timeStamp });
    const onCancel = (event: PointerEvent) => apply({ type: 'cancel', pointerId: event.pointerId });
    // A sideways drag is the swipe's, so the browser starts no fling at the lift that would swallow the next tap (claimsTouch).
    const onTouchMove = (event: TouchEvent) => {
      if (state.start === null || event.touches.length !== 1 || !event.cancelable) return;
      const touch = event.touches[0];
      if (claimsTouch(touch.clientX - state.start.x, touch.clientY - state.start.y) === true) event.preventDefault();
    };
    // The window losing focus, a hidden tab, or a long press's menu: the lift may never come, so nothing moves.
    const interrupt = () => apply({ type: 'reset' });
    root.addEventListener('pointerdown', onDown);
    root.addEventListener('pointermove', onMove);
    // On the document, as the controller's are: a finger can lift off Home.
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onCancel);
    root.addEventListener('touchmove', onTouchMove, { passive: false });
    root.addEventListener('contextmenu', interrupt);
    window.addEventListener('blur', interrupt);
    document.addEventListener('visibilitychange', interrupt);
    return () => {
      root.removeEventListener('pointerdown', onDown);
      root.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointercancel', onCancel);
      root.removeEventListener('touchmove', onTouchMove);
      root.removeEventListener('contextmenu', interrupt);
      window.removeEventListener('blur', interrupt);
      document.removeEventListener('visibilitychange', interrupt);
    };
  }, [inside, enabled]);
}
