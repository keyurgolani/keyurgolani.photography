'use client';

import React, { useState } from 'react';
import ResponsivePhoto from '../../components/ResponsivePhoto';
import type { AboutPortraitView } from '../../lib/siteConfig/portraitVariants';
import NameLine from './NameLine';
import styles from './about.module.css';

export interface ArtistPortraitProps {
  /** Null when the host's site config folder holds no usable portrait. */
  portrait: AboutPortraitView | null;
  name: string;
  alias?: string;
}

/**
 * The photo's width at each of about.module.css's layouts.
 */
export const PORTRAIT_SIZES = [
  // A very large screen: 41% of 110rem.
  '(min-width: 120rem) and (min-height: 70rem) 683px',
  // Wide: 41% of the layout inside its padding, which stops growing at 90rem.
  '(min-width: 64rem) min(38.3vw, 552px, max(224px, 80vh - 166px))',
  // Beside the words in a smaller window: a column of the layout.
  '(min-width: 30rem) and (orientation: landscape) min(352px, 36vw, 51vh)',
  // Stacked: the full width inside the page padding.
  '100vw',
].join(', ');

/**
 * The portrait in its paper frame, with the name and alias in a caption band
 * below the photo, in flow, so enlarged text can't cover the face. With no
 * portrait, or once one fails to load, the same frame holds a plain
 * panel with the name and alias set as text: no broken-image icon, and the
 * column keeps its size, so the page reads the same either way. The client
 * is needed only to notice a failed load. Nothing here tilts, scales, or transitions.
 */
export default function ArtistPortrait({ portrait, name, alias }: ArtistPortraitProps) {
  // ResponsivePhoto reports a failure once a failed AVIF file's WebP retry fails too, and catches one from before hydration.
  const [failed, setFailed] = useState(false);
  if (portrait === null || failed) {
    return (
      <div data-testid="about-portrait" className={`${styles.portrait} ${styles.fallback}`}>
        {/* The photo's box and its caption band, unseen, so the panel is the frame's size at any text size: the band wraps as the caption would. */}
        <div className={styles.fallbackSizer} aria-hidden="true">
          <div className={styles.photo} />
          <div className={styles.caption} data-caption={alias ? `${name} · ${alias}` : name} />
        </div>
        <p className={styles.fallbackName}>
          <span className={styles.fallbackFullName}>{name}</span>
          {/* The dot is for the text and screen readers: the alias shows on its own line. */}
          {alias ? (
            <span className={styles.fallbackAlias}>
              <span className="sr-only"> · </span>
              {alias}
            </span>
          ) : null}
        </p>
      </div>
    );
  }
  const { x, y } = portrait.focalPoint;
  return (
    <figure data-testid="about-portrait" className={styles.portrait}>
      <div className={styles.photo} style={{ '--portrait-focus': `${x}% ${y}%` } as React.CSSProperties}>
        <ResponsivePhoto
          asset={portrait.asset}
          alt={portrait.alt}
          sizes={PORTRAIT_SIZES}
          loading="eager"
          fetchPriority="high"
          preload
          className={styles.image}
          onError={() => setFailed(true)}
        />
      </div>
      <figcaption className={styles.caption}>
        <NameLine name={name} alias={alias} />
      </figcaption>
    </figure>
  );
}
