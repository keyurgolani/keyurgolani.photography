import fs from 'node:fs';
import path from 'node:path';
import { act, render } from '@testing-library/react';
import postcss from 'postcss';
import { Activity, StrictMode } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AboutPortraitView } from '@/lib/siteConfig/portraitVariants';
import { setPrefersReducedMotion } from '@/test/matchMedia';
import { badgePlace, chromeOverflows, copyAboveDarkWash, copyTone, coverSource, DARK_WASH_STATEMENT_TOP, DARK_WASH_TITLE_TOP, homeCopyTop, luminance, positionOf, regionLevel, textEnlarged, TONE_LIGHT_FLOOR, toneFor, unionOf, type Box } from '../badgePlace';
import HeroReveal, { type HeroRevealPhase } from '../HeroReveal';
import { HOME_LOADING_TIMEOUT_MS } from '../home/homeChromeConfig';

type AnimateOptions = { duration?: number; ease?: unknown; onComplete?: () => void };
type FakeMotionValue = { current: number; set: (value: number) => void };

const framer = vi.hoisted(() => ({
  animate: vi.fn<(value: unknown, to: number, options: AnimateOptions) => { stop: () => void }>(() => ({ stop: vi.fn() })),
  /** Every motion value made, in order, by its initial value. */
  values: [] as { current: number; set: (value: number) => void }[],
  /** The class of every motion.div rendered, so a test can tell the overlay never mounted. */
  rendered: [] as string[],
}));

const picture = vi.hoisted(() => ({ props: [] as { still?: boolean; onUnusable?: () => void }[] }));

vi.mock('../ProfilePicture', () => ({
  default: (props: { still?: boolean; onUnusable?: () => void }) => {
    picture.props.push(props);
    return <div data-testid="profile-picture" data-still={String(!!props.still)} />;
  },
}));

vi.mock('framer-motion', async () => {
  const React = await import('react');
  return {
    motion: {
      div: (props: Record<string, unknown>) => {
        framer.rendered.push(String(props.className ?? ''));
        const domProps = { ...props };
        delete domProps.initial;
        delete domProps.animate;
        delete domProps.transition;
        delete domProps.onAnimationComplete;

        return <div {...domProps}>{props.children as React.ReactNode}</div>;
      },
    },
    // Stable across renders, like the real hooks, so effects don't re-run on every render.
    useMotionValue: (initial: number) => {
      const ref = React.useRef<FakeMotionValue | null>(null);
      if (ref.current === null) {
        const value: FakeMotionValue = { current: initial, set: vi.fn((next: number) => (value.current = next)) };
        framer.values.push(value);
        ref.current = value;
      }
      return ref.current;
    },
    useTransform: (value: FakeMotionValue, transform: (value: number) => string) => transform(value.current),
    animate: framer.animate,
  };
});

/** The minimum ripple time, then the lead before the mask opens. */
const RIPPLES_MS = 1200;
const LEAD_MS = 300;
/** The mask's duration. */
const MASK_MS = 1200;
/** v1.1.0's handoff: the portrait leaves 300 ms after the mask starts, takes 0.8 s, and the intro settles 50 ms after. */
const LAND_DELAY_MS = 300;
const LAND_MS = 800;
const SETTLE_MS = 50;
/** The exit starts by this long after mount, so the intro ends within Home's 6 s loading bound. */
const EXIT_DEADLINE_MS = HOME_LOADING_TIMEOUT_MS - LEAD_MS - MASK_MS;

const PORTRAIT: AboutPortraitView = {
  asset: { width: 1600, height: 2000, variants: {} as AboutPortraitView['asset']['variants'] },
  alt: 'A stand-in portrait',
  focalPoint: { x: 50, y: 32 },
};

/** The landing's ends, on the badge's place from HeroReveal.module.css. */
const AT_CENTER = 'translate(-50%, -50%) translate(calc(0 * var(--badge-dx)), calc(0 * var(--badge-dy))) scale(calc(1 - 0 * (1 - var(--badge-scale))))';
const IN_PLACE = 'translate(-50%, -50%) translate(calc(1 * var(--badge-dx)), calc(1 * var(--badge-dy))) scale(calc(1 - 1 * (1 - var(--badge-scale))))';

function renderReveal(isLoading: boolean, { portrait = null, brief }: { portrait?: AboutPortraitView | null; brief?: boolean } = {}) {
  const onSettled = vi.fn();
  const phases: HeroRevealPhase[] = [];
  const onPhaseChange = (phase: HeroRevealPhase) => {
    if (phases.at(-1) !== phase) phases.push(phase);
  };
  const tree = (loading: boolean, pressed = false) => (
    <StrictMode>
      <HeroReveal isLoading={loading} onSettled={onSettled} onPhaseChange={onPhaseChange} portrait={portrait} brief={brief} pressed={pressed} />
    </StrictMode>
  );
  const view = render(tree(isLoading));
  const portraitBox = () => view.container.querySelector<HTMLElement>('[class*="portrait"]');
  const badge = () => view.container.querySelector<HTMLElement>('[data-home-badge]');
  const overlay = () => view.container.querySelector('svg');
  const mask = () => view.container.querySelector<HTMLElement>('[class*="grainOverlay"]')?.style.maskImage ?? null;
  const setLoading = (next: boolean) => view.rerender(tree(next));
  const press = () => view.rerender(tree(false, true));
  /** The portrait landing in its place, as framer-motion reports it. */
  const finishLanding = () =>
    act(() => {
      landingCall()?.[2].onComplete?.();
    });
  return { ...view, onSettled, phases, portraitBox, badge, overlay, mask, setLoading, press, finishLanding };
}

/** The landing's animate call: the one on v1.1.0's EASE_OUT curve. */
const landingCall = () => framer.animate.mock.calls.find(([, , options]) => Array.isArray(options.ease));
const maskCall = () => framer.animate.mock.calls.find(([, , options]) => options.ease === 'easeInOut');

const advance = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

describe('HeroReveal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    framer.rendered.length = 0;
    framer.values.length = 0;
    picture.props.length = 0;
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('a return visit with no portrait renders nothing and reports settled once', () => {
    const { container, onSettled, phases } = renderReveal(false);
    expect(container).toBeEmptyDOMElement();
    expect(phases).toEqual(['settled']);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(framer.animate).not.toHaveBeenCalled();
  });

  it('greets once: a return visit has no portrait, from its first frame', () => {
    const { container, phases, onSettled } = renderReveal(false, { portrait: PORTRAIT });
    expect(container).toBeEmptyDOMElement();
    expect(phases).toEqual(['settled']);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(framer.animate).not.toHaveBeenCalled();
    expect(picture.props).toEqual([]);
    expect(renderToString(<HeroReveal isLoading={false} onSettled={() => {}} portrait={PORTRAIT} />)).toBe('');
  });

  it("the server's hole in the grain fits under a phone's portrait, 128 px, so no photograph rings it before the page runs", () => {
    const html = renderToString(<HeroReveal isLoading onSettled={() => {}} portrait={PORTRAIT} />);
    expect(html).toContain('circle 128px');
  });

  it("a first visit loads over the grain with the portrait at the center, which glides to its place on v1.1.0's timings and stays as the badge", () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(300);
    const { overlay, portraitBox, badge, mask, phases, onSettled, setLoading, finishLanding } = renderReveal(true, { portrait: PORTRAIT });
    expect(overlay()).not.toBeNull();
    const element = portraitBox()!;
    expect(element.style.transform).toBe(AT_CENTER);
    expect(element).not.toHaveAttribute('aria-hidden');
    expect(badge()).toBeNull();
    // The hole starts at the portrait's own radius, under the portrait, whatever size the text and the window give it.
    expect(mask()).toContain('circle 150px');
    expect(phases).toEqual(['loading']);

    setLoading(false);
    advance(RIPPLES_MS + LEAD_MS - 1);
    expect(phases).toEqual(['loading']);
    advance(1);
    expect(phases).toEqual(['loading', 'revealing']);
    expect(maskCall()?.[1]).toBe(1);
    expect(maskCall()?.[2]).toMatchObject({ duration: 1.2, ease: 'easeInOut' });
    expect(landingCall()).toBeUndefined();
    // The portrait doesn't fade during the handoff.
    expect(portraitBox()).toBe(element);

    advance(LAND_DELAY_MS - 1);
    expect(landingCall()).toBeUndefined();
    advance(1);
    const [value, to, options] = landingCall()!;
    expect(value).toBe(framer.values[1]);
    expect(to).toBe(1);
    expect(options).toMatchObject({ duration: 0.8, ease: [0.22, 1, 0.36, 1] });
    expect(onSettled).not.toHaveBeenCalled();

    advance(LAND_MS);
    finishLanding();
    advance(SETTLE_MS - 1);
    expect(phases).toEqual(['loading', 'revealing']);
    advance(1);
    expect(phases).toEqual(['loading', 'revealing', 'settled']);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(overlay()).toBeNull();
    // The same element, now the badge, in its place.
    expect(badge()).toBe(element);
    expect(element.style.transform).toBe(IN_PLACE);
    expect(element).toHaveAttribute('data-landed');
    // About has the description; here it would be read before the photograph.
    expect(element).toHaveAttribute('aria-hidden', 'true');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the landing settles the intro before the mask would finish, at R + 1150 ms', () => {
    const { phases, setLoading, finishLanding } = renderReveal(true, { portrait: PORTRAIT });
    setLoading(false);
    advance(RIPPLES_MS + LEAD_MS);
    advance(LAND_DELAY_MS + LAND_MS);
    finishLanding();
    advance(SETTLE_MS);
    expect(phases).toEqual(['loading', 'revealing', 'settled']);
    expect(LAND_DELAY_MS + LAND_MS + SETTLE_MS).toBeLessThan(MASK_MS);
    const mask = framer.animate.mock.results[framer.animate.mock.calls.indexOf(maskCall()!)].value as { stop: ReturnType<typeof vi.fn> };
    expect(mask.stop).toHaveBeenCalled();
  });

  it('with no portrait the intro still plays, its hole opening from the center, and leaves nothing once settled', () => {
    const { container, overlay, portraitBox, mask, phases, onSettled, setLoading, finishLanding } = renderReveal(true);
    expect(overlay()).not.toBeNull();
    expect(portraitBox()).toBeNull();
    expect(mask()).toContain('circle 0px');
    setLoading(false);
    advance(RIPPLES_MS + LEAD_MS + LAND_DELAY_MS);
    finishLanding();
    advance(SETTLE_MS);
    expect(phases).toEqual(['loading', 'revealing', 'settled']);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(container).toBeEmptyDOMElement();
    expect(picture.props).toEqual([]);
  });

  it('a portrait that fails to load leaves the intro playing without it, and no badge', () => {
    const { container, portraitBox, mask, phases, setLoading, finishLanding } = renderReveal(true, { portrait: PORTRAIT });
    expect(portraitBox()).not.toBeNull();
    act(() => picture.props.at(-1)!.onUnusable!());
    expect(portraitBox()).toBeNull();
    expect(mask()).toContain('circle 0px');
    setLoading(false);
    advance(RIPPLES_MS + LEAD_MS + LAND_DELAY_MS);
    finishLanding();
    advance(SETTLE_MS);
    expect(phases).toEqual(['loading', 'revealing', 'settled']);
    expect(container).toBeEmptyDOMElement();
  });

  it('the ripples run their minimum time from mount, so a slow load reveals at once', () => {
    const { phases, setLoading } = renderReveal(true);
    advance(EXIT_DEADLINE_MS - 1);
    expect(phases).toEqual(['loading']);
    setLoading(false);
    advance(LEAD_MS);
    expect(phases).toEqual(['loading', 'revealing']);
  });

  it('the minimum counts from the first paint, so a slow script never adds to a wait already watched', () => {
    const paint = vi.spyOn(performance, 'getEntriesByName').mockReturnValue([{ startTime: performance.now() - 1000 } as PerformanceEntry]);
    const { phases, setLoading } = renderReveal(true);
    setLoading(false);
    advance(RIPPLES_MS - 1000 + LEAD_MS);
    paint.mockRestore();
    expect(phases).toEqual(['loading', 'revealing']);
  });

  it('a press ends the ripples at once, and a second changes nothing', () => {
    const { phases, setLoading, press } = renderReveal(true, { portrait: PORTRAIT });
    setLoading(false);
    advance(200);
    press();
    advance(LEAD_MS);
    expect(phases).toEqual(['loading', 'revealing']);
    press();
    advance(RIPPLES_MS);
    expect(framer.animate).toHaveBeenCalledTimes(2);
  });

  it('brief, it opens as soon as loading ends, with no minimum, and still glides', () => {
    const { phases, setLoading } = renderReveal(true, { portrait: PORTRAIT, brief: true });
    advance(100);
    setLoading(false);
    advance(LEAD_MS);
    expect(phases).toEqual(['loading', 'revealing']);
    advance(LAND_DELAY_MS);
    expect(landingCall()).toBeDefined();
  });

  it('a load that outlasts the deadline still starts the exit by 4500 ms, so the intro ends by 6000 ms', () => {
    const { overlay, badge, phases, onSettled, setLoading, finishLanding } = renderReveal(true, { portrait: PORTRAIT });
    expect(EXIT_DEADLINE_MS).toBe(4500);
    advance(EXIT_DEADLINE_MS + LEAD_MS - 1);
    expect(phases).toEqual(['loading']);
    advance(1);
    expect(phases).toEqual(['loading', 'revealing']);
    expect(framer.animate).toHaveBeenCalledTimes(1);
    const { duration } = maskCall()![2];
    expect(EXIT_DEADLINE_MS + LEAD_MS + (duration ?? Infinity) * 1000).toBeLessThanOrEqual(HOME_LOADING_TIMEOUT_MS);
    advance(LAND_DELAY_MS);
    expect(EXIT_DEADLINE_MS + LEAD_MS + LAND_DELAY_MS + (landingCall()![2].duration ?? Infinity) * 1000 + SETTLE_MS).toBeLessThanOrEqual(HOME_LOADING_TIMEOUT_MS);

    // The intro is gone at 6000 ms on the clock, even with no word from the landing, and the badge is in place.
    advance(MASK_MS - LAND_DELAY_MS - 1);
    expect(phases).toEqual(['loading', 'revealing']);
    advance(1);
    expect(phases).toEqual(['loading', 'revealing', 'settled']);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(overlay()).toBeNull();
    expect(badge()!.style.transform).toBe(IN_PLACE);
    expect(badge()).toHaveAttribute('data-landed');

    // Loading ending later, or the landing's own end, changes nothing.
    setLoading(false);
    advance(RIPPLES_MS);
    finishLanding();
    advance(SETTLE_MS);
    expect(framer.animate).toHaveBeenCalledTimes(2);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('loading that ends first still ends the intro early, and clears the deadline', () => {
    const { phases, setLoading } = renderReveal(true);
    advance(1000);
    setLoading(false);
    advance(RIPPLES_MS - 1000 + LEAD_MS);
    expect(phases).toEqual(['loading', 'revealing']);
    // Only the landing's start, the exit's end and Home's bound are left: no deadline starts a second exit.
    expect(vi.getTimerCount()).toBe(3);
    advance(EXIT_DEADLINE_MS);
    expect(framer.animate).toHaveBeenCalledTimes(2);
    expect(phases).toEqual(['loading', 'revealing', 'settled']);
  });

  // Every way the portrait can go, with the photograph early or never: the intro is over by Home's loading bound.
  const portraitPaths = [
    { path: 'absent at render', portrait: null, after: () => {} },
    // Its URL 404s once the file is gone, or the server fails it: ProfilePicture reports it unusable.
    {
      path: 'removed after render',
      portrait: PORTRAIT,
      after: () => {
        advance(700);
        act(() => picture.props.at(-1)!.onUnusable!());
      },
    },
    { path: 'erroring', portrait: PORTRAIT, after: () => act(() => picture.props.at(-1)!.onUnusable!()) },
    // Still on its way when the intro ends: nothing waits for it.
    { path: 'slow', portrait: PORTRAIT, after: () => {} },
  ];
  for (const { path, portrait, after } of portraitPaths) {
    for (const photo of ['early', 'never'] as const) {
      it(`with the portrait ${path} and the photograph ${photo}, the intro settles within ${HOME_LOADING_TIMEOUT_MS} ms`, () => {
        const mounted = Date.now();
        const { phases, overlay, setLoading } = renderReveal(true, { portrait });
        after();
        if (photo === 'early') setLoading(false);
        advance(HOME_LOADING_TIMEOUT_MS - (Date.now() - mounted));
        expect(phases.at(-1)).toBe('settled');
        expect(overlay()).toBeNull();
      });
    }
  }

  it("keeps Home's bound when React disconnects the intro's effects mid-exit and connects them again, as a hidden Activity does", () => {
    const onPhaseChange = vi.fn();
    const tree = (mode: 'visible' | 'hidden', loading: boolean) => (
      <Activity mode={mode}>
        <HeroReveal isLoading={loading} onSettled={() => {}} onPhaseChange={onPhaseChange} />
      </Activity>
    );
    const view = render(tree('visible', true));
    view.rerender(tree('visible', false));
    // The exit has begun: the ripples are fading, and the mask opens 300 ms on.
    advance(RIPPLES_MS + 100);
    view.rerender(tree('hidden', false));
    view.rerender(tree('visible', false));
    advance(HOME_LOADING_TIMEOUT_MS - RIPPLES_MS - 100);
    expect(onPhaseChange).toHaveBeenLastCalledWith('settled');
    expect(view.container.querySelector('svg')).toBeNull();
  });

  it('under reduce at mount renders no intro, and settles once', () => {
    setPrefersReducedMotion(true);
    const { container, onSettled, phases } = renderReveal(true);

    expect(container).toBeEmptyDOMElement();
    expect(framer.rendered.some((name) => name.includes('grainOverlay'))).toBe(false);
    expect(phases).toEqual(['settled']);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('under reduce the badge waits in its place, hidden, until loading ends, then fades in there, still', () => {
    setPrefersReducedMotion(true);
    const { badge, setLoading } = renderReveal(true, { portrait: PORTRAIT });
    expect(framer.rendered.some((name) => name.includes('grainOverlay'))).toBe(false);
    expect(badge()!.style.transform).toBe(IN_PLACE);
    expect(badge()).not.toHaveAttribute('data-landed');
    expect(picture.props.at(-1)!.still).toBe(true);

    setLoading(false);
    expect(badge()).toHaveAttribute('data-landed');
    expect(framer.animate).not.toHaveBeenCalled();
  });

  it('turning reduce off after settling replays nothing', () => {
    setPrefersReducedMotion(true);
    const { container, onSettled, setLoading } = renderReveal(true);

    act(() => setPrefersReducedMotion(false));
    setLoading(false);
    advance((RIPPLES_MS + LEAD_MS) * 2);

    expect(container).toBeEmptyDOMElement();
    expect(framer.animate).not.toHaveBeenCalled();
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('reduce turning on while loading settles at once and leaves no intro timers', () => {
    const { container, overlay, onSettled, phases, unmount } = renderReveal(true);
    expect(overlay()).not.toBeNull();
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    act(() => setPrefersReducedMotion(true));

    expect(container).toBeEmptyDOMElement();
    expect(phases).toEqual(['loading', 'settled']);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reduce turning on mid-handoff stops the mask and the landing, puts the badge in place, and their ends change nothing', () => {
    const { badge, overlay, onSettled, setLoading, finishLanding } = renderReveal(true, { portrait: PORTRAIT });
    setLoading(false);
    advance(RIPPLES_MS + LEAD_MS + LAND_DELAY_MS);
    const [mask, landing] = framer.animate.mock.results.map((result) => result.value as { stop: ReturnType<typeof vi.fn> });

    act(() => setPrefersReducedMotion(true));
    expect(mask.stop).toHaveBeenCalled();
    expect(landing.stop).toHaveBeenCalled();
    expect(overlay()).toBeNull();
    expect(badge()!.style.transform).toBe(IN_PLACE);
    expect(badge()).toHaveAttribute('data-landed');
    expect(onSettled).toHaveBeenCalledTimes(1);

    finishLanding();
    advance(SETTLE_MS);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('unmounting mid-intro leaves no timer, and the landing finishing after unmount settles nothing', () => {
    const first = renderReveal(true, { portrait: PORTRAIT });
    first.setLoading(false);
    advance(RIPPLES_MS);
    first.unmount();
    expect(vi.getTimerCount()).toBe(0);

    const second = renderReveal(true, { portrait: PORTRAIT });
    second.setLoading(false);
    advance(RIPPLES_MS + LEAD_MS + LAND_DELAY_MS);
    const results = framer.animate.mock.results.slice(-2).map((result) => result.value as { stop: ReturnType<typeof vi.fn> });
    second.unmount();
    for (const animation of results) expect(animation.stop).toHaveBeenCalled();
    second.finishLanding();
    expect(second.onSettled).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('adds no window listener, so nothing in the intro or the badge watches for activity: the chrome decides when the badge shows', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const view = renderReveal(true, { portrait: PORTRAIT });
    view.setLoading(false);
    advance(RIPPLES_MS + LEAD_MS + LAND_DELAY_MS);
    view.finishLanding();
    advance(SETTLE_MS);
    view.unmount();
    renderReveal(false, { portrait: PORTRAIT }).unmount();
    expect(add).not.toHaveBeenCalled();
  });
});

describe('badgePlace', () => {
  // The catalog Home's boxes as measured in the browser, at default text: the words of the title, the line its last one
  // stands on, and a photograph where it's shown whole. The card is 320 px from 768 px wide, 256 px below.
  const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom });
  const nav = (width: number) => box(0, 0, width, 56);
  /** The painted oval for a place. */
  const oval = (view: { width: number; height: number }, card: number, { dx, dy, scale }: ReturnType<typeof badgePlace>) => {
    const cx = view.width / 2 + dx;
    const cy = view.height / 2 + dy;
    const above = card / 2 + 2;
    return box(cx - (scale * (card + 4)) / 2, cy - scale * above, cx + (scale * (card + 4)) / 2, cy + scale * ((card + 4) * (3620 / 3394) - above));
  };
  const gap = (a: Box, b: Box) => Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom);
  const place = (width: number, height: number, card: number, title: Box, baseline: number, photo: Box | null = null) => {
    const found = badgePlace({ view: { width, height }, card, nav: nav(width), title, baseline, photo });
    return { kind: found.kind, at: oval({ width, height }, card, found) };
  };

  it('stands just after the title on a wide screen, 120 px wide, its foot on the title\'s line', () => {
    for (const [width, height, title, baseline] of [
      [1440, 900, box(48, 576, 362, 644), 629],
      [1280, 720, box(42, 408, 315, 470), 456],
      [1024, 768, box(34, 450, 305, 504), 492],
    ] as const) {
      const { kind, at } = place(width, height, 320, title, baseline);
      expect(kind).toBe('beside');
      expect(at.right - at.left).toBeCloseTo(120);
      expect(at.left - title.right).toBeCloseTo(20);
      expect(at.bottom).toBeCloseTo(baseline);
    }
  });

  it('is smaller on a low window, so it stays under the menu', () => {
    const { kind, at } = place(844, 390, 320, box(28, 86, 281, 134), 123.3);
    expect(kind).toBe('none');
    expect(at.right - at.left).toBe(0);
    const lower = place(844, 390, 320, box(28, 140, 249, 188), 177);
    expect(lower.kind).toBe('beside');
    expect(lower.at.right - lower.at.left).toBeLessThan(120);
    expect(lower.at.top).toBeGreaterThanOrEqual(56 + 16 - 0.01);
  });

  it('stands at the right margin of a screen held upright, 88 px wide, on the ground under the photograph', () => {
    // 390 x 844 with a 3:2 photograph, and 768 x 1024 with one.
    for (const [width, height, card, title, baseline, photo] of [
      [390, 844, 256, box(16, 570, 190, 604), 596, box(0, 160, 390, 420)],
      [768, 1024, 320, box(25, 730, 240, 776), 765, box(0, 124, 768, 636)],
    ] as const) {
      const { kind, at } = place(width, height, card, title, baseline, photo);
      expect(kind).toBe('beside');
      expect(at.right).toBeCloseTo(width - title.left);
      expect(at.right - at.left).toBeCloseTo(88);
      expect(at.bottom).toBeCloseTo(baseline);
      expect(gap(at, photo)).toBeGreaterThanOrEqual(16);
    }
  });

  it('is smaller under a tall photograph, and never on it', () => {
    const photo = box(45, 63, 345, 517);
    const { kind, at } = place(390, 844, 256, box(16, 570, 190, 604), 596, photo);
    expect(kind).toBe('beside');
    expect(at.right - at.left).toBeLessThan(88);
    expect(gap(at, photo)).toBeGreaterThanOrEqual(16 - 0.01);
  });

  it('stands over the title where a tall photograph leaves no room after it', () => {
    const title = box(48, 576, 362, 644);
    const photo = box(490, 72, 1026, 876);
    const { kind, at } = place(1440, 900, 320, title, 629, box(400, 72, 936, 876));
    expect(kind).toBe('above');
    expect(at.left).toBeCloseTo(title.left);
    expect(at.bottom).toBeLessThan(title.top);
    // Where there is room, it's after the title as ever, or smaller.
    const beside = place(1440, 900, 320, title, 629, photo);
    expect(beside.kind).toBe('beside');
    expect(gap(beside.at, photo)).toBeGreaterThanOrEqual(16 - 0.01);
  });

  it('shrinks away into the title where there is no room for it, as beside a long one on the smallest phone', () => {
    expect(place(320, 568, 256, box(16, 242, 270, 310), 302, box(60, 63, 260, 197)).kind).toBe('none');
  });
});

describe('the badge once the opening is over (HeroReveal.module.css)', () => {
  const rules: Record<string, Record<string, string>> = {};
  postcss.parse(fs.readFileSync(path.join(process.cwd(), 'components/HeroReveal.module.css'), 'utf8')).walkRules((rule) => {
    if (rule.parent?.type === 'root') rule.walkDecls((decl) => void ((rules[rule.selector] ??= {})[decl.prop] = decl.value));
  });

  it("goes with the controls' first showing, fading in their own time, and nothing brings it back", () => {
    expect(rules['.badge[data-landed]']).toEqual({ opacity: '1' });
    expect(rules['main[data-home-met] .badge']).toEqual({ opacity: '0', visibility: 'hidden' });
    expect(rules['.badge'].transition).toBe('opacity var(--motion-base) var(--ease-standard), visibility var(--motion-base)');
    expect(rules[".badge[data-badge-place='none']"]).toEqual({ visibility: 'hidden' });
    expect(Object.keys(rules).filter((selector) => /interface-state/.test(selector))).toEqual([]);
  });
});

describe("the badge's place once the fonts are in", () => {
  // Before the fonts are in the title has no box; once they are, it takes its own face and its box.
  const at = (left: number, top: number, right: number, bottom: number) => DOMRect.fromRect({ x: left, y: top, width: right - left, height: bottom - top });
  let loaded = false;
  let fontsReady: () => void = () => undefined;
  let resized: (() => void)[] = [];

  beforeEach(() => {
    loaded = false;
    resized = [];
    Object.defineProperty(document, 'fonts', { configurable: true, value: { ready: new Promise<void>((resolve) => (fontsReady = resolve)) } });
    vi.stubGlobal('ResizeObserver', class {
      constructor(private readonly report: () => void) {}
      observe(element: Element) {
        if (element.tagName === 'H1') resized.push(this.report);
      }
      disconnect() {}
    });
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(320);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return loaded && this.tagName === 'H1' ? at(48, 400, 348, 460) : at(0, 0, 0, 0);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(document, 'fonts');
  });

  it.each([
    ['are ready', () => fontsReady()],
    ['come after they were said to be ready, and the title changes size', () => resized.forEach((report) => report())],
  ])('is measured again when they %s', async (_, arrive) => {
    const view = render(
      <main>
        <div data-chrome-region="story">
          <h1>Coastline, early</h1>
        </div>
        <HeroReveal isLoading onSettled={() => undefined} portrait={PORTRAIT} />
      </main>,
    );
    const badge = () => view.container.querySelector<HTMLElement>('[data-badge-place]')!;
    expect(badge().getAttribute('data-badge-place')).toBe('none');
    loaded = true;
    await act(async () => {
      arrive();
      await Promise.resolve();
    });
    expect(badge().getAttribute('data-badge-place')).toBe('beside');
    expect(badge().style.getPropertyValue('--badge-dx')).toBe(`${348 + 20 + 60 - window.innerWidth / 2}px`);
    view.unmount();
  });
});

describe('homeCopyTop', () => {
  const stage: Box = { left: 0, top: 0, right: 390, bottom: 844 };

  it("gives the copy's top as a percentage of the stage, from its highest box", () => {
    const title: Box = { left: 16, top: 520, right: 300, bottom: 600 };
    const link: Box = { left: 16, top: 700, right: 160, bottom: 744 };
    expect(homeCopyTop(stage, [link, title])).toBe(61.61);
  });

  it('follows a title that grows, as with large text, up the stage', () => {
    const at200: Box = { left: 16, top: 280, right: 374, bottom: 600 };
    expect(homeCopyTop(stage, [at200])).toBe(33.18);
  });

  it("measures from the stage's own top, and stays within 0 and 100", () => {
    expect(homeCopyTop({ ...stage, top: 100, bottom: 944 }, [{ left: 0, top: 620, right: 10, bottom: 640 }])).toBe(61.61);
    expect(homeCopyTop(stage, [{ left: 0, top: -40, right: 10, bottom: 10 }])).toBe(0);
  });

  it("leaves the stylesheet's default with no copy or no stage", () => {
    expect(homeCopyTop(stage, [])).toBeNull();
    expect(homeCopyTop({ ...stage, bottom: 0 }, [{ left: 0, top: 10, right: 10, bottom: 20 }])).toBeNull();
  });
});

describe("Home's root and the text size", () => {
  const home = () => (
    <main data-testid="home">
      <div data-chrome-region="story">
        <h1>Coastline, early</h1>
      </div>
      <HeroReveal isLoading={false} onSettled={() => undefined} />
    </main>
  );

  afterEach(() => {
    document.documentElement.style.removeProperty('font-size');
  });

  it('says so on Home\'s root while the text is enlarged, and stops saying so when Home goes', () => {
    document.documentElement.style.fontSize = '32px';
    const view = render(home());
    const root = view.getByTestId('home');
    expect(root.hasAttribute('data-text-enlarged')).toBe(true);
    view.unmount();
    expect(root.hasAttribute('data-text-enlarged')).toBe(false);
  });

  it('says nothing at default text, so Dark keeps its wash', () => {
    document.documentElement.style.fontSize = '16px';
    const view = render(home());
    expect(view.getByTestId('home').hasAttribute('data-text-enlarged')).toBe(false);
  });
});

describe("Home's root and the copy's height on the stage", () => {
  // Dark's phone stages from 380 px, as CI measured them over a white photograph: 390 x 664, an iPhone in Safari with
  // its toolbars showing; 380 x 800 with reduced motion and a one-line title; and 390 x 844, Dark parity's phone, at
  // default motion and with reduced motion. The title's and the statement's tops in px down the stage.
  const home = () => (
    <main data-testid="home">
      <div data-home-vignette="" />
      <div data-chrome-region="story">
        <h1>Coastline, early</h1>
        <p>A fixture statement, in plain text.</p>
      </div>
      <HeroReveal isLoading={false} onSettled={() => undefined} />
    </main>
  );
  const stageAt = (height: number, titleTop: number, statementTop: number) =>
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.hasAttribute('data-home-vignette')) return DOMRect.fromRect({ x: 0, y: 0, width: 390, height });
      if (this.tagName === 'H1') return DOMRect.fromRect({ x: 16, y: titleTop, width: 258, height: 34 });
      if (this.tagName === 'P') return DOMRect.fromRect({ x: 16, y: statementTop, width: 258, height: 20 });
      return DOMRect.fromRect({ x: 0, y: 0, width: 0, height: 0 });
    });
  /** A stage whose height can change: the copy keeps its distance from the bottom, the title 264 px up, the statement 184. */
  const stageAtHeight = (height: () => number) =>
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.hasAttribute('data-home-vignette')) return DOMRect.fromRect({ x: 0, y: 0, width: 390, height: height() });
      if (this.tagName === 'H1') return DOMRect.fromRect({ x: 16, y: height() - 264, width: 258, height: 34 });
      if (this.tagName === 'P') return DOMRect.fromRect({ x: 16, y: height() - 184, width: 258, height: 20 });
      return DOMRect.fromRect({ x: 0, y: 0, width: 0, height: 0 });
    });
  const copyHigh = (height: number, titleTop: number, statementTop: number) => {
    stageAt(height, titleTop, statementTop);
    const view = render(home());
    const high = view.getByTestId('home').hasAttribute('data-copy-high');
    view.unmount();
    return high;
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("says so on Home's root where the title sits above Dark's fixed wash, and stops saying so when Home goes", () => {
    stageAt(664, 400, 480);
    const view = render(home());
    const root = view.getByTestId('home');
    expect(root.querySelector<HTMLElement>('[data-home-vignette]')!.style.getPropertyValue('--home-copy-top')).toBe('60.24%');
    expect(root.hasAttribute('data-copy-high')).toBe(true);
    view.unmount();
    expect(root.hasAttribute('data-copy-high')).toBe(false);
  });

  it('says so for a one-line title under the title line whose statement sits above the statement line', () => {
    // 380 x 800 with reduced motion: the title's top 68.13% down, the statement's 73.88%.
    expect(copyHigh(800, 545, 591)).toBe(true);
  });

  it("says nothing where the title and the statement both sit under their lines, so Dark keeps today's wash", () => {
    // 390 x 844 at default motion, Pixel 7's kind of stage: 68.72% and 78.20%.
    expect(copyHigh(844, 580, 660)).toBe(false);
    // 390 x 844 with reduced motion, Dark parity's phone: 65.69% and 75.20%, under both lines.
    expect(copyHigh(844, 554.42, 634.7)).toBe(false);
  });

  it('stops saying so when the stage grows and the copy sits under both lines again', async () => {
    // 390 x 664, then the toolbars go and the stage is 844 tall: the copy stays as far above the bottom.
    let height = 664;
    stageAtHeight(() => height);
    let fontsReady: () => void = () => undefined;
    Object.defineProperty(document, 'fonts', { configurable: true, value: { ready: new Promise<void>((resolve) => (fontsReady = resolve)) } });
    try {
      const view = render(home());
      const root = view.getByTestId('home');
      expect(root.hasAttribute('data-copy-high')).toBe(true);
      height = 844;
      // jsdom has no ResizeObserver; the fonts' measure stands in for the one the stage's resize makes in a browser.
      await act(async () => {
        fontsReady();
        await Promise.resolve();
      });
      expect(root.querySelector<HTMLElement>('[data-home-vignette]')!.style.getPropertyValue('--home-copy-top')).toBe('68.72%');
      expect(root.hasAttribute('data-copy-high')).toBe(false);
      view.unmount();
    } finally {
      Reflect.deleteProperty(document, 'fonts');
    }
  });

  it("says nothing where the chrome scrolls at default text with both tops under their lines, so Dark keeps today's wash", () => {
    // 390 x 844 at default text, the chrome 1,000 px tall in its 844: the title 68.72% down, the statement 78.20%.
    stageAt(844, 580, 660);
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-home-chrome') ? 1000 : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-home-chrome') ? 844 : 0;
    });
    const view = render(
      <main data-testid="home">
        <div data-home-vignette="" />
        <div data-home-chrome="">
          <div data-chrome-region="story">
            <h1>Coastline, early</h1>
            <p>A fixture statement, in plain text.</p>
          </div>
        </div>
        <HeroReveal isLoading={false} onSettled={() => undefined} />
      </main>,
    );
    const root = view.getByTestId('home');
    // The copy moves under a fixed scrim, so the hold still covers the whole print.
    expect(root.querySelector<HTMLElement>('[data-home-vignette]')!.style.getPropertyValue('--home-copy-top')).toBe('0%');
    expect(root.hasAttribute('data-text-enlarged')).toBe(false);
    expect(root.hasAttribute('data-copy-high')).toBe(false);
    view.unmount();
  });
});

describe('copyAboveDarkWash', () => {
  // Dark's fixed phone wash (HomeChrome.module.css): rgb(8 10 9) at 0.92 at the stage's bottom and 0.28 at 66% up it.
  const washAt = (up: number) => 0.92 + ((0.28 - 0.92) * up) / 0.66;
  const ratio = (a: number[], b: number[]) => {
    const [lighter, darker] = [luminance(a[0], a[1], a[2]), luminance(b[0], b[1], b[2])].sort((x, y) => y - x);
    return (lighter + 0.05) / (darker + 0.05);
  };
  // The measure's own reading (e2e's worstTextContrast()): the pixel behind the text is the wash over a white
  // photograph in whole 8-bit channels, as the screenshot gives it, and the ink is what the canvas reads Dark's as:
  // the title #f4f6f5, the statement rgba(244, 246, 245, 0.76), which it reads as (244, 246, 244) at 194/255.
  const behind = (down: number) => {
    const wash = washAt(1 - down / 100);
    return [8, 10, 9].map((channel) => Math.round(255 * (1 - wash) + channel * wash));
  };
  /** The ink's reading over the pixel `down`% down the stage. */
  const reading = (ink: number[], alpha: number) => (down: number) => {
    const pixel = behind(down);
    return ratio(ink.map((channel, i) => channel * alpha + pixel[i] * (1 - alpha)), pixel);
  };
  const title = reading([244, 246, 245], 1);
  const statement = reading([244, 246, 244], 194 / 255);
  /** The highest point, to a thousandth of a percent, from which `ink` reads at least `min` all the way down. */
  const from = (ink: (down: number) => number, min: number) => {
    for (let step = 0; step <= 50_000; step += 1) if (ink(50 + step / 1000) >= min) return 50 + step / 1000;
    return Number.NaN;
  };
  // CI's worst pixel at 390 x 844 with reduced motion: the title's top 65.69% down, 4.577:1, and the statement's
  // 75.20%, 4.615:1. Where the reading gives those is where each line box's top sits: the title's above its box (its
  // leading is 0.9), the statement's below its own (1.25).
  const TITLE_LINE_BOX = from(title, 4.577) - 65.69;
  const STATEMENT_LINE_BOX = from(statement, 4.615) - 75.2;
  /** Where a box's top first holds 4.5:1 under today's wash, from its line box's. */
  const titleHolds = from(title, 4.5) - TITLE_LINE_BOX;
  const statementHolds = from(statement, 4.5) - STATEMENT_LINE_BOX;

  it('finds the line boxes where the measure puts them', () => {
    expect(TITLE_LINE_BOX).toBeLessThan(0);
    expect(STATEMENT_LINE_BOX).toBeGreaterThan(0);
  });

  it("draws the title's line where today's wash holds the title at 4.5:1, 0.4 of a point inside it", () => {
    expect(titleHolds).toBeCloseTo(65.09, 2);
    expect(DARK_WASH_TITLE_TOP).toBe(65.5);
    expect(DARK_WASH_TITLE_TOP - titleHolds).toBeGreaterThanOrEqual(0.4);
  });

  it("draws the statement's line where today's wash holds the statement at 4.5:1, a quarter of a point inside it", () => {
    // The statement holds from 74.50% down, so a line at 74.5 had no margin.
    expect(statementHolds).toBeCloseTo(74.5, 2);
    expect(74.5 - statementHolds).toBeLessThan(0.01);
    expect(DARK_WASH_STATEMENT_TOP).toBe(74.75);
    expect(DARK_WASH_STATEMENT_TOP - statementHolds).toBeGreaterThanOrEqual(0.25);
    // Still under Dark parity's statement at 390 x 844 with reduced motion (75.20%, 75.21% in the gate) and Pixel 7's
    // (about 78.1%), so both keep today's wash.
    expect(DARK_WASH_STATEMENT_TOP).toBeLessThan(75.2);
  });

  it("keeps today's wash at 390 x 844 with reduced motion, where CI read the title at 4.577:1 and the statement at 4.615:1", () => {
    expect(copyAboveDarkWash(65.69, 75.2)).toBe(false);
    expect(title(65.69 + TITLE_LINE_BOX)).toBeGreaterThanOrEqual(4.5);
    expect(statement(75.2 + STATEMENT_LINE_BOX)).toBeGreaterThanOrEqual(4.5);
  });

  it("holds the copy far above 4.5:1 where the wash follows it, as CI read Dark under 380 px after the copy-following wash: 12.954 and 8.504 to 8.595", () => {
    // The wash that follows holds at 0.86 up to the copy's top. The title, at the hold, reads 12.917 here, against
    // CI's 12.954; the statement sits lower, in deeper wash, so it reads more than at the hold: CI's 8.504 to 8.595.
    const hold = [8, 10, 9].map((channel) => Math.round(255 * 0.14 + channel * 0.86));
    expect(Math.abs(ratio([244, 246, 245], hold) - 12.954)).toBeLessThan(0.05);
    expect(ratio([244, 246, 244].map((channel, i) => channel * (194 / 255) + hold[i] * (61 / 255)), hold)).toBeLessThanOrEqual(8.504);
  });

  it('is a title whose top sits above the title line, or a statement whose top sits above the statement line', () => {
    for (const top of [0, 40, 54.98, 60.24, 63.8, 65.49]) expect(copyAboveDarkWash(top, 90), `the title ${top}%`).toBe(true);
    for (const top of [0, 60, 72.29, 73.88, 74.5, 74.74]) expect(copyAboveDarkWash(90, top), `the statement ${top}%`).toBe(true);
    // A one-line title under the title line, its statement above the statement line.
    expect(copyAboveDarkWash(68.13, 73.88)).toBe(true);
    for (const [top, below] of [[65.5, 74.75], [65.69, 75.2], [68.72, 78.2], [80, 90], [100, 100]]) expect(copyAboveDarkWash(top, below), `${top}% and ${below}%`).toBe(false);
  });

  it("isn't, with nothing measured, so Dark keeps its wash", () => {
    expect(copyAboveDarkWash(null, null)).toBe(false);
    expect(copyAboveDarkWash(null, 80)).toBe(false);
    expect(copyAboveDarkWash(70, null)).toBe(false);
    expect(copyAboveDarkWash(null, 70)).toBe(true);
    expect(copyAboveDarkWash(60, null)).toBe(true);
  });
});

describe('textEnlarged', () => {
  it('is default text at 16px a rem, and at less', () => {
    expect(textEnlarged(16)).toBe(false);
    expect(textEnlarged(14)).toBe(false);
  });

  it('is enlarged text above it, as at 200%', () => {
    expect(textEnlarged(16.5)).toBe(true);
    expect(textEnlarged(32)).toBe(true);
  });

  it("isn't enlarged when the size can't be read", () => {
    expect(textEnlarged(Number.NaN)).toBe(false);
  });
});

describe('chromeOverflows', () => {
  it('is a chrome taller than its box, past a pixel of rounding', () => {
    expect(chromeOverflows(900, 844)).toBe(true);
    expect(chromeOverflows(845, 844)).toBe(false);
    expect(chromeOverflows(844, 844)).toBe(false);
  });
});

describe('copyTone', () => {
  const pixels = (r: number, g: number, b: number, count = 32 * 18) => Array.from({ length: count * 4 }, (_, i) => [r, g, b, 255][i % 4]);
  const image = (overrides: Partial<HTMLImageElement> = {}) =>
    ({
      complete: true,
      naturalWidth: 1600,
      naturalHeight: 900,
      decode: () => Promise.resolve(),
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 1440, bottom: 810, width: 1440, height: 810 }),
      ...overrides,
    }) as unknown as HTMLImageElement;
  const copy: Box = { left: 40, top: 480, right: 600, bottom: 720 };

  it('is dark over a dark region and light over a light one', async () => {
    expect(await copyTone(image(), copy, { sample: async () => pixels(12, 16, 28) })).toBe('dark');
    expect(await copyTone(image(), copy, { sample: async () => pixels(240, 236, 228) })).toBe('light');
  });

  it('is dark over a mid-tone region, where a light scrim would fog the photograph', async () => {
    // A dusk sky: relative luminance about 0.3, under the light floor.
    expect(luminance(150, 150, 150)).toBeLessThan(TONE_LIGHT_FLOOR);
    expect(await copyTone(image(), copy, { sample: async () => pixels(150, 150, 150) })).toBe('dark');
  });

  it('is light only from the light floor up', () => {
    expect(TONE_LIGHT_FLOOR).toBe(0.36);
    expect(toneFor(0.2)).toBe('dark');
    expect(toneFor(0.35)).toBe('dark');
    expect(toneFor(0.36)).toBe('light');
    expect(toneFor(0.5)).toBe('light');
  });

  it("is light, the theme's own, when it can't measure at all: a tainted canvas or no canvas", async () => {
    const tainted = async () => {
      throw new DOMException('The canvas has been tainted by cross-origin data.', 'SecurityError');
    };
    expect(await copyTone(image(), copy, { sample: tainted })).toBe('light');
    expect(await copyTone(image(), copy, { sample: async () => null })).toBe('light');
  });

  it("is nothing when it can't measure now, so the caller keeps its tone: an image not in, mid-swap, or not under the copy", async () => {
    const sample = async () => pixels(0, 0, 0);
    expect(await copyTone(image({ complete: false }), copy, { sample })).toBeNull();
    expect(await copyTone(image({ naturalWidth: 0 }), copy, { sample })).toBeNull();
    expect(await copyTone(image({ decode: () => Promise.reject(new Error('EncodingError')) }), copy, { sample })).toBeNull();
    expect(await copyTone(image(), { left: 2000, top: 0, right: 2100, bottom: 10 }, { sample })).toBeNull();
  });

  it('samples the part of the photograph that paints under the copy, as cover crops it', async () => {
    const sample = vi.fn(async () => pixels(0, 0, 0));
    await copyTone(image(), copy, { sample });
    // 1600 x 900 in 1440 x 810 is a scale of 0.9 with no crop.
    const [, source] = sample.mock.calls[0] as unknown as [HTMLImageElement, { x: number; y: number; width: number; height: number }];
    expect(source.x).toBeCloseTo(44.44, 2);
    expect(source.y).toBeCloseTo(533.33, 2);
    expect(source.width).toBeCloseTo(622.22, 2);
    expect(source.height).toBeCloseTo(266.67, 2);
  });
});

describe('coverSource', () => {
  const shown: Box = { left: 0, top: 0, right: 390, bottom: 844 };

  it("maps a region through cover's crop and object-position", () => {
    // A 1600 x 900 photograph in a 390 x 844 phone: scaled by 844/900, 1500 px wide, cropped 555 px a side at 50%.
    const centre = coverSource({ width: 1600, height: 900 }, shown, { left: 0, top: 422, right: 390, bottom: 844 })!;
    expect(centre.x).toBeCloseTo(592.06, 2);
    expect(centre.y).toBeCloseTo(450, 5);
    expect(centre.width).toBeCloseTo(415.88, 2);
    const left = coverSource({ width: 1600, height: 900 }, shown, { left: 0, top: 0, right: 390, bottom: 844 }, { x: 0, y: 0.5 })!;
    expect(left.x).toBeCloseTo(0, 5);
  });

  it('clips the region to the photograph, and is null where nothing of it paints', () => {
    expect(coverSource({ width: 100, height: 100 }, shown, { left: -50, top: -50, right: 10, bottom: 10 })).not.toBeNull();
    expect(coverSource({ width: 100, height: 100 }, shown, { left: 400, top: 0, right: 500, bottom: 10 })).toBeNull();
    expect(coverSource({ width: 0, height: 100 }, shown, shown)).toBeNull();
  });
});

describe('the tone helpers', () => {
  it("reads a region's level as the darker of its mean and its 25th percentile, and none for no pixels", () => {
    const px = (...levels: number[]) => levels.flatMap((v) => [v, v, v, 255]);
    // Half white, half black: mean 0.5, 25th percentile black.
    expect(regionLevel(px(255, 255, 0, 0))).toBe(0);
    // All white but a dark band of a quarter: the band counts.
    expect(regionLevel(px(255, 255, 255, 255, 255, 255, 0, 0))).toBe(0);
    // A light region with a thin dark line: the mean, slightly under white.
    expect(regionLevel(px(255, 255, 255, 255, 255, 255, 255, 0))).toBeCloseTo(0.875, 5);
    expect(regionLevel([])).toBeNull();
  });

  it("reads object-position's percentages, and the centre for anything else", () => {
    expect(positionOf('30% 80%')).toEqual({ x: 0.3, y: 0.8 });
    expect(positionOf('center')).toEqual({ x: 0.5, y: 0.5 });
    expect(positionOf('10px 20px')).toEqual({ x: 0.5, y: 0.5 });
  });

  it('unions boxes, and gives none for none', () => {
    expect(unionOf([{ left: 10, top: 20, right: 30, bottom: 40 }, { left: 0, top: 30, right: 20, bottom: 60 }])).toEqual({ left: 0, top: 20, right: 30, bottom: 60 });
    expect(unionOf([])).toBeNull();
  });
});
