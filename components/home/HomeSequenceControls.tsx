'use client';

import React, { useId, useLayoutEffect, useRef } from 'react';
import { ArrowLeft, ArrowRight, Pause, Play } from 'lucide-react';
import { LONE_ICON, WORD_ICON } from '../iconSizes';
import IntentPrefetchLink from '../IntentPrefetchLink';
import LinkPending from '../site/LinkPending';
import { usePrefersReducedMotion } from '../motion/usePrefersReducedMotion';
import { positionLabel, positionRoom } from '../positionLabel';
import styles from './HomeSequenceControls.module.css';

interface HomeSequenceControlsProps {
  /** The position shown, from 0, and what it's out of: the photograph's place in its own series. */
  index: number;
  count: number;
  /** The first photograph is still on its way: the word stands where the position goes. The caller says it to a screen reader. */
  loading?: boolean;
  /** How many photographs Previous and Next move through, when that isn't `count`: Home's loop of featured series. Under two, no controls. */
  steps?: number;
  /** No photograph is on screen, so there's no position to show. */
  uncounted?: boolean;
  /** The photograph on screen, large on a page of its own: the position links to it. */
  photoHref?: string;
  /** From useHomePlayback. It alone picks the button's name, so holds and hidden tabs never change it. */
  wantsPlay: boolean;
  /** Nothing is playing or could, so there's no Pause or Play. */
  unplayable?: boolean;
  /** Pause or Play left with focus on it, for a caller to give it a place. */
  onPlaybackLeftWithFocus?: () => void;
  onPrev: () => void;
  onNext: () => void;
  onTogglePlayback: () => void;
  /** The arrow whose move is still waiting on its photograph. The position stays on the one on screen, and softens. */
  busy?: 'prev' | 'next';
  onPointerEnter?: (event: React.PointerEvent<HTMLDivElement>) => void;
  onPointerLeave?: (event: React.PointerEvent<HTMLDivElement>) => void;
  /** Previous and Next, for a caller that gives focus back to the one that started a move (#4). */
  previousRef?: React.Ref<HTMLButtonElement>;
  nextRef?: React.Ref<HTMLButtonElement>;
}

/**
 * Previous, the position, Next, and Pause or Play for Home's slideshow. They
 * sit in the chrome layer, never in the slide stack, and stay in the keyboard
 * order whether or not the chrome is showing.
 */
const HomeSequenceControls: React.FC<HomeSequenceControlsProps> = ({
  index,
  count,
  loading = false,
  steps = count,
  uncounted = false,
  photoHref,
  wantsPlay,
  unplayable = false,
  onPlaybackLeftWithFocus,
  onPrev,
  onNext,
  onTogglePlayback,
  busy,
  onPointerEnter,
  onPointerLeave,
  previousRef,
  nextRef,
}) => {
  const reducedMotion = usePrefersReducedMotion();
  const hintId = useId();

  if (steps < 2) return null;

  return (
    <div
      role="group"
      aria-label="Slideshow"
      className={styles.controls}
      data-glass="dock"
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      <div className={styles.row}>
        <button ref={previousRef} type="button" className={styles.button} aria-label="Previous photograph" aria-busy={busy === 'prev' || undefined} onClick={onPrev}>
          <ArrowLeft {...LONE_ICON} aria-hidden="true" />
        </button>
        {/* As the Viewer's (#4, #7): 7 / 12, 7 / 115, with room for 115 / 115. */}
        <span className={styles.position} style={positionRoom(count)} hidden={uncounted} aria-hidden={loading || undefined}>
          {loading ? (
            'Loading'
          ) : photoHref === undefined ? (
            positionLabel(index + 1, count)
          ) : (
            <IntentPrefetchLink href={photoHref} className={styles.button} aria-label={`${positionLabel(index + 1, count)}, open this photograph`}>
              {positionLabel(index + 1, count)}
              <LinkPending />
            </IntentPrefetchLink>
          )}
        </span>
        <button ref={nextRef} type="button" className={styles.button} aria-label="Next photograph" aria-busy={busy === 'next' || undefined} onClick={onNext}>
          <ArrowRight {...LONE_ICON} aria-hidden="true" />
        </button>
        {!unplayable && (
          <PlaybackButton wantsPlay={wantsPlay} hintId={reducedMotion ? hintId : undefined} onClick={onTogglePlayback} onLeftWithFocus={onPlaybackLeftWithFocus} />
        )}
      </div>
      {reducedMotion && !unplayable && (
        <span id={hintId} className={styles.hint}>
          Off with reduced motion
        </span>
      )}
    </div>
  );
};

/** Pause or Play. With a hint, which says why, it does nothing: aria-disabled, not disabled, keeps it in the keyboard order. */
function PlaybackButton({ wantsPlay, hintId, onClick, onLeftWithFocus }: { wantsPlay: boolean; hintId?: string; onClick: () => void; onLeftWithFocus?: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const left = useRef(onLeftWithFocus);
  useLayoutEffect(() => {
    left.current = onLeftWithFocus;
  });
  // React runs this cleanup before it removes the button, so focus is still on it.
  useLayoutEffect(() => {
    const element = ref.current;
    return () => {
      if (element !== null && element === document.activeElement) left.current?.();
    };
  }, []);
  return (
    <button
      ref={ref}
      type="button"
      className={`${styles.button} ${styles.playback}`}
      aria-label={wantsPlay ? 'Pause slideshow' : 'Play slideshow'}
      aria-disabled={hintId ? 'true' : undefined}
      aria-describedby={hintId}
      onClick={hintId ? undefined : onClick}
    >
      {wantsPlay ? <Pause {...WORD_ICON} aria-hidden="true" /> : <Play {...WORD_ICON} aria-hidden="true" />}
      <span className={styles.label}>
        <span>{wantsPlay ? 'Pause' : 'Play'}</span>
      </span>
    </button>
  );
}

export default HomeSequenceControls;
