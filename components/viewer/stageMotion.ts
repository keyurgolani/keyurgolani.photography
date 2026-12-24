// The Viewer photograph's motion (9a), straight on the DOM, so a frame of a drag never waits on React. The rule (where
// the photograph sits, when it moves, how it settles) is swipe.ts's; this only puts it on screen.
import { CONTROL_SLOPE, PEEK_GAP, settleOf, type SettleKind } from './swipe';
import type { ViewerStep } from './viewerKeys';

/** The strip StoryViewer renders on the stage: the photograph, and the neighbors that peek in beside it. Only it moves. */
export const TRACK_SELECTOR = '[data-viewer-track]';
/** The reading area, whose words change once per move, with a short fade. */
export const READING_SELECTOR = '[data-viewer-reading]';
/**
 * Where the leaving photograph's words wait out their fade, over the new reading area: an empty, hidden box the
 * shell renders in the reading area's place, which only this fills.
 */
export const LEAVING_SELECTOR = '[data-viewer-leaving]';

/** The leaving words fade out over this many ms once the new photograph's page arrives... */
export const WORDS_OUT = 70;
/** ...and the new photograph's fade in over this many after them, 200 ms in all. */
export const WORDS_IN = 130;
const WORDS_IN_EASING = 'cubic-bezier(0.25, 1, 0.5, 1)';

const translate = (offset: number) => `translate3d(${offset}px, 0, 0)`;

/** Whether this browser runs the Web Animations the settle needs. jsdom doesn't, and there a settle lands at once. */
const animates = (element: Element) => typeof element.animate === 'function';

/** Move a running slide onto `element` with new keyframes, keeping its clock. False where its effect can't be moved. */
function retarget(animation: Animation, element: Element, keyframes: Keyframe[]): boolean {
    const effect = animation.effect as KeyframeEffect | null;
    if (effect === null || !('target' in effect) || typeof effect.setKeyframes !== 'function') return false;
    effect.target = element;
    effect.setKeyframes(keyframes);
    return true;
}

interface Running {
    element: HTMLElement;
    animation: Animation | null;
    from: number;
    to: number;
    duration: number;
    easing: string;
    /** The move it settles into, or null for a slide back to rest. */
    step: ViewerStep | null;
    /** Called once, when this slide is over: it landed, or something stopped it. */
    over?: () => void;
}

/**
 * One Viewer's stage motion. It finds the track on every call, since a move by
 * any route renders a new one, and it keeps the settle going across that swap:
 * the new track's photograph is the one that was arriving, so the settle goes
 * on there, moved by one stage, with the same curve and clock (arrive).
 */
export class StageMotion {
    private running: Running | null = null;
    /** Where the drag holds the track, while it does. */
    private held: { element: HTMLElement; offset: number } | null = null;
    /** A copy of the leaving photograph's words, taken when its move was decided, to fade out once the new ones are in. */
    private leaving: Element | null = null;
    private leavingFade: Animation | null = null;

    private readonly resized: ResizeObserver | null;

    constructor(private readonly root: HTMLElement) {
        this.resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.refit());
        this.resized?.observe(root);
    }

    /** Puts everything to rest and stops watching the size, as the Viewer goes. */
    dispose(): void {
        this.resized?.disconnect();
        this.reset();
    }

    track(): HTMLElement | null {
        return this.root.querySelector<HTMLElement>(TRACK_SELECTOR);
    }

    /** The stage's width, the photograph's own slot. */
    width(): number {
        return this.track()?.clientWidth ?? 0;
    }

    /** How far the track moves to bring a neighbor in: one slot, the stage's room under an arrow, and the gap. */
    pitch(): number {
        const stage = this.track()?.parentElement;
        const bleed = stage ? parseFloat(getComputedStyle(stage).paddingLeft) || 0 : 0;
        return this.width() + bleed + PEEK_GAP;
    }

    /** Where the track rests with the neighbor for `step` in the stage. */
    private over(step: ViewerStep): number {
        return step === 'next' ? -this.pitch() : this.pitch();
    }

    /** The stage changed size, as a phone turned does, while a photograph settled into waits for its page: center it again. */
    private refit(): void {
        const running = this.running;
        if (running !== null && running.step !== null && running.animation === null) this.place(running.element, this.over(running.step), running.step);
    }

    /** Whether a settle is under way, onward into a move or back to rest. */
    settling(): boolean {
        return this.running !== null;
    }

    /** Whether a move is settling or settled, and the page that shows it hasn't arrived yet. */
    pendingStep(): ViewerStep | null {
        return this.running?.step ?? null;
    }

    /**
     * Stop the photograph where it is, under a finger that just went down on it mid-settle, and say where that is.
     * A settle into a move isn't caught: that move is decided, and its page is on the way.
     */
    catch(): number {
        const running = this.running;
        if (running === null || running.step !== null) return 0;
        const offset = this.offsetOf(running.element);
        this.stop();
        this.hold(offset);
        return offset;
    }

    /** Hold the track at `offset` from its rest, under the finger. */
    hold(offset: number): void {
        const element = this.track();
        if (element === null) return;
        this.held = { element, offset };
        element.toggleAttribute('data-moving', true);
        element.style.transform = translate(offset);
    }

    /** Where the drag left the track, or 0. */
    heldOffset(): number {
        return this.held?.element.isConnected ? this.held.offset : 0;
    }

    /**
     * Settle from where the drag left the track: onward to the neighbor for `step`, or back to rest for null, with the
     * finger's `velocity` across (CSS px per ms) as the curve's opening speed. Returns the settle's length in ms.
     */
    release(step: ViewerStep | null, velocity: number): number {
        const element = this.held?.element.isConnected ? this.held.element : this.track();
        const from = this.heldOffset();
        this.held = null;
        if (element === null) return 0;
        const to = step === null ? 0 : this.over(step);
        return this.settle(element, from, to, step, velocity);
    }

    /**
     * The page for a move arrived: its track holds the photograph that was arriving at its rest. A settle into that move
     * goes on on the new track, one stage over, at the same point of the same curve. A move that didn't settle in from
     * a drag (Previous, Next, an arrow key) slides in now from the side it comes from, or, when the photograph it
     * leaves was still sliding (a press remembered during the last move, or one soon after it landed), from where that
     * photograph is, so nothing jumps. `landed` is called once, when the track is at rest: at once when nothing slides,
     * or when the slide lands or something stops it (another arrival, a finger, reset).
     */
    arrive(step: ViewerStep | null, landed: () => void = () => undefined): void {
        const element = this.track();
        const running = this.running;
        this.held = null;
        if (element === null) {
            this.stop();
            landed();
            return;
        }
        if (running !== null && running.step !== null) {
            const shift = running.step === 'next' ? this.pitch() : -this.pitch();
            const time = running.animation?.currentTime ?? null;
            if (time === null || Number(time) >= running.duration) {
                // It had already landed: the new track is at its rest.
                this.stop();
                this.rest(element);
                landed();
                return;
            }
            // The same animation goes on on the new track, on its own clock. A new one from a copy of its time would
            // start from that copy, which WebKit gives in whole ms, and a frame late, so the photograph would step back.
            const carried = this.detach();
            this.animate(element, running.from + shift, running.to + shift, null, running.duration, running.easing, Number(time), landed, carried);
            return;
        }
        // The photograph leaving sits one stage over on the new track: wherever a slide left it, or at its rest.
        const leaving = running === null ? 0 : this.offsetNow(running);
        this.stop();
        if (step === null) {
            this.rest(element);
            landed();
            return;
        }
        // Two places over at most, where the farthest photograph kept is: a stalled browser can let presses pile up past
        // it, and the stage would stand empty.
        const pitch = this.pitch();
        const from = Math.max(-2 * pitch, Math.min(2 * pitch, leaving + (step === 'next' ? pitch : -pitch)));
        this.settle(element, from, 0, null, 0, 'commit', CONTROL_SLOPE, landed);
    }

    /** Drop any settle, hold, or words in their fade, and put the track at rest, as Zoom, a pinch, reduced motion, or unmount need. */
    reset(): void {
        this.stop();
        this.held = null;
        const element = this.track();
        if (element !== null) this.rest(element);
        this.leaving = null;
        this.clearLeaving();
    }

    /**
     * A move is decided: keep a copy of the words under the photograph, which stay on screen as they are, at full
     * opacity, until the new photograph's page arrives (wordsIn), however long that takes, so the reading area is never
     * empty. The copy has no IDs, so nothing on the page points at it.
     */
    holdWords(): void {
        const reading = this.root.querySelector(READING_SELECTOR);
        if (reading === null || !animates(reading)) return;
        const copy = reading.cloneNode(true) as Element;
        copy.removeAttribute('data-viewer-reading');
        copy.removeAttribute('aria-labelledby');
        copy.removeAttribute('id');
        for (const element of copy.querySelectorAll('[id]')) element.removeAttribute('id');
        // Its controls are pictures of the old ones for 70 ms: nothing in it takes focus or a click.
        copy.setAttribute('inert', '');
        this.leaving = copy;
    }

    /**
     * The new photograph's page arrived, with its words in the reading area: the held copy of the old ones covers them
     * and fades out over WORDS_OUT, then the new ones fade in over WORDS_IN, 200 ms in all, from the arrival.
     */
    wordsIn(): void {
        const copy = this.leaving;
        this.leaving = null;
        const reading = this.root.querySelector(READING_SELECTOR);
        const holder = this.root.querySelector(LEAVING_SELECTOR);
        if (copy === null || reading === null || holder === null || !animates(holder)) return;
        this.clearLeaving();
        holder.replaceChildren(copy);
        const fade = copy.animate([{ opacity: 1 }, { opacity: 0 }], { duration: WORDS_OUT, easing: 'linear', fill: 'forwards' });
        this.leavingFade = fade;
        fade.onfinish = () => {
            if (this.leavingFade === fade) this.clearLeaving();
        };
        for (const child of reading.children) child.animate([{ opacity: 0 }, { opacity: 1 }], { duration: WORDS_IN, delay: WORDS_OUT, easing: WORDS_IN_EASING, fill: 'backwards' });
    }

    private clearLeaving(): void {
        const fade = this.leavingFade;
        this.leavingFade = null;
        if (fade) {
            fade.onfinish = null;
            fade.cancel();
        }
        this.root.querySelector(LEAVING_SELECTOR)?.replaceChildren();
    }

    private settle(
        element: HTMLElement,
        from: number,
        to: number,
        step: ViewerStep | null,
        velocity: number,
        kind: SettleKind = step === null ? 'return' : 'commit',
        openingSlope = 0,
        over?: () => void,
    ): number {
        this.stop();
        const distance = Math.abs(to - from);
        if (distance < 0.5) {
            if (step === null) this.rest(element);
            else this.place(element, to, step);
            over?.();
            return 0;
        }
        // The finger's speed toward where the photograph is going.
        const speed = velocity * Math.sign(to - from);
        const { duration, easing } = settleOf(kind, distance, speed, openingSlope);
        this.animate(element, from, to, step, duration, easing, 0, over);
        return duration;
    }

    /**
     * `carried`, when given, is a slide already running on another track, which goes on here from where its own clock
     * is; `at` is used only when it can't be moved (then it's cancelled, and a new one starts at `at`).
     */
    private animate(
        element: HTMLElement,
        from: number,
        to: number,
        step: ViewerStep | null,
        duration: number,
        easing: string,
        at: number,
        over?: () => void,
        carried: Animation | null = null,
    ): void {
        if (!animates(element)) {
            carried?.cancel();
            if (step === null && to === 0) this.rest(element);
            else this.place(element, to, step);
            over?.();
            return;
        }
        element.toggleAttribute('data-moving', true);
        element.style.transform = translate(to);
        const keyframes = [{ transform: translate(from) }, { transform: translate(to) }];
        let animation: Animation;
        if (carried !== null && retarget(carried, element, keyframes)) animation = carried;
        else {
            carried?.cancel();
            animation = element.animate(keyframes, { duration, easing, fill: 'backwards' });
            animation.currentTime = at;
        }
        const running: Running = { element, animation, from, to, duration, easing, step, over };
        this.running = running;
        animation.onfinish = () => {
            if (this.running !== running) return;
            animation.cancel();
            this.running = step === null ? null : { ...running, animation: null, over: undefined };
            if (step === null && to === 0) this.rest(element);
            // Turned while it was still sliding.
            this.refit();
            over?.();
        };
    }

    /** A settle into a move that has landed before its page arrived: the track holds the arriving photograph. */
    private place(element: HTMLElement, to: number, step: ViewerStep | null): void {
        element.toggleAttribute('data-moving', true);
        element.style.transform = translate(to);
        this.running = step === null ? null : { element, animation: null, from: to, to, duration: 0, easing: 'linear', step };
    }

    private rest(element: HTMLElement): void {
        element.style.transform = '';
        element.removeAttribute('data-moving');
    }

    private stop(): void {
        this.detach()?.cancel();
    }

    /** End the settle as stop() does, but hand back its animation still running, for arrive to carry on. */
    private detach(): Animation | null {
        const running = this.running;
        this.running = null;
        const animation = running?.animation ?? null;
        if (animation !== null) animation.onfinish = null;
        running?.over?.();
        return animation;
    }

    /**
     * Where a slide has its track now, from its own clock: the track it moves may have left the page already, with the
     * photograph it showed, which has no computed style then.
     */
    private offsetNow(running: Running): number {
        const progress = running.animation?.effect?.getComputedTiming().progress;
        if (progress === null || progress === undefined) return running.to;
        return running.from + (running.to - running.from) * progress;
    }

    private offsetOf(element: HTMLElement): number {
        const transform = getComputedStyle(element).transform;
        if (!transform || transform === 'none' || typeof DOMMatrixReadOnly === 'undefined') return 0;
        return new DOMMatrixReadOnly(transform).m41;
    }
}
