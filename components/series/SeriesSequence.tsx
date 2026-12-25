'use client';

import Link from 'next/link';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { bringIntoRoom, px } from '@/components/bringIntoRoom';
import { keepRoads } from '@/components/keepRoads';
import LinkPending from '@/components/site/LinkPending';
import { useSiteRoutes } from '@/components/site/siteRoutesContext';
import { skip } from '@/components/site/skip';
import { photoEntryName } from '@/lib/a11y/photoName';
import type { SeriesChapter, SeriesEntry } from '@/lib/catalog/projections/series';
import { SERIES_PAGE_SIZE, sequenceSections } from '@/lib/catalog/series-sections';
import { NARROW_ROWS, rowsOf, WIDE_ROWS, type RowShare } from './rows';
import SeriesPhoto from './SeriesPhoto';
import { fetchSeriesPage, readSeriesPages, SERIES_RESTORED_EVENT, writeSeriesPages, type PageAnswer, type SeriesExtent } from './seriesContinuation';
import {
    addedLabel,
    END_OF_SERIES,
    entrySizes,
    failedLabel,
    loadingLabel,
    OFFLINE,
    RELOAD_SERIES,
    SEQUENCE_HEADING,
    SERIES_UPDATED,
    SHOW_EARLIER,
    SHOW_MORE,
    showingLabel,
    SKIP_PHOTOGRAPHS,
    SLOT_RATIO,
    START_OF_SERIES,
    tryAgainLabel,
} from './seriesCopy';
import { altOf } from './seriesLabels';
import styles from './SeriesPage.module.css';

const RELOAD_ID = 'series-reload';
/** Right after the last photograph loaded: before Show more, or what follows the sequence. */
const AFTER_ID = 'series-after';

const subscribeNever = () => () => undefined;

export interface SeriesSequenceProps {
    /** The revision the page came from. Every page before or after it must come from the same one. */
    revisionId: string;
    slug: string;
    /** The series page itself, which the revision-changed notice reloads. */
    href: string;
    /** The server's page: from position 1, or the page `?photo=` named (#195). */
    entries: SeriesEntry[];
    /** Every member that resolves, for the "of N" in each entry's name. */
    total: number;
    /** The page before the server's page, or null when it starts at position 1. */
    prevHref: string | null;
    /** The page after the server's page, or null when it runs to the end. */
    nextHref: string | null;
    /** Every chapter of the sequence. Each shows once one of its photographs has loaded. */
    chapters: SeriesChapter[];
}

/** Show earlier loads the page before what's shown, Show more the page after. */
type Direction = 'earlier' | 'more';

/** What's on screen, and the pages either side of it, as the server named them. */
interface Loaded {
    entries: SeriesEntry[];
    prevHref: string | null;
    nextHref: string | null;
}

type OkAnswer = Extract<PageAnswer, { kind: 'ok' }>;

const firstOf = (entries: readonly SeriesEntry[]) => entries[0]?.position ?? 1;
const lastOf = (entries: readonly SeriesEntry[]) => entries.at(-1)?.position ?? 0;

/** The positions the next page in `direction` holds: pages sit on SERIES_PAGE_SIZE edges, the server's and every continuation alike. */
function rangeOf(direction: Direction, entries: readonly SeriesEntry[], total: number): { from: number; to: number } {
    if (direction === 'more') {
        const from = lastOf(entries) + 1;
        return { from, to: Math.min(from + SERIES_PAGE_SIZE - 1, total) };
    }
    const to = firstOf(entries) - 1;
    return { from: Math.max(to - SERIES_PAGE_SIZE + 1, 1), to };
}

/** Whether a page's response may move focus: from the control that asked, or from nothing (Safari leaves a clicked button unfocused). */
function focusIsFree(control: HTMLElement | null): boolean {
    const active = document.activeElement;
    return active === null || active === document.body || (control !== null && active === control);
}

/** Focus `id` without the browser's own scroll, then the least scroll that shows it. */
function focusById(id: string): void {
    const target = document.getElementById(id);
    if (target === null) return;
    target.focus({ preventScroll: true });
    const box = target.getBoundingClientRect();
    if (box.top < 0 || box.bottom > window.innerHeight) target.scrollIntoView({ block: 'nearest', behavior: 'instant' });
}

/**
 * Tab to a photograph shows all of it, ring included. Firefox leaves one that already shows a strip where it is. In the
 * next frame, once focus and the browser's own scroll are done, and only for the Tab key: closing a photograph, or the
 * window coming back, puts focus on one too, and those land where they were.
 */
function revealOnTab(event: KeyboardEvent): void {
    if (event.key !== 'Tab') return;
    requestAnimationFrame(() => {
        const link = document.activeElement;
        if (!(link instanceof HTMLElement) || !link.matches('main a[data-ring-room]')) return;
        const ring = getComputedStyle(link);
        const reach = px(ring.outlineOffset) + px(ring.outlineWidth);
        bringIntoRoom(link, reach, reach);
    });
}

/** A photograph's shape, width over height. One with no size counts as 3:2, which its empty box is. */
const ratioOf = ({ image }: SeriesEntry) => (image === null ? SLOT_RATIO : image.width / image.height);

/** Each entry's part of its row, on a narrow screen and a wide one. Every page loaded is split by itself, so more photographs never move the ones already there. */
function rowShares(entries: readonly SeriesEntry[]): { narrow: RowShare; wide: RowShare }[] {
    const pages: number[][] = [];
    for (const entry of entries) (pages[Math.floor((entry.position - 1) / SERIES_PAGE_SIZE)] ??= []).push(ratioOf(entry));
    return pages.flatMap((ratios) => {
        const [narrow, wide] = [rowsOf(ratios, NARROW_ROWS), rowsOf(ratios, WIDE_ROWS)];
        return ratios.map((_, n) => ({ narrow: narrow[n], wide: wide[n] }));
    });
}

const failureText = (from: number, to: number) => (typeof navigator !== 'undefined' && navigator.onLine === false ? `${failedLabel(from, to)} ${OFFLINE}` : failedLabel(from, to));

/**
 * One run of the sequence as an ordered list that starts at its first
 * position, so numbering runs across chapters. Each entry is one link to its
 * Viewer URL, named by photoEntryName(), with the thumbnail inside it, and
 * its number, title and note or description under it, visible without hover.
 * `id="photo-<photoId>"` is what #5's Back and #9's Close return to.
 */
function EntryList({ entries, total }: { entries: SeriesEntry[]; total: number }) {
    const shares = rowShares(entries);
    return (
        // The role keeps it a list in Safari, which drops one whose markers are hidden.
        <ol role="list" className={styles.entries} start={entries[0]?.position ?? 1}>
            {entries.map((entry, index) => (
                <li
                    key={entry.photoId}
                    className={styles.item}
                    data-grow=""
                    // Its shape, and its part of its row from 40rem and from 64rem (rows.ts).
                    style={
                        {
                            '--photo-ratio': entry.image ? `${entry.image.width} / ${entry.image.height}` : undefined,
                            '--share': shares[index].narrow.share,
                            '--gaps': shares[index].narrow.gaps,
                            '--wide-share': shares[index].wide.share,
                            '--wide-gaps': shares[index].wide.gaps,
                        } as CSSProperties
                    }
                >
                    <Link
                        id={`photo-${entry.photoId}`}
                        href={entry.href}
                        prefetch={false}
                        // Where the words right after the link are the description, a titled entry's name leaves it out (rule 2).
                        aria-label={photoEntryName({ title: entry.title, alt: altOf(entry.title === null || entry.caption !== null ? entry.description : null), position: entry.position, total })}
                        className={styles.entry}
                        // The focus ring clears the thumbnail's surround (--ring-room, SeriesPage.module.css).
                        data-ring-room=""
                    >
                        <SeriesPhoto image={entry.image} alt="" sizes={entrySizes(shares[index])} frameClassName={styles.thumbFrame} crop="contain" />
                        <LinkPending />
                    </Link>
                    <p className={styles.caption} data-grow-copy="">
                        <span className={styles.position} data-position="">
                            {entry.position}
                        </span>{' '}
                        {entry.title !== null && <span className={styles.entryTitle}>{keepRoads(entry.title)}</span>}
                        {/* The owner's note where there is one, else the description. */}
                        {(entry.caption ?? entry.description) !== null && <span className={styles.description}>{keepRoads(entry.caption ?? entry.description ?? '')}</span>}
                    </p>
                </li>
            ))}
        </ol>
    );
}

/**
 * The series' authored sequence (#5), in pages (#6). The server renders one
 * page, the first or, for `?photo=` (#195), the one that holds that
 * photograph. Show more appends each next page and Show earlier prepends
 * each one before it, from `/api/catalog/series/<slug>/pages/<cursor>`,
 * following only the paths the server sent (each response's `nextHref` for
 * Show more, its `prevHref` for Show earlier), so authored order,
 * positions, and chapters hold as pages arrive.
 *
 * - Focus and scroll: Show more's page goes below what's rendered, above
 *   the control, so the view doesn't move. Show earlier's goes above, and
 *   the old first entry is put back at the offset it had in the view,
 *   measured, not left to CSS scroll anchoring. With JavaScript off, Show
 *   earlier is a link to the plain series page, which starts at position 1;
 *   the script takes it over as the button once it runs. Focus stays on the control
 *   while its page loads, then moves to the new entry nearest the old ones:
 *   the first new one after Show more, the last after Show earlier. It moves
 *   only from that control or from nothing, never from where the visitor
 *   went. When the series changed, it moves to the reload link.
 * - States, in the one polite status line under the sequence: what's shown,
 *   each added range and whether it reached the start or the end, loading
 *   (the control `aria-disabled`, the line naming the range), error
 *   with "Try again: photographs N to M" (what's loaded stays usable, and
 *   it says so when the browser is offline), and revision changed (409, or
 *   a 400 or 404 only a new revision explains), which stops loading and
 *   links to the current series. One request at a time, from either control.
 *   Show earlier, a page's length above that line, has one of its own for
 *   the eye, hidden from assistive technology, since the status says it: what's
 *   shown, loading, and why it failed. Each line is there from the
 *   start, so a press moves nothing.
 * - Cancellation: every request aborts on unmount, which covers leaving the
 *   series and the key change when its revision, slug, or server page
 *   changes. A load in flight while #9's modal Viewer is open keeps going,
 *   since the page stays mounted under it and still wants the result.
 * - Back: each page recorded the loaded extent, first and last position, in
 *   the series' own history entry (held until it's current again if #9's
 *   modal Viewer is open). A fresh mount with an extent for this revision
 *   and series loads the same pages again on either side of the server's
 *   page, with the section `aria-busy`, then fires SERIES_RESTORED_EVENT on
 *   it, so #5's return can find a photograph outside the server's page.
 */
export default function SeriesSequence({ revisionId, slug, href, entries: serverPage, total, prevHref, nextHref, chapters }: SeriesSequenceProps) {
    const [view, setView] = useState<Loaded>({ entries: serverPage, prevHref, nextHref });
    const [loading, setLoading] = useState<Direction | null>(null);
    const [restoring, setRestoring] = useState<SeriesExtent | null>(null);
    const [failed, setFailed] = useState<Direction | null>(null);
    const [stale, setStale] = useState(false);
    const [message, setMessage] = useState(() => showingLabel(firstOf(serverPage), lastOf(serverPage), total));
    const [restoresEnded, setRestoresEnded] = useState(0);
    const section = useRef<HTMLElement>(null);
    const buttons = useRef<Record<Direction, HTMLButtonElement | null>>({ earlier: null, more: null });
    const loaded = useRef<Loaded>(view);
    const busy = useRef(false);
    const focusAfter = useRef<string | null>(null);
    /** The old first entry and its top in the view before something above it changed: Show earlier's line or its Try again taking another row, the page before. */
    const anchor = useRef<{ id: string; top: number } | null>(null);
    const controllers = useRef(new Set<AbortController>());
    // The continuation endpoint as this site serves it: the public one, or a preview's mirror (#16).
    const pagesPath = useSiteRoutes().catalogApiHref('series/');
    // False in the server HTML and while it hydrates, then true: with JavaScript off, Show earlier is a plain link.
    const scripted = useSyncExternalStore(subscribeNever, () => true, () => false);

    /** An extent that arrived while another entry was current (#9's modal Viewer), for the series entry once it's back. */
    const unwritten = useRef<SeriesExtent | null>(null);

    useEffect(() => {
        const active = controllers.current;
        return () => {
            for (const controller of active) controller.abort();
            active.clear();
        };
    }, []);

    useEffect(() => {
        window.addEventListener('keydown', revealOnTab, true);
        return () => window.removeEventListener('keydown', revealOnTab, true);
    }, []);

    const recordExtent = useCallback(
        (extent: SeriesExtent) => {
            unwritten.current = writeSeriesPages({ revisionId, slug, first: extent.first, loaded: extent.last }, href) ? null : extent;
        },
        [revisionId, slug, href],
    );

    // Closing the modal Viewer is a Back to the series entry: write what arrived while it was open.
    useEffect(() => {
        const onPopState = () => {
            if (unwritten.current !== null) recordExtent(unwritten.current);
        };
        window.addEventListener('popstate', onPopState);
        return () => window.removeEventListener('popstate', onPopState);
    }, [recordExtent]);

    /**
     * Hold the first loaded entry where it is in the view through the next
     * commit, which the layout effect below makes up by scrolling. Called
     * before every state change that can change what sits above the entries:
     * Show earlier's line and its Try again can wrap on a phone. Measured each
     * time, so a scroll by the visitor while the page loads stands.
     */
    const holdFirstEntry = useCallback(() => {
        if (anchor.current !== null) return;
        const first = loaded.current.entries[0];
        const node = first === undefined ? null : document.getElementById(`photo-${first.photoId}`);
        anchor.current = node === null ? null : { id: node.id, top: node.getBoundingClientRect().top };
    }, []);

    /**
     * Put a page in when it continues the sequence on its side: Show more's
     * has to start right after the last entry, Show earlier's end right
     * before the first. A page that doesn't (a repeat, a gap) is dropped.
     * Each side takes only its own next path from the answer.
     */
    const place = useCallback(
        (direction: Direction, answer: OkAnswer): boolean => {
            const current = loaded.current;
            let next: Loaded;
            if (direction === 'more') {
                if (answer.entries[0].position !== lastOf(current.entries) + 1) return false;
                next = { ...current, entries: [...current.entries, ...answer.entries], nextHref: answer.nextHref };
            } else {
                if (lastOf(answer.entries) !== firstOf(current.entries) - 1) return false;
                holdFirstEntry();
                next = { ...current, entries: [...answer.entries, ...current.entries], prevHref: answer.prevHref };
            }
            loaded.current = next;
            setView(next);
            recordExtent({ first: firstOf(next.entries), last: lastOf(next.entries) });
            return true;
        },
        [recordExtent, holdFirstEntry],
    );

    const request = useCallback(
        async (pageHref: string): Promise<PageAnswer | null> => {
            const controller = new AbortController();
            controllers.current.add(controller);
            try {
                return await fetchSeriesPage(pageHref, revisionId, controller.signal, pagesPath);
            } catch {
                // Aborted: the sequence is gone, or its revision, series, or server page changed.
                return null;
            } finally {
                controllers.current.delete(controller);
            }
        },
        [revisionId, pagesPath],
    );

    const load = useCallback(
        async (direction: Direction) => {
            const pageHref = direction === 'more' ? loaded.current.nextHref : loaded.current.prevHref;
            if (pageHref === null || busy.current) return;
            const { from, to } = rangeOf(direction, loaded.current.entries, total);
            busy.current = true;
            holdFirstEntry();
            setLoading(direction);
            const answer = await request(pageHref);
            busy.current = false;
            if (answer === null) return;
            holdFirstEntry();
            setLoading(null);
            const mayFocus = focusIsFree(buttons.current[direction]);
            if (answer.kind === 'ok' && place(direction, answer)) {
                setFailed(null);
                const reached = direction === 'more' ? (answer.nextHref === null ? END_OF_SERIES : null) : (answer.prevHref === null ? START_OF_SERIES : null);
                setMessage(reached === null ? addedLabel(from, to, total) : `${addedLabel(from, to, total)} ${reached}`);
                if (mayFocus) focusAfter.current = `photo-${(direction === 'more' ? answer.entries[0] : answer.entries.at(-1))?.photoId}`;
                return;
            }
            if (answer.kind === 'stale') {
                if (mayFocus) focusAfter.current = RELOAD_ID;
                setFailed(null);
                setMessage(SERIES_UPDATED);
                return setStale(true);
            }
            setFailed(direction);
            setMessage(failureText(from, to));
        },
        [place, request, total, holdFirstEntry],
    );

    // Back: load the pages this history entry had, on either side of the server's page, for this revision and series only.
    useEffect(() => {
        const target = readSeriesPages(window.history.state, revisionId, slug, total);
        const shown = loaded.current.entries;
        if (target === null) return;
        const wants = (direction: Direction) =>
            direction === 'earlier' ? target.first < firstOf(loaded.current.entries) && loaded.current.prevHref !== null : target.last > lastOf(loaded.current.entries) && loaded.current.nextHref !== null;
        if (target.first >= firstOf(shown) && target.last <= lastOf(shown)) return;
        if (!wants('earlier') && !wants('more')) return;
        let cancelled = false;
        busy.current = true;
        setRestoring(target);
        void (async () => {
            let stop: { direction: Direction; kind: 'stale' | 'error' } | null = null;
            for (const direction of ['earlier', 'more'] as const) {
                while (stop === null && wants(direction)) {
                    const { from, to } = rangeOf(direction, loaded.current.entries, total);
                    const pageHref = (direction === 'more' ? loaded.current.nextHref : loaded.current.prevHref) as string;
                    const answer = await request(pageHref);
                    if (answer === null || cancelled) return;
                    if (answer.kind === 'ok' && place(direction, answer)) continue;
                    stop = { direction, kind: answer.kind === 'stale' ? 'stale' : 'error' };
                    if (stop.kind === 'error') setMessage(failureText(from, to));
                }
            }
            busy.current = false;
            holdFirstEntry();
            setRestoring(null);
            if (stop?.kind === 'stale') {
                setMessage(SERIES_UPDATED);
                setStale(true);
            } else if (stop?.kind === 'error') {
                setFailed(stop.direction);
            } else {
                setMessage(showingLabel(firstOf(loaded.current.entries), lastOf(loaded.current.entries), total));
            }
            setRestoresEnded((count) => count + 1);
        })();
        return () => {
            cancelled = true;
            busy.current = false;
        };
    }, [revisionId, slug, total, place, request, holdFirstEntry]);

    // After the restore's last page is in the DOM, so #5's return finds its photograph.
    useEffect(() => {
        if (restoresEnded > 0) section.current?.dispatchEvent(new CustomEvent(SERIES_RESTORED_EVENT, { bubbles: true }));
    }, [restoresEnded]);

    // Something above changed (a page, a longer line, Try again): put the old first entry back where it was in the view, before the browser paints.
    // After every commit, so no hold outlives the commit it was taken for.
    useLayoutEffect(() => {
        const held = anchor.current;
        if (held === null) return;
        anchor.current = null;
        const old = document.getElementById(held.id);
        if (old === null) return;
        const moved = old.getBoundingClientRect().top - held.top;
        if (moved !== 0) window.scrollBy({ top: moved, left: 0, behavior: 'instant' });
    });

    useEffect(() => {
        const id = focusAfter.current;
        if (id === null) return;
        focusAfter.current = null;
        focusById(id);
    }, [view, stale]);

    const { entries } = view;
    const sections = sequenceSections(entries, chapters);
    const waiting = loading !== null || restoring !== null;
    const more = rangeOf('more', entries, total);
    const earlier = rangeOf('earlier', entries, total);
    const hasMore = view.nextHref !== null && !stale;
    const hasEarlier = view.prevHref !== null && !stale;
    const moreState = stale ? 'stale' : restoring ? 'restoring' : loading === 'more' ? 'loading' : failed === 'more' ? 'error' : hasMore ? 'idle' : 'end';
    // The loading words replace the line's own from the press on, in the same place.
    const loadingText = restoring ? loadingLabel(restoring.first, restoring.last) : loading === 'more' ? loadingLabel(more.from, more.to) : loading === 'earlier' ? loadingLabel(earlier.from, earlier.to) : null;
    const earlierState = restoring ? 'restoring' : loading === 'earlier' ? 'loading' : failed === 'earlier' ? 'error' : 'idle';

    return (
        <section ref={section} className={styles.sequence} aria-labelledby="series-sequence" aria-busy={restoring ? true : undefined}>
            {/* A Tab stop for each photograph is a long way to the links at the end. Seen only while it has the keyboard's focus. */}
            <a href={`#${AFTER_ID}`} className={`${styles.moreButton} ${styles.skip}`} onClick={skip}>
                {SKIP_PHOTOGRAPHS}
            </a>
            <h2 id="series-sequence" className={sections[0]?.chapter ? 'sr-only' : styles.sequenceHeading}>
                {SEQUENCE_HEADING}
            </h2>

            {/* Only after a deep entry (#195) does the sequence start past position 1. */}
            {hasEarlier && (
                <div className={styles.earlier} data-continuation-earlier={earlierState}>
                    <p aria-hidden="true" className={styles.moreStatus}>
                        {loading === 'earlier' ? loadingText : failed === 'earlier' ? message : showingLabel(firstOf(entries), lastOf(entries), total)}
                    </p>
                    {scripted ? (
                        <button
                            ref={(node) => {
                                buttons.current.earlier = node;
                            }}
                            type="button"
                            className={styles.moreButton}
                            // Not `disabled` while it loads, so it keeps focus; a press then does nothing.
                            aria-disabled={waiting ? true : undefined}
                            onClick={() => void load('earlier')}
                        >
                            {failed === 'earlier' ? tryAgainLabel(earlier.from, earlier.to) : SHOW_EARLIER}
                        </button>
                    ) : (
                        // With JavaScript off there's no page to load in place: the plain series page starts at position 1.
                        <a href={href} className={styles.moreButton}>
                            {SHOW_EARLIER}
                        </a>
                    )}
                </div>
            )}

            {sections.map((part, index) => {
                if (part.chapter === null) return <EntryList key="lead" entries={part.entries} total={total} />;
                const headingId = `series-chapter-${index}`;
                return (
                    <section key={part.chapter.id} className={styles.chapter} aria-labelledby={headingId}>
                        <h3 id={headingId} className={styles.chapterTitle}>
                            {keepRoads(part.chapter.title)}
                        </h3>
                        <EntryList entries={part.entries} total={total} />
                    </section>
                );
            })}

            {/* The margin brings what follows into view with it, where a browser scrolls by the least. */}
            <span id={AFTER_ID} tabIndex={-1} className="sr-only" style={{ scrollMarginBottom: '50vh' }} />

            {/* Only a series longer than one page has the controls. */}
            {(nextHref !== null || prevHref !== null) && (
                <div className={styles.more} data-continuation={moreState}>
                    <p role="status" className={styles.moreStatus}>
                        {loadingText ?? message}
                    </p>
                    {hasMore && (
                        <button
                            ref={(node) => {
                                buttons.current.more = node;
                            }}
                            type="button"
                            className={styles.moreButton}
                            // Not `disabled` while it loads, so it keeps focus; a press then does nothing.
                            aria-disabled={waiting ? true : undefined}
                            onClick={() => void load('more')}
                        >
                            {failed === 'more' ? tryAgainLabel(more.from, more.to) : SHOW_MORE}
                        </button>
                    )}
                    {stale && (
                        // A full load, so the page and every page after it come from the revision now served.
                        <a id={RELOAD_ID} href={href} className={styles.allWork}>
                            {RELOAD_SERIES}
                        </a>
                    )}
                </div>
            )}
        </section>
    );
}
