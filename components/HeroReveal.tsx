'use client';

import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { motion, useMotionValue, useTransform, animate, type AnimationPlaybackControls } from 'framer-motion';
import type { AboutPortraitView } from '@/lib/siteConfig/portraitVariants';
import { badgePlace, boxOf, chromeOverflows, copyAboveDarkWash, homeCopyTop, textEnlarged, type BadgePlace, type Box } from './badgePlace';
import ProfilePicture from './ProfilePicture';
import { HOME_LOADING_TIMEOUT_MS } from './home/homeChromeConfig';
import { usePrefersReducedMotion } from './motion/usePrefersReducedMotion';
import styles from './HeroReveal.module.css';

export type HeroRevealPhase = 'loading' | 'revealing' | 'settled';

interface HeroRevealProps {
  isLoading: boolean;
  onSettled: () => void;
  /** Called with each phase, the first included. */
  onPhaseChange?: (phase: HeroRevealPhase) => void;
  /** About's portrait from the site config folder, or null when there's no usable one. */
  portrait?: AboutPortraitView | null;
  /**
   * Names the copy Home's story shows: the series on screen. When it changes
   * the copy's elements and boxes change with it, so the badge's place and
   * the copy's top are measured again on the new copy.
   */
  copyKey?: string;
  /** Leaves out the ripples' minimum: the exit starts as soon as loading ends. */
  brief?: boolean;
  /** The visitor pressed during the intro: the exit starts now, if loading is over. */
  pressed?: boolean;
}

/** At least one ripple cycle plays before the reveal. A photograph that's ready isn't held back for more. */
const MIN_RIPPLE_MS = 1200;
/**
 * How long the visitor has had the opening in front of them: since the page's first paint, which on a slow connection is
 * seconds before this script runs, or since Home came up where the browser has no paint to tell.
 */
function seenFor(mountedAt: number) {
  const painted = performance.getEntriesByName?.('first-contentful-paint')[0];
  return painted ? performance.now() - painted.startTime : Date.now() - mountedAt;
}
/** The ripples fade this long before the mask starts to open. */
const RIPPLE_FADE_LEAD_MS = 300;
/** How long the mask takes to open from the portrait to the whole viewport. */
const REVEAL_S = 1.2;
/** v1.1.0's handoff: the portrait leaves the center this long after the mask starts opening, */
const LAND_DELAY_MS = 300;
/** takes this long to reach its place beside the title, */
const LAND_S = 0.8;
/** on the project's standard easing, */
const LAND_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];
/** and the intro settles this long after it lands. */
const SETTLE_AFTER_LANDING_MS = 50;
/** The exit, from the ripples' fade to the settle: the mask's 1.2 s, or the landing, whichever ends later. */
const EXIT_MS = RIPPLE_FADE_LEAD_MS + Math.max(REVEAL_S * 1000, LAND_DELAY_MS + LAND_S * 1000 + SETTLE_AFTER_LANDING_MS);
/**
 * The intro ends within Home's 6 s loading bound, exit included, so its exit
 * starts by this long after mount whether or not the photograph has arrived.
 */
const HERO_EXIT_DEADLINE_MS = HOME_LOADING_TIMEOUT_MS - EXIT_MS;
/** How far over the foot of its box a title's last line stands, as a share of its size. */
const DESCENT = 0.2;

/**
 * The portrait's transform for landing progress `p`: from the viewport's
 * center at full size to the badge's place, `--badge-dx` and `--badge-dy`
 * from the center at `--badge-scale`, which badgePlace() (badgePlace.ts) gives.
 */
const landingTransform = (p: number) =>
  `translate(-50%, -50%) translate(calc(${p} * var(--badge-dx)), calc(${p} * var(--badge-dy))) scale(calc(1 - ${p} * (1 - var(--badge-scale))))`;

/**
 * Home's loading state on a first visit with motion: a grain overlay with
 * ripples around About's portrait at the center. Once loading ends, or at
 * the exit deadline if it hasn't, a hole opens from the center onto the
 * photograph, and the portrait glides and shrinks into its place beside the
 * series title, the badge. It greets once: it goes with the controls' first
 * showing (HeroReveal.module.css), and a return visit has none. Reduced
 * motion fades it in there once loading ends. With no usable portrait the
 * intro plays without one and there's no badge.
 */
export default function HeroReveal({ isLoading, onSettled, onPhaseChange, portrait = null, copyKey, brief = false, pressed = false }: HeroRevealProps) {
  const reducedMotion = usePrefersReducedMotion();
  // Settled is terminal: once there, no preference change replays the intro.
  const [phase, setPhase] = useState<HeroRevealPhase>(() => (isLoading && !reducedMotion ? 'loading' : 'settled'));
  const settledRef = useRef(phase === 'settled');
  const [ripples, setRipples] = useState<number[]>([]);
  const [ripplesExiting, setRipplesExiting] = useState(false);
  // A phone's until the width is known: the server's HTML paints first, and a wider hole than the portrait over it showed
  // the photograph as a ring around it. A wide screen's portrait covers this one too.
  const [profileRadius, setProfileRadius] = useState(128);
  const [maxRadius, setMaxRadius] = useState(2000);
  const [portraitFailed, setPortraitFailed] = useState(false);
  // The badge is in place: it landed, or reduced motion put it there.
  const [landed, setLanded] = useState(false);
  // Someone coming back to Home has met it.
  const [greets] = useState(isLoading);
  const rippleIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const rippleIdRef = useRef(0);
  const rippleWaitRef = useRef<NodeJS.Timeout | null>(null);
  const exitDeadlineRef = useRef<NodeJS.Timeout | null>(null);
  const revealTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const landTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const landedTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const revealEndRef = useRef<NodeJS.Timeout | null>(null);
  const revealAnimationRef = useRef<AnimationPlaybackControls | null>(null);
  const landAnimationRef = useRef<AnimationPlaybackControls | null>(null);
  const revealInitiatedRef = useRef(!isLoading);
  const mountedRef = useRef(false);
  const notifiedRef = useRef(false);
  const mountTimeRef = useRef(Date.now());

  const showPortrait = greets && portrait !== null && !portraitFailed;

  // Motion value for reveal progress: 0 = fully covered, 1 = fully revealed
  const revealProgress = useMotionValue(0);
  // The portrait's way from the center (0) to its place as the badge (1).
  const landing = useMotionValue(phase === 'settled' ? 1 : 0);
  const portraitTransform = useTransform(landing, landingTransform);

  // Generate mask-image from revealProgress — expands a transparent hole from center.
  // With no portrait over the center, the hole starts closed.
  const startRadius = showPortrait ? profileRadius : 0;
  const maskImage = useTransform(revealProgress, (v: number) => {
    const radius = startRadius + v * (maxRadius - startRadius);
    // Use a small feather (3% spread) for a soft edge on the reveal circle
    return `radial-gradient(circle ${radius}px at 50% 50%, transparent 0%, transparent 97%, black 100%)`;
  });

  const clearIntroTimers = useCallback(() => {
    for (const timer of [rippleWaitRef, exitDeadlineRef, revealTimeoutRef, landTimeoutRef, landedTimeoutRef, revealEndRef]) {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    }
    if (rippleIntervalRef.current) clearInterval(rippleIntervalRef.current);
    rippleIntervalRef.current = null;
  }, []);

  // The intro's end, however it comes: the portrait is in its place, and the grain and ripples go.
  const settle = useCallback(() => {
    if (settledRef.current) return;
    settledRef.current = true;
    clearIntroTimers();
    revealAnimationRef.current?.stop();
    landAnimationRef.current?.stop();
    landing.set(1);
    setPhase('settled');
    // Reduced motion before the exit puts the badge in place only once loading ends.
    if (revealInitiatedRef.current) setLanded(true);
  }, [clearIntroTimers, landing]);

  // No intro timer or animation outlives the component.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearIntroTimers();
      revealAnimationRef.current?.stop();
      landAnimationRef.current?.stop();
    };
  }, [clearIntroTimers]);

  // Under reduced motion the intro never paints, and one in progress ends where it is.
  useLayoutEffect(() => {
    if (!reducedMotion) return;
    settle();
  }, [reducedMotion, settle]);

  // Settled without the handoff, the badge takes its place once loading is over.
  useEffect(() => {
    if (phase === 'settled' && !isLoading) setLanded(true);
  }, [phase, isLoading]);

  useEffect(() => {
    onPhaseChange?.(phase);
  }, [phase, onPhaseChange]);

  // Tell Home once, when the intro ends or turns out not to be needed.
  useEffect(() => {
    if (phase !== 'settled' || notifiedRef.current) return;
    notifiedRef.current = true;
    onSettled();
  }, [phase, onSettled]);

  // The reveal opens from the portrait's size to the viewport's diagonal.
  useEffect(() => {
    setProfileRadius((current) => (portraitRef.current?.offsetWidth ?? 0) / 2 || current);
    setMaxRadius(Math.ceil(Math.sqrt(window.innerWidth ** 2 + window.innerHeight ** 2)));
  }, []);

  // Spawn ripple rings during loading phase
  useEffect(() => {
    if (phase !== 'loading' || reducedMotion) return;

    // Spawn first ripple immediately
    rippleIdRef.current += 1;
    setRipples([rippleIdRef.current]);

    rippleIntervalRef.current = setInterval(() => {
      rippleIdRef.current += 1;
      setRipples(prev => {
        const next = [...prev, rippleIdRef.current];
        return next.length > 5 ? next.slice(-5) : next;
      });
    }, 1200);

    return () => {
      if (rippleIntervalRef.current) clearInterval(rippleIntervalRef.current);
    };
  }, [phase, reducedMotion]);

  // Clean up completed ripple animations
  const handleRippleComplete = useCallback((id: number) => {
    setRipples(prev => prev.filter(r => r !== id));
  }, []);

  // The exit, once: the ripples stop and fade, then the mask opens, and the portrait glides to its place.
  const beginExit = useCallback(() => {
    if (revealInitiatedRef.current || settledRef.current) return;
    revealInitiatedRef.current = true;
    clearIntroTimers();
    setRipplesExiting(true);
    revealTimeoutRef.current = setTimeout(() => {
      revealTimeoutRef.current = null;
      setPhase('revealing');
      revealAnimationRef.current = animate(revealProgress, 1, { duration: REVEAL_S, ease: 'easeInOut' });
      landTimeoutRef.current = setTimeout(() => {
        landTimeoutRef.current = null;
        landAnimationRef.current = animate(landing, 1, {
          duration: LAND_S,
          ease: LAND_EASE,
          onComplete: () => {
            // Reduced motion may have settled the intro mid-landing, or Home may be gone.
            if (!mountedRef.current || settledRef.current) return;
            landedTimeoutRef.current = setTimeout(settle, SETTLE_AFTER_LANDING_MS);
          },
        });
      }, LAND_DELAY_MS);
    }, RIPPLE_FADE_LEAD_MS);
    // The exit's end on the clock, too, in case an animation's last frame comes late or not at all, as in a hidden tab.
    revealEndRef.current = setTimeout(settle, EXIT_MS);
  }, [clearIntroTimers, revealProgress, landing, settle]);

  // Loading ending starts the exit once a ripple cycle has played, or at once when it's brief.
  useEffect(() => {
    if (isLoading || reducedMotion || revealInitiatedRef.current || settledRef.current) return;
    const waitForRipples = brief ? 0 : Math.max(0, MIN_RIPPLE_MS - seenFor(mountTimeRef.current));
    rippleWaitRef.current = setTimeout(beginExit, waitForRipples);
    return () => {
      if (rippleWaitRef.current) clearTimeout(rippleWaitRef.current);
      rippleWaitRef.current = null;
    };
  }, [isLoading, reducedMotion, brief, beginExit]);

  // The visitor's own press doesn't wait for the ripples.
  useEffect(() => {
    if (pressed && !isLoading && !reducedMotion) beginExit();
  }, [pressed, isLoading, reducedMotion, beginExit]);

  // Loaded or not, the exit starts by the deadline, so nothing of the intro paints after 6 s.
  useEffect(() => {
    if (reducedMotion || revealInitiatedRef.current || settledRef.current) return;
    exitDeadlineRef.current = setTimeout(beginExit, Math.max(0, mountTimeRef.current + HERO_EXIT_DEADLINE_MS - Date.now()));
    return () => {
      if (exitDeadlineRef.current) clearTimeout(exitDeadlineRef.current);
      exitDeadlineRef.current = null;
    };
  }, [reducedMotion, beginExit]);

  // Home's loading bound, whatever becomes of the exit's own timers. They're one-shot and armed once, so anything
  // that clears them without unmounting would leave the grain up for good. React does that if Home is ever kept in a
  // hidden Activity (Next wraps routes in one only with `cacheComponents`, which this app doesn't set). From any state short of settled, this settles the intro HOME_LOADING_TIMEOUT_MS after
  // mount, and it arms again whenever its effect runs again. The clamp keeps a wall clock set back from stretching it.
  useEffect(() => {
    if (phase === 'settled') return;
    const left = Math.min(HOME_LOADING_TIMEOUT_MS, Math.max(0, mountTimeRef.current + HOME_LOADING_TIMEOUT_MS - Date.now()));
    const timer = setTimeout(settle, left);
    return () => clearTimeout(timer);
  }, [phase, settle]);

  const handleUnusable = useCallback(() => setPortraitFailed(true), []);

  // The badge's place, from the chrome's own boxes, measured before the first paint and again whenever Home, the
  // nav or the story changes size, or the story's copy changes (`copyKey`), and once the fonts are in, since a title
  // that re-wraps in its own face can change no box the observer watches. The chrome is in the document while it's
  // hidden, so its boxes are there to measure.
  const portraitRef = useRef<HTMLDivElement>(null);
  const [placeKind, setPlaceKind] = useState<BadgePlace['kind']>();
  useLayoutEffect(() => {
    const element = portraitRef.current;
    if (!element || !showPortrait) return;
    const root = element.closest('main') ?? document.body;
    let current = true;
    const measure = () => {
      if (!current) return;
      const heading = root.querySelector('[data-chrome-region="story"] h1');
      const chrome = root.querySelector('[data-home-chrome]');
      const words = document.createRange();
      if (heading) words.selectNodeContents(heading);
      const box = boxOf(heading);
      const lines = [...(words.getClientRects?.() ?? [])];
      const title = box && { ...box, ...(lines.length > 0 && { left: Math.min(...lines.map((line) => line.left)), right: Math.max(...lines.map((line) => line.right)) }) };
      const photo = boxOf(root.querySelector('[data-photo-id][aria-hidden="false"] > picture'));
      const card = element.offsetWidth;
      // Where large text makes the chrome scroll, the title would move and leave it behind.
      const place: BadgePlace =
        !heading || !title || card <= 0 || (chrome && chromeOverflows(chrome.scrollHeight, chrome.clientHeight))
          ? { kind: 'none', dx: 0, dy: 0, scale: 0 }
          : badgePlace({
              view: { width: window.innerWidth, height: window.innerHeight },
              card,
              nav: boxOf(root.querySelector('[data-chrome-region="nav"]')),
              title,
              baseline: title.bottom - DESCENT * parseFloat(getComputedStyle(heading).fontSize),
              photo: photo && (photo.bottom <= title.top || photo.left >= title.right) ? photo : null,
            });
      element.style.setProperty('--badge-dx', `${place.dx}px`);
      element.style.setProperty('--badge-dy', `${place.dy}px`);
      element.style.setProperty('--badge-scale', String(place.scale));
      setPlaceKind(place.kind);
    };
    measure();
    void document.fonts?.ready.then(measure);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(root);
    // The title's widest line is counted in its own face's figures, so its box says when that's in.
    const heading = root.querySelector('[data-chrome-region="story"] h1');
    if (heading) observer?.observe(heading);
    for (const region of root.querySelectorAll('[data-chrome-region="nav"], [data-chrome-region="story"]')) observer?.observe(region);
    return () => {
      current = false;
      observer?.disconnect();
    };
  }, [showPortrait, copyKey]);

  // The copy's top, for the phone wash (HomeChrome.module.css), with or without a portrait. It's measured against the
  // scrim that paints it ([data-home-vignette], inside the stage's inset) and written there, again whenever Home, the
  // story or any of its copy changes size, and once the fonts are in, since a title that re-wraps in its own face
  // changes no box the observer watches (M2). New copy (`copyKey`) measures again and observes its own elements. When
  // the chrome scrolls, as large text can make it, the copy moves under a fixed scrim, so the hold covers the whole
  // print instead (M1). With the text enlarged Home's root says so too, and Black's wash then follows the copy as the
  // other themes' does (spec §10); at default text it doesn't. Where the title or the statement starts higher than
  // Dark's fixed phone wash holds it (copyAboveDarkWash()), Home's root says that too, and Dark's wash follows the copy
  // there; everywhere else, a chrome that scrolls included, Dark keeps today's wash.
  useLayoutEffect(() => {
    const story = document.querySelector('[data-chrome-region="story"]');
    const root = story?.closest('main');
    if (!story || !(root instanceof HTMLElement)) return;
    const scrim = root.querySelector<HTMLElement>('[data-home-vignette]') ?? root;
    const chrome = story.closest('[data-home-chrome]');
    const copy = () => [...story.querySelectorAll(':is(h1, h2, p, a)')];
    /** Where `element`'s top sits on the stage, as homeCopyTop() gives it, or null where it isn't there to measure. */
    const topOf = (stage: Box | null, element: Element | null) => {
      const box = boxOf(element);
      return stage && box ? homeCopyTop(stage, [box]) : null;
    };
    let written: string | null = null;
    let current = true;
    const measure = () => {
      if (!current) return;
      const stage = boxOf(scrim);
      const overflows = chrome instanceof HTMLElement && chromeOverflows(chrome.scrollHeight, chrome.clientHeight);
      const words = copy().map(boxOf).filter((box): box is Box => box !== null);
      // How far the words reach up the window, which a panorama stands clear of (HomeSequence.module.css).
      if (words.length > 0) root.style.setProperty('--home-words', `${Math.ceil(root.getBoundingClientRect().bottom - Math.min(...words.map((box) => box.top)))}px`);
      const top = overflows ? 0 : stage && homeCopyTop(stage, words);
      const value = top === null || top === undefined ? null : `${top}%`;
      if (value !== written) {
        if (value === null) scrim.style.removeProperty('--home-copy-top');
        else scrim.style.setProperty('--home-copy-top', value);
        written = value;
      }
      root.toggleAttribute('data-text-enlarged', textEnlarged(parseFloat(getComputedStyle(document.documentElement).fontSize)));
      root.toggleAttribute('data-copy-high', copyAboveDarkWash(topOf(stage, story.querySelector(':is(h1, h2)')), topOf(stage, story.querySelector('p'))));
    };
    measure();
    void document.fonts?.ready.then(measure);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    for (const element of [root, story, ...copy()]) observer?.observe(element);
    return () => {
      current = false;
      observer?.disconnect();
      scrim.style.removeProperty('--home-copy-top');
      root.style.removeProperty('--home-words');
      root.removeAttribute('data-text-enlarged');
      root.removeAttribute('data-copy-high');
    };
  }, [copyKey]);

  if (phase === 'settled' && !showPortrait) return null;

  return (
    <>
      {phase !== 'settled' && (
        <>
          {/* SVG Filter Definition (hidden, referenced by CSS) */}
          <svg style={{ position: 'absolute', width: 0, height: 0 }} aria-hidden="true">
            <defs>
              <filter id="grain-filter" x="0%" y="0%" width="100%" height="100%">
                {/* Fine fractal noise — outputs raw grain texture */}
                <feTurbulence
                  type="fractalNoise"
                  baseFrequency="0.8"
                  numOctaves={4}
                  stitchTiles="stitch"
                />
                <feColorMatrix type="saturate" values="0" />
              </filter>
            </defs>
          </svg>

          {/* Grain Overlay — covers viewport, hole expands via mask-image */}
          <motion.div
            className={styles.grainOverlay}
            data-home-opening=""
            style={{
              WebkitMaskImage: maskImage,
              maskImage: maskImage,
            }}
          >
            {/* Solid themed background */}
            <div className={styles.grainBackground} />
            {/* Grain texture layer — opacity controlled per theme in CSS */}
            <div className={styles.grainTexture} />
          </motion.div>

          {/* Ripple Glows — soft radial pulses, faded out as a group on exit */}
          <div
            className={styles.ripples}
            data-home-opening=""
            style={{
              opacity: ripplesExiting ? 0 : 1,
              transition: 'opacity 0.5s ease-out',
            }}
          >
            {ripples.map(id => (
              <motion.div
                key={id}
                style={{
                  position: 'fixed',
                  top: '50%',
                  left: '50%',
                  width: profileRadius * 2,
                  height: profileRadius * 2,
                  marginLeft: -profileRadius,
                  marginTop: -profileRadius,
                  borderRadius: '50%',
                  background: 'radial-gradient(circle, transparent 40%, var(--gah-ink) 55%, transparent 70%)',
                  filter: 'blur(8px)',
                  zIndex: 41,
                  pointerEvents: 'none' as const,
                }}
                initial={{ scale: 1, opacity: 0.3 }}
                animate={{ scale: 3.5, opacity: 0 }}
                transition={{ duration: 2, ease: 'easeOut' }}
                onAnimationComplete={() => handleRippleComplete(id)}
              />
            ))}
          </div>
        </>
      )}

      {/* The portrait: one element from the center to its place, so the handoff never restarts it. */}
      {showPortrait && (
        <motion.div
          ref={portraitRef}
          className={phase === 'settled' ? styles.badge : styles.portrait}
          style={{ transform: portraitTransform }}
          data-badge-place={placeKind}
          data-home-opening={phase === 'settled' ? undefined : ''}
          data-home-badge={phase === 'settled' ? '' : undefined}
          // Once the opening is over it's decoration: About has the portrait with its description, and here a screen reader
          // met it before the photograph, faded or not.
          aria-hidden={phase === 'settled' || undefined}
          data-landed={phase === 'settled' && landed ? '' : undefined}
        >
          <ProfilePicture portrait={portrait} still={reducedMotion} onUnusable={handleUnusable} />
        </motion.div>
      )}
    </>
  );
}
