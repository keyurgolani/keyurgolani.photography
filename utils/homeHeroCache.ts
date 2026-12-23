import type { HomePhoto } from '@/lib/catalog/projections/home';

// Module memory, so it lasts through client navigation in a tab and a reload forgets it.
let heroIntroCompleted = false;
let playbackPaused = false;

export function hasCompletedHomeHeroIntro() {
  return heroIntroCompleted;
}

export function markHomeHeroIntroCompleted() {
  heroIntroCompleted = true;
}

/** Whether the visitor paused the slideshow. Only a Pause is remembered, never a Play. */
export function isHomePlaybackPaused() {
  return playbackPaused;
}

export function rememberHomePlaybackPaused(paused: boolean) {
  playbackPaused = paused;
}

/** The photograph last on screen on Home, with the record that shows it and the revision that record is from. */
export interface HomePlace {
  revisionId: string;
  photo: HomePhoto;
}

let place: HomePlace | null = null;

/** Where the visitor left Home, so coming back carries on from there. */
export function lastHomePlace() {
  return place;
}

export function rememberHomePlace(next: HomePlace) {
  place = next;
}
