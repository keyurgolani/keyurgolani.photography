import type { HomePhoto } from '@/lib/catalog/projections/home';

// Module memory, so it lasts through client navigation in a tab. The tab's own storage keeps a copy, so a reload, or Back
// from another site, comes back to it too (restoreHomeVisit()).
let heroIntroCompleted = false;
let playbackPaused = false;

/** The photograph last on screen on Home, with the record that shows it and the revision that record is from. */
export interface HomePlace {
  revisionId: string;
  photo: HomePhoto;
}

let place: HomePlace | null = null;

/** Its key names the shape of what it holds: a change to HomePhoto that an old record would break takes a new number. */
const VISIT_KEY = 'home-visit-1';
/** Home's own address. A curator's preview of Home shares the tab's storage, and neither reads nor writes it. */
const HOME_PATH = '/';

function keep() {
  if (typeof window === 'undefined' || !heroIntroCompleted || window.location.pathname !== HOME_PATH) return;
  try {
    sessionStorage.setItem(VISIT_KEY, JSON.stringify({ paused: playbackPaused, place }));
  } catch {
    // No storage, or none left: this visit is remembered until the page reloads, as before.
  }
}

/** Takes up this tab's earlier visit after a full page load. Says whether there was one to take up. */
export function restoreHomeVisit(): boolean {
  if (heroIntroCompleted || window.location.pathname !== HOME_PATH) return false;
  try {
    const kept = JSON.parse(sessionStorage.getItem(VISIT_KEY) ?? 'null') as { paused?: unknown; place?: HomePlace | null } | null;
    if (!kept) return false;
    heroIntroCompleted = true;
    playbackPaused = kept.paused === true;
    place = kept.place?.photo?.id && kept.place.photo.image?.variants ? kept.place : null;
    return true;
  } catch {
    return false;
  }
}

/** Set on <html> before first paint when there is a visit to take up, so the opening's cover never shows (HomeChrome.module.css). */
export const HOME_RETURN_ATTRIBUTE = 'data-home-return';

/** Runs in <head>, on every page, and does nothing off Home. */
export const HOME_RETURN_SCRIPT = `(function(){try{if(location.pathname==='${HOME_PATH}'&&sessionStorage.getItem('${VISIT_KEY}'))document.documentElement.setAttribute('${HOME_RETURN_ATTRIBUTE}','')}catch(e){}})()`;

export function hasCompletedHomeHeroIntro() {
  return heroIntroCompleted;
}

export function markHomeHeroIntroCompleted() {
  heroIntroCompleted = true;
  keep();
}

/** Whether the visitor paused the slideshow. Only a Pause is remembered, never a Play. */
export function isHomePlaybackPaused() {
  return playbackPaused;
}

export function rememberHomePlaybackPaused(paused: boolean) {
  playbackPaused = paused;
  keep();
}

/** Where the visitor left Home, so coming back carries on from there. */
export function lastHomePlace() {
  return place;
}

export function rememberHomePlace(next: HomePlace) {
  place = next;
  keep();
}
