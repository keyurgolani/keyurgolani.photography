import { useEffect, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { claimsTouch } from '../viewer/swipe';
import { stepForKey } from '../viewer/viewerKeys';
import { HOME_CHROME_FADE_MS } from './homeChromeConfig';

/** How long the slideshow's controls alone show for a step made on a clear screen. */
export const HOME_CHROME_STEP_MS = 1500;

/** The controls alone, up for a step or fading after it. An object, so each step starts the time over. */
export type HomeStep = { phase: 'shown' | 'going' } | null;

/** An arrow key that steps, or a repeat of one held down, which moves nothing. */
export const stepsByKey = (event: KeyboardEvent) => (event.repeat ? /^Arrow(Left|Right)$/.test(event.key) : stepForKey(event, false) !== null);

/** A finger that came down at `from` and lifts here has swiped (useHomeSwipe). */
export const stepsByTouch = (event: PointerEvent, from: { x: number; y: number }) =>
  event.type === 'pointerup' && claimsTouch(event.clientX - from.x, event.clientY - from.y) === true;

/** Ends a step: after its time, by its fade, or, once the whole chrome is up, when the rest has faded in beside it. */
export function useHomeStep(step: HomeStep, setStep: Dispatch<SetStateAction<HomeStep>>, awake: boolean, reducedMotion: RefObject<boolean>) {
  useEffect(() => {
    if (step === null) return;
    const resting = step.phase === 'shown' && !awake;
    const timer = setTimeout(() => setStep(resting && !reducedMotion.current ? { phase: 'going' } : null), resting ? HOME_CHROME_STEP_MS : HOME_CHROME_FADE_MS);
    return () => clearTimeout(timer);
  }, [step, setStep, awake, reducedMotion]);
}
