import React from 'react';
import ExternalLinks from '../../components/ExternalLinks';
import { keepRoads } from '../../components/keepRoads';
import type { ArtistProfile, ExternalDestination } from '../../data/artist';
import { curly } from '../../lib/site/curly';
import type { AboutPortraitView } from '../../lib/siteConfig/portraitVariants';
import ArtistPortrait from './ArtistPortrait';
import styles from './about.module.css';

export interface AboutViewProps {
  profile: ArtistProfile;
  /** The host's portrait, or null for the no-photo layout. */
  portrait: AboutPortraitView | null;
  destinations: ExternalDestination[];
}

/**
 * About on Light Takes Shape paper. Inside main the DOM order is the reading
 * order at every width: the portrait (or the name panel, without one), the
 * statement heading, its paragraphs, any biography, then the external links.
 * The CSS never reorders it. The profile's words stay as typed in data/artist.ts and are curled here (curly()).
 */
export default function AboutView({ profile, portrait, destinations }: AboutViewProps) {
  const { name, alias } = profile;
  return (
    <main data-surface="about" data-page-name="About" className={styles.root}>
      <div className={styles.layout}>
        <ArtistPortrait portrait={portrait} name={name} alias={alias} />
        <article className={styles.article}>
          <h1 data-testid="about-heading" className={styles.heading}>
            {curly(profile.statementHeading)}
          </h1>
          {profile.statementParagraphs.map((text, index) => (
            <p key={index} className={styles.paragraph}>
              {keepRoads(curly(text))}
            </p>
          ))}
          {profile.shortBiography ? <p className={`${styles.paragraph} ${styles.biography}`}>{keepRoads(curly(profile.shortBiography))}</p> : null}
          <div className={styles.links}>
            <ExternalLinks destinations={destinations} />
          </div>
        </article>
      </div>
    </main>
  );
}
