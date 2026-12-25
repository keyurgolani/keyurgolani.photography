'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, ViewTransition } from 'react';
import { V110_LANE } from '@/components/badgePlace';
import { coverTravelName, homeLeave } from '@/components/coverTravel';
import HeroReveal from '@/components/HeroReveal';
import { keepRoads } from '@/components/keepRoads';
import { useDocumentVisible } from '@/components/motion/useDocumentVisible';
import { usePrefersReducedMotion } from '@/components/motion/usePrefersReducedMotion';
import LinkPending from '@/components/site/LinkPending';
import SiteNav from '@/components/site/SiteNav';
import { useWhenBackOnline } from '@/components/site/onlineStatus';
import { useSiteRoutes } from '@/components/site/siteRoutesContext';
import { keyTaken, stepForKey } from '@/components/viewer/viewerKeys';
import type { HomeLoopSeries, HomeSeries, PublishedHome } from '@/lib/catalog/projections/home';
import type { AboutPortraitView } from '@/lib/siteConfig/portraitVariants';
import { HOME_RETURN_ATTRIBUTE, hasCompletedHomeHeroIntro, lastHomePlace, markHomeHeroIntroCompleted, rememberHomePlace, restoreHomeVisit, type HomePlace } from '@/utils/homeHeroCache';
import CatalogSequence from './CatalogSequence';
import HomeChromeController, { HomeChrome, HomeVignette } from './HomeChromeController';
import { homeLoopOf } from './homeLoop';
import HomeSequenceControls from './HomeSequenceControls';
import { NOTICE } from './homeChrome';
import { HOME_LOADING_TIMEOUT_MS } from './homeChromeConfig';
import { tinyCopyOf } from './tinyCopy';
import { useHomeChrome } from './useHomeChrome';
import { useHomePlayback, type HomePlayback } from './useHomePlayback';
import { useHomeRecords } from './useHomeRecords';
import { useHomeSwipe } from './useHomeSwipe';
import { useOneLineTitle } from './useOneLineTitle';
import { usePlaybackHolds } from './usePlaybackHolds';
import styles from './CatalogHome.module.css';

/**
 * Home, from one revision's PublishedHome and the later records
 * useHomeRecords() asks that same revision for (#6), and nothing else: no
 * photo list, no library scan, no shuffle. The featured series play as one
 * loop (v1.5.0), starting on the one the server picked: each in its authored
 * order from its opening photograph, then the next, inside #18's chrome,
 * which names the series on screen, with #2's playback as the only timer.
 * Nothing featured is the empty state, with no intro and the chrome held up
 * by #18's no-photo hold. Every prop ships to visitors, so it takes only the projection and
 * About's portrait view, whose URLs and alt About already shows.
 */
export default function CatalogHome(props: CatalogHomeProps) {
  // The server can't know this tab was here before, so its HTML is a first visit's, which hydrates as it is. Before that
  // paints, a tab that was starts over as coming back does, on the photograph and the Pause it left.
  const [restored, setRestored] = useState(false);
  useLayoutEffect(() => {
    if (restoreHomeVisit()) setRestored(true);
    document.documentElement.removeAttribute(HOME_RETURN_ATTRIBUTE);
  }, []);
  // Enter the series was pressed, and its page is on the way.
  const [entering, setEntering] = useState(false);
  const onEnter = useCallback(() => setEntering(true), []);
  return (
    <ViewTransition {...homeLeave(entering)}>
      <HomeVisit key={String(restored)} {...props} entering={entering} onEnter={onEnter} />
    </ViewTransition>
  );
}

interface CatalogHomeProps {
  home: PublishedHome;
  portrait?: AboutPortraitView | null;
  /** Starts with the photograph already open, for the curator's preview: a draft is there to be checked, not to welcome. */
  opened?: boolean;
}

interface EnteringProps {
  entering: boolean;
  onEnter: () => void;
}

function HomeVisit({ home, portrait = null, opened = false, entering, onEnter }: CatalogHomeProps & EnteringProps) {
  const series = home.featuredSeries;
  const key = `${home.catalogRevision} ${series?.id}`;
  // Coming back to Home in the same tab carries on from the photograph left on screen, whichever series this render
  // picked. Read once, as Home mounts, so a new revision or pick under a Home already open still starts over.
  const [arrival] = useState(() => ({ key, place: lastHomePlace() }));
  if (series === null) {
    return (
      <HomeChromeController initialLoading={false} initialIntro="settled" initialHomeState="empty" data-catalog-revision={home.catalogRevision}>
        <EmptyHome />
      </HomeChromeController>
    );
  }
  const introCompleted = opened || hasCompletedHomeHeroIntro();
  return (
    <HomeChromeController
      initialLoading={!introCompleted}
      initialIntro={introCompleted ? 'settled' : 'loading'}
      initialHomeState="ready"
      data-catalog-revision={home.catalogRevision}
    >
      {/* A new revision, or a new pick on the same one, starts over on its own opening photograph, so no screen mixes
          two revisions and the preload, the timer and the records all start from the photograph the server picked. */}
      <FeaturedHome key={key} revisionId={home.catalogRevision} opening={series} following={home.followingSeries} portrait={portrait} opened={opened} left={arrival.key === key ? arrival.place : null} entering={entering} onEnter={onEnter} />
    </HomeChromeController>
  );
}

function EmptyHome() {
  const { reportPhoto } = useHomeChrome();
  const routes = useSiteRoutes();
  // No photograph will come, so loading ends now and the no-photo hold keeps the navigation up.
  useEffect(() => {
    reportPhoto('none');
  }, [reportPhoto]);
  return (
    <HomeChrome
      nav={<SiteNav />}
      story={
        <div className={styles.story}>
          <h1 className={styles.title}>Nothing is featured right now.</h1>
          {/* #4's way on from here, the featured story's own link, under the heading, since there's no series to enter. */}
          <Link href={routes.workHref()} className={styles.work} data-glass="control">
            All bodies of work
            <LinkPending />
          </Link>
        </div>
      }
    />
  );
}

/** One featured series: nothing follows it. */
const NONE: readonly HomeLoopSeries[] = [];

/**
 * How many photographs the opening walk tries before Home says the
 * photographs can't be shown: #6's first-load cap of two full-size
 * photographs, so a dead media route costs two photographs rather than the
 * whole loop. Each costs its AVIF and, after the retry, its WebP, so four
 * file requests in a browser that takes AVIF. A photograph with no image files
 * costs no request and doesn't count. Retry tries two more.
 */
const OPENING_ATTEMPTS = 2;

/** How long Home waits on its first photograph, once the opening is over, before it says so: a quick one never flashes the word. */
const LOADING_NOTE_MS = 1000;

/** Automatic failures in a row that suspend playback until the visitor moves it, or presses Play. */
const SUSPEND_AFTER = 2;

const withoutId = (set: ReadonlySet<string>, id: string) => {
  if (!set.has(id)) return set;
  const next = new Set(set);
  next.delete(id);
  return next;
};

interface FeaturedHomeProps {
  revisionId: string;
  /** The series Home opens on, with the server's records. */
  opening: HomeSeries;
  /** The rest of the loop, in the order they play after it. */
  following?: readonly HomeLoopSeries[];
  portrait: AboutPortraitView | null;
  opened: boolean;
  /** Where the visitor left Home, when they're coming back to it. */
  left?: HomePlace | null;
}

/**
 * The featured loop, with #4's failure policy. A slide commits once its image
 * decodes. Each move waits on its photograph, and each commit gets a full
 * interval. When a photograph fails:
 * - before anything is on screen, the opening walk tries the next one, inside
 *   loading, and after OPENING_ATTEMPTS failed image requests Home is
 *   `image-unavailable`, with the story, Retry and the controls;
 * - on Home's own move, it skips to the next at once, and SUSPEND_AFTER in a
 *   row suspend playback with a polite note, until the visitor's own move or a
 *   Retry lands, or they press Play;
 * - on the visitor's move, or while Home is paused or held, it says which
 *   photograph, with Retry and Skip, which stay until a move lands.
 * A failure belongs to its visit: a move away clears it. The connection coming
 * back tries what failed again, and a suspended slideshow plays on. When a focused Retry
 * or Skip leaves because its move landed, focus goes to the Previous or Next
 * that started the move (Next, for Skip), else to "Enter the series".
 */
function FeaturedHome({ revisionId, opening, following = NONE, portrait, opened, left = null, entering, onEnter }: FeaturedHomeProps & EnteringProps) {
  const { reportPhoto, reportIntro, reportHomeState, reportAct, loading, openingPressed, hold, release } = useHomeChrome();
  const routes = useSiteRoutes();
  const visible = useDocumentVisible();
  const [isSettled, setIsSettled] = useState(() => opened || hasCompletedHomeHeroIntro());
  // Opened from another page here, whose menu already said whose site it is, so the opening is only the way in. The page
  // the browser itself opens mounts before ThemeProvider marks it hydrated.
  const [fromInside] = useState(() => typeof document !== 'undefined' && document.documentElement.hasAttribute('data-hydrated'));
  /** Something has committed: the opening walk is over. */
  const [shown, setShown] = useState(false);
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const [attempts, setAttempts] = useState<Readonly<Record<string, number>>>({});
  /** The photograph whose attempt last ended, by committing or failing: the timer waits on anything else. */
  const [settledId, setSettledId] = useState<string | null>(null);
  /** The visitor's failure note, held until a move lands, so Retry and Skip stay while theirs loads. */
  const [noticeId, setNoticeId] = useState<string | null>(null);
  const [suspended, setSuspended] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  // Every featured series in play order, from the opening photograph, so the sequence starts at its first position.
  const loop = useMemo(() => homeLoopOf([opening, ...following]), [opening, following]);
  const photoIds = loop.photoIds;
  const seriesIds = useMemo(() => new Map([...loop.seriesOf].map(([photoId, entry]) => [photoId, entry.id] as const)), [loop]);
  // Where Home starts: the photograph it was left on, while this revision still plays it, else the opening one. Its record
  // comes along, so it's on screen at once. One from another revision is never used.
  const [start] = useState(() => {
    const at = left?.revisionId === revisionId ? photoIds.indexOf(left.photo.id) : -1;
    return at > 0 && left ? { index: at, records: [...opening.records, left.photo] } : { index: 0, records: opening.records };
  });
  const playback = useHomePlayback({ photoIds, ready: shown && isSettled, initialIndex: start.index, settledPhotoId: settledId });
  const pointerHandlers = usePlaybackHolds(playback.setHold);
  // The opening walk asks for no window past the photograph it tries, so a dead media route costs one request (#6).
  const walking = !shown && playback.moves > 0;
  // The server sent three records; the rest arrive as Home moves, from the revision it rendered (#6).
  const { records: photos, failed: recordFailed, retry: retryRecord } = useHomeRecords({ revisionId, photoIds, seriesOf: seriesIds, initial: start.records, index: playback.index, ahead: !walking });

  const currentId = photoIds[playback.index];
  // The title, statement, link and position name the photograph on screen, which stays up until the next decodes.
  const [shownId, setShownId] = useState<string | undefined>(photoIds[start.index]);
  const series = (shownId !== undefined && loop.seriesOf.get(shownId)) || opening;
  const placeOf = useCallback((photoId: string) => {
    const entry = loop.seriesOf.get(photoId) ?? opening;
    return { entry, position: Math.max(0, entry.photoIds.indexOf(photoId)), count: entry.photoIds.length };
  }, [loop, opening]);
  // The photograph takes the cover's name only once it's on its way there, so nothing else sends it flying.
  const travelName = entering && shownId !== undefined && series.coverPhotoId === shownId ? coverTravelName(series.slug) : undefined;
  const onScreen = placeOf(shownId ?? currentId ?? opening.openingPhotoId);
  const slideLabel = useCallback((photoId: string) => {
    const { position, count } = placeOf(photoId);
    return `${position + 1} of ${count}`;
  }, [placeOf]);
  // The carousel's live region names a series it crosses into, with the slide, as one message (#4).
  const seriesOfPhoto = useCallback((photoId: string) => placeOf(photoId).entry, [placeOf]);

  const current = currentId === undefined ? undefined : photos.get(currentId);
  // A record still on its way isn't a failure: the photograph before it stays on screen meanwhile.
  const currentRecordFailed = currentId !== undefined && recordFailed.has(currentId);
  const currentFailed = currentId !== undefined && (failed.has(currentId) || currentRecordFailed || current?.image === null);

  const handleImageFailed = useCallback((photoId: string) => {
    setFailed((set) => (set.has(photoId) ? set : new Set(set).add(photoId)));
  }, []);

  /** The move whose failure was last decided, so each visit to a photograph decides once, and again after a Retry. */
  const handled = useRef<number | null>(null);
  const autoFailures = useRef(0);
  /** The opening walk's image requests that failed, toward OPENING_ATTEMPTS, and the photographs it has tried. */
  const walkRequests = useRef(0);
  const walkTried = useRef(0);

  // Past the opening with nothing on screen but a stand-in, so Home says the photograph is still coming.
  const awaitingFirst = isSettled && !shown && !unavailable;
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!awaitingFirst) return;
    const timer = setTimeout(() => setLate(true), LOADING_NOTE_MS);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [awaitingFirst]);

  const note = unavailable
    ? 'These photographs didn’t load.'
    : suspended
      ? 'Some photographs didn’t load.'
      : noticeId !== null
        ? noticeText(placeOf(noticeId), series.id)
        : null;

  // A failure decides once per visit to a photograph, and again after a Retry.
  useEffect(() => {
    if (!currentFailed || currentId === undefined || handled.current === playback.moves) return;
    handled.current = playback.moves;
    setSettledId(currentId);
    if (!shown) {
      // The visitor's own move from image-unavailable isn't part of the first load: it stays there, and Next goes on.
      if (unavailable && playback.source === 'manual') return;
      // The opening walk: nothing is on screen, so try the next photograph, inside loading, up to OPENING_ATTEMPTS image
      // requests. A photograph with no image files asked for nothing.
      walkTried.current += 1;
      if (current?.image !== null && playback.source !== 'manual') walkRequests.current += 1;
      if (walkRequests.current >= OPENING_ATTEMPTS || walkTried.current >= photoIds.length || photoIds.length < 2) {
        if (!unavailable) {
          setUnavailable(true);
          reportPhoto('none');
        }
      } else {
        playback.skipFailed('opening');
      }
      return;
    }
    if (skipsOnItsOwn(playback)) {
      autoFailures.current += 1;
      if (autoFailures.current >= SUSPEND_AFTER) setSuspended(true);
      else playback.skipFailed('auto');
      return;
    }
    setNoticeId(currentId);
  }, [currentFailed, currentId, current, shown, unavailable, photoIds.length, playback, reportPhoto]);

  // The note is about the visitor's own move, and a stalled photograph's comes after the controls have gone, so it brings
  // them back and keeps them until a move lands.
  const noticed = noticeId !== null;
  useEffect(() => {
    if (!noticed) return;
    hold(NOTICE);
    return () => release(NOTICE);
  }, [noticed, hold, release]);

  // A failure belongs to the visit it happened on: once a move leaves the photograph, it's cleared and its image
  // remounts, so coming back fetches it again instead of skipping a photograph that may load fine now.
  const lastId = useRef(currentId);
  useEffect(() => {
    const left = lastId.current;
    lastId.current = currentId;
    if (left === undefined || left === currentId) return;
    setFailed((set) => {
      if (!set.has(left)) return set;
      setAttempts((attempt) => ({ ...attempt, [left]: (attempt[left] ?? 0) + 1 }));
      return withoutId(set, left);
    });
  }, [currentId]);

  useEffect(() => {
    reportHomeState(unavailable ? 'image-unavailable' : 'ready');
  }, [reportHomeState, unavailable]);

  // #18's loading bound, once something is on screen: a move whose photograph is still loading at HOME_LOADING_TIMEOUT_MS
  // counts as failed, so a stalled media route never stops Home now that each move waits on its commit. The image keeps
  // loading, and lands if it arrives while it's still the one Home is on. The opening has no such bound: #18 ends
  // loading at it, and the photograph still shows when it comes.
  // It counts only time the tab is visible, from the move, so a frozen background tab doesn't fire it on return.
  const waitingOn = shown && currentId !== undefined && currentId !== settledId && !currentFailed ? currentId : null;
  const bound = useRef({ key: '', elapsed: 0 });
  useEffect(() => {
    if (waitingOn === null) return;
    const key = `${playback.moves} ${waitingOn}`;
    if (bound.current.key !== key) bound.current = { key, elapsed: 0 };
    if (!visible) return;
    const start = Date.now();
    const timer = setTimeout(() => handleImageFailed(waitingOn), Math.max(0, HOME_LOADING_TIMEOUT_MS - bound.current.elapsed));
    return () => {
      clearTimeout(timer);
      if (bound.current.key === key) bound.current.elapsed += Date.now() - start;
    };
  }, [waitingOn, playback.moves, visible, handleImageFailed]);

  // Suspension holds the timer, without touching the visitor's Pause or Play.
  const { setHold } = playback;
  useEffect(() => {
    setHold('auto-suspended', suspended);
  }, [setHold, suspended]);

  // Focus: the Previous or Next that started the visitor's move, and the actions it should come back from.
  const origin = useRef<'prev' | 'next' | null>(null);
  /** The arrow the visitor's latest move went by, by a press, a key or a swipe. */
  const [way, setWay] = useState<'prev' | 'next'>('next');
  const previousRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const enterRef = useRef<HTMLAnchorElement>(null);
  const copyRef = useRef<HTMLDivElement>(null);
  useOneLineTitle(copyRef, series.title);
  const skipRef = useRef<HTMLButtonElement>(null);
  /** Retry or Skip had focus as they left: a move landed under them. */
  const focusLeft = useRef(false);
  const handleActionsLeft = useCallback(() => {
    focusLeft.current = true;
  }, []);
  /** Retry alone had focus as it left, with Skip staying: its record came back with nothing to fetch. */
  const retryLeft = useRef(false);
  const handleRetryLeft = useCallback(() => {
    retryLeft.current = true;
  }, []);
  /** A Retry is on its way: its landing ends a suspension, as the visitor's move does. */
  const retried = useRef(false);

  const commit = useLatest((photoId: string) => {
    setFailed((set) => withoutId(set, photoId));
    setSettledId(photoId);
    autoFailures.current = 0;
    walkRequests.current = 0;
    walkTried.current = 0;
    if (playback.source === 'manual' || !shown || retried.current) setSuspended(false);
    retried.current = false;
    setNoticeId(null);
    setUnavailable(false);
    const photo = photos.get(photoId);
    if (photo) rememberHomePlace({ revisionId, photo });
    if (shown) return;
    // The first photograph on screen ends loading, marks the intro done for the tab, and releases any no-photo hold.
    setShown(true);
    markHomeHeroIntroCompleted();
    reportPhoto('shown');
  });
  const handleImageReady = useCallback((photoId: string) => commit.current(photoId), [commit]);

  const retry = useCallback(() => {
    if (currentId === undefined) return;
    // The attempt starts over, so the timer waits on it and its result decides again.
    handled.current = null;
    walkRequests.current = 0;
    walkTried.current = 0;
    retried.current = true;
    bound.current = { key: '', elapsed: 0 };
    setSettledId(null);
    if (currentRecordFailed) {
      retryRecord(currentId);
      return;
    }
    setAttempts((attempt) => ({ ...attempt, [currentId]: (attempt[currentId] ?? 0) + 1 }));
    setFailed((set) => withoutId(set, currentId));
  }, [currentId, currentRecordFailed, retryRecord]);

  // The connection is back: what failed is asked for again, the photographs fetched ahead included, or the slideshow
  // would skip those too. A suspension was only ever the failures', so it goes, and a Pause stays.
  const comeBack = useCallback(() => {
    if (suspended) {
      autoFailures.current = 0;
      setSuspended(false);
    }
    // A photograph with no image files has nothing to ask for.
    if (currentFailed && current?.image !== null) retry();
    const ahead = [...failed].filter((id) => id !== currentId);
    setAttempts((attempt) => ({ ...attempt, ...Object.fromEntries(ahead.map((id) => [id, (attempt[id] ?? 0) + 1])) }));
    setFailed(new Set());
    recordFailed.forEach(retryRecord);
  }, [suspended, currentFailed, current, currentId, failed, recordFailed, retry, retryRecord]);
  useWhenBackOnline(suspended || currentFailed || failed.size > 0 || recordFailed.size > 0, comeBack);

  const prev = useCallback(() => {
    origin.current = 'prev';
    setWay('prev');
    reportAct();
    playback.prev();
  }, [playback, reportAct]);
  const next = useCallback(() => {
    origin.current = 'next';
    setWay('next');
    reportAct();
    playback.next();
  }, [playback, reportAct]);
  // Left and Right move as the arrows on screen do, by the Viewer's own rule, once the opening is over. The controller
  // shows the controls for any key, so the position says what moved. While the theme menu is open they're its keys.
  const { isMenuOpen } = useHomeChrome();
  useEffect(() => {
    if (!isSettled || isMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const step = stepForKey(event, false);
      if (step === null) return;
      event.preventDefault();
      if (step === 'previous') prev();
      else next();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isSettled, isMenuOpen, prev, next]);
  // A swipe across the photograph is Previous or Next, once the opening is over. The buttons stay, so nothing needs one.
  const insideRef = useRef<HTMLDivElement>(null);
  useHomeSwipe(insideRef, { enabled: isSettled, onStep: (step) => (step === 'previous' ? prev() : next()) });
  // Leaving, Home keeps a tiny copy of the photograph on screen, since only the opening one's record comes with an LQIP:
  // coming back draws it under the photograph while that decodes, so there's no blank frame. A layout effect's cleanup
  // runs while the image is still in the document.
  useLayoutEffect(() => {
    const inside = insideRef.current;
    return () => {
      const last = lastHomePlace();
      const image = last?.photo.image;
      if (!last || !image || image.lqip) return;
      const lqip = tinyCopyOf(inside?.querySelector<HTMLImageElement>(`[data-photo-id="${last.photo.id}"] img`));
      if (lqip) rememberHomePlace({ ...last, photo: { ...last.photo, image: { ...image, lqip } } });
    };
  }, []);
  // Skip moves on as Next does, so focus comes back to Next once it lands, whichever control started the move before.
  const skip = useCallback(() => {
    origin.current = 'next';
    setWay('next');
    playback.next();
  }, [playback]);
  // Home's own moves start nothing the visitor would come back to.
  useEffect(() => {
    if (playback.source !== 'manual') origin.current = null;
  }, [playback.source, playback.moves]);

  // Suspended, the playback button offers Play, which takes the slideshow up again a full interval later.
  const togglePlayback = useCallback(() => {
    reportAct();
    if (!suspended) {
      playback.togglePlayback();
      return;
    }
    autoFailures.current = 0;
    setSuspended(false);
    if (!playback.wantsPlay) playback.togglePlayback();
  }, [suspended, playback, reportAct]);

  // Space is Pause and Play too, unless a control has focus, whose own key it is. The controls show for any key, so the
  // button says what it did. Where the button does nothing, neither does Space.
  const reducedMotion = usePrefersReducedMotion();
  const spacePlays = isSettled && !isMenuOpen && !unavailable && !reducedMotion && photoIds.length > 1;
  useEffect(() => {
    if (!spacePlays) return;
    const onSpace = (event: KeyboardEvent) => {
      if (event.key !== ' ' || keyTaken(event) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.target instanceof Element && event.target.closest('a, button, input, select, textarea, [contenteditable]')) return;
      event.preventDefault();
      togglePlayback();
    };
    document.addEventListener('keydown', onSpace);
    return () => document.removeEventListener('keydown', onSpace);
  }, [spacePlays, togglePlayback]);

  // Retry and Skip stay from the failure until a move lands, so a focused one never leaves while its own move loads.
  const showActions = !unavailable && (suspended || noticeId !== null);
  // A photograph with no derivative set has nothing to fetch again.
  const showRetry = unavailable || (showActions && current?.image !== null);
  // When Retry or Skip held focus and left because a move landed, focus goes back where the move started, in the same
  // commit, so #18's keyboard-focus hold never drops.
  useLayoutEffect(() => {
    if (focusLeft.current) {
      focusLeft.current = false;
      retryLeft.current = false;
      const back = origin.current === 'prev' ? previousRef.current : origin.current === 'next' ? nextRef.current : null;
      (back ?? enterRef.current)?.focus();
      return;
    }
    if (retryLeft.current) {
      retryLeft.current = false;
      (skipRef.current ?? nextRef.current ?? enterRef.current)?.focus();
    }
  });

  const focusNext = useCallback(() => nextRef.current?.focus(), []);
  const handleSettled = useCallback(() => setIsSettled(true), []);
  const announce = playback.source === 'manual' ? 'polite' : 'off';
  // The visitor's own move, while the photograph before stays up in its place: the arrow says it was heard.
  const moving = playback.source === 'manual' && waitingOn !== null && waitingOn !== shownId;

  return (
    <div ref={insideRef} className="contents" data-playback={playback.playbackState}>
      {/* The intro is Home's loading state on a first visit with motion, and leaves About's portrait as the badge. */}
      <HeroReveal isLoading={loading} onSettled={handleSettled} onPhaseChange={reportIntro} portrait={portrait} copyKey={series.id} brief={fromInside} pressed={openingPressed} />

      {/* This layer takes the pointer instead of the photograph, so a drag or a long press never picks up the image. */}
      <div className="absolute inset-0 z-0 [&>*]:pointer-events-none">
        <CatalogSequence
          photoIds={photoIds}
          photos={photos}
          recordsFailed={recordFailed}
          failed={failed}
          index={playback.index}
          openingId={opening.openingPhotoId}
          playbackState={playback.playbackState}
          attempts={attempts}
          label={series.title}
          slideLabel={slideLabel}
          seriesOf={seriesOfPhoto}
          announce={announce}
          onImageReady={handleImageReady}
          onImageFailed={handleImageFailed}
          onShownChange={setShownId}
          travelName={travelName}
        />
      </div>

      <HomeVignette />
      <HomeChrome
        nav={<SiteNav />}
        story={
          <div className={styles.story}>
            <div
              ref={copyRef}
              className={styles.copy}
              data-badge-lane={portrait ? '' : undefined}
              style={portrait ? ({ '--badge-lane': `${V110_LANE}px` } as React.CSSProperties) : undefined}
            >
              <span className={styles.panel} aria-hidden="true" data-chrome-panel="" />
              <h1 className={styles.title}>{keepRoads(series.title)}</h1>
              {series.shortStatement !== null && <p className={styles.statement}>{keepRoads(series.shortStatement)}</p>}
            </div>
            <Link ref={enterRef} href={series.href} className={styles.enter} onNavigate={onEnter}>
              Enter the series
              <LinkPending />
            </Link>
            {/* #4's secondary way on, to every series rather than this one. Its href is the site's, so a preview keeps it. */}
            <Link href={routes.workHref()} className={styles.work} data-glass="control">
              All bodies of work
              <LinkPending />
            </Link>
          </div>
        }
        sequence={
          <div className={styles.sequence}>
            <div role="status" className={styles.failure} data-failed={note !== null ? '' : undefined} data-glass={note !== null ? 'note' : undefined}>
              {note !== null && <p>{note}</p>}
              {/* Shown where the position goes, so nothing moves for it. Read from here. */}
              {late && <p className="sr-only">Loading</p>}
            </div>
            {(showActions || unavailable) && (
              <FailureActions onLeftWithFocus={handleActionsLeft}>
                {showRetry && <RetryButton onClick={retry} onLeftWithFocus={handleRetryLeft} />}
                {showActions && photoIds.length > 1 && (
                  <button ref={skipRef} type="button" className={styles.action} data-glass="control" onClick={skip}>
                    Skip
                  </button>
                )}
              </FailureActions>
            )}
            {/* Kept on image-unavailable too: Next is the visitor's own way on, and focus on a control never drops. */}
            <HomeSequenceControls
              index={onScreen.position}
              count={onScreen.count}
              loading={late}
              steps={photoIds.length}
              uncounted={unavailable}
              photoHref={shown && shownId !== undefined ? routes.photoHref(onScreen.entry.slug, shownId) : undefined}
              wantsPlay={playback.wantsPlay && !suspended}
              unplayable={unavailable}
              onPlaybackLeftWithFocus={focusNext}
              onPrev={prev}
              onNext={next}
              onTogglePlayback={togglePlayback}
              busy={moving ? way : undefined}
              previousRef={previousRef}
              nextRef={nextRef}
              {...pointerHandlers}
            />
          </div>
        }
      />
    </div>
  );
}

/**
 * Retry and Skip. As they leave the document, which a landed move does, they
 * say whether one of them had focus: React runs this cleanup before it removes
 * them, so focus is still inside.
 */
function FailureActions({ children, onLeftWithFocus }: { children: React.ReactNode; onLeftWithFocus: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    return () => {
      if (element?.contains(document.activeElement)) onLeftWithFocus();
    };
  }, [onLeftWithFocus]);
  return (
    <div ref={ref} className={styles.failureActions}>
      {children}
    </div>
  );
}

/** Retry, which says as it leaves alone, with focus, so focus can go to Skip instead of the body. */
function RetryButton({ onClick, onLeftWithFocus }: { onClick: () => void; onLeftWithFocus: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    return () => {
      if (element !== null && element === document.activeElement) onLeftWithFocus();
    };
  }, [onLeftWithFocus]);
  return (
    <button ref={ref} type="button" className={styles.action} data-glass="control" onClick={onClick}>
      Try again
    </button>
  );
}

/** Home moves past a failure on its own only on its own move, while it's playing. */
function skipsOnItsOwn(playback: Pick<HomePlayback, 'source' | 'advancing'>): boolean {
  return playback.source === 'auto' && playback.advancing;
}

/**
 * "Photograph 5 of 12 didn’t load.", naming the series when it isn't the one on screen. A sentence, said aloud too, so its
 * numbers are plain.
 */
function noticeText({ entry, position, count }: { entry: HomeLoopSeries; position: number; count: number }, seriesOnScreen: string): string {
  return `Photograph ${position + 1} of ${count}${entry.id !== seriesOnScreen ? ` in ${entry.title}` : ''} didn’t load.`;
}

/** A ref that always holds this render's `value`, for a callback that must stay the same across renders. */
function useLatest<T>(value: T) {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}
