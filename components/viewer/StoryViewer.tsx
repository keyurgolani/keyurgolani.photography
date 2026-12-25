'use client';

import { ChevronDown, ChevronUp } from 'lucide-react';
import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { WORD_ICON } from '@/components/iconSizes';
import IntentPrefetchLink from '@/components/IntentPrefetchLink';
import { keepRoads } from '@/components/keepRoads';
import ResponsivePhoto from '@/components/ResponsivePhoto';
import Copyright from './ViewerCopyright';
import { useSiteRoutes } from '@/components/site/siteRoutesContext';
// Types only: the projection pulls the catalog schema and node:crypto in, which must stay out of the client bundle.
import type { PublishedViewerPhoto } from '@/lib/catalog/projections/viewer';
import { useWhenBackOnline } from '@/components/site/onlineStatus';
import LinkPending from '@/components/site/LinkPending';
import ViewerChrome from './ViewerChrome';
import { ViewerContext, peekKey, type ViewerChromeState, type ViewerPeek } from './viewerContext';
import {
    DESCRIPTION_LABEL,
    FAILED_LABEL,
    NEXT_SERIES_LABEL,
    RETRY_LABEL,
    TECHNICAL_LABEL,
    UNAVAILABLE_LABEL,
    accentValue,
    positionText,
    technicalFacts,
} from './viewerLabels';
import { fitSizes, zoomWidth } from './viewerSizes';
import { useZoomFile } from './useZoomFile';
import { prefersReducedMotion } from '@/components/motion/usePrefersReducedMotion';
import styles from './StoryViewer.module.css';

export interface StoryViewerProps {
    viewer: PublishedViewerPhoto;
    /** The series page Close returns to. */
    closeHref: string;
    /** Null at the first photograph, where the Viewer stops. */
    previousHref: string | null;
    /** Null at the last photograph. */
    nextHref: string | null;
    /** The neutral copy, only when the description is pending (a draft preview). The page passes it, so this file never imports the projection. */
    pendingCopy: string | null;
}

type ViewerImage = NonNullable<PublishedViewerPhoto['photo']['image']>;

interface PhotographProps {
    photoId: string;
    image: ViewerImage;
    alt: string;
    zoomed: boolean;
    largest: number;
    /** Whether its file has failed, which StoryViewer keeps, since the shell's controls answer to it too. */
    failed: boolean;
    setFailed(failed: boolean): void;
}

/**
 * The photograph in its fitted box, reserved from the record's shape before
 * the file arrives. If the file fails (ResponsivePhoto retries a failed AVIF
 * file with WebP first, and catches a failure from before hydration), the box
 * keeps its place and shape and says so, with the alt, so the description is
 * still there for everyone, and Retry, which loads the same files again in a
 * new image, as the connection's return does on its own. Previous, Next, Close, and the reading area stay where they were.
 */
function Photograph({ photoId, image, alt, zoomed, largest, failed, setFailed }: PhotographProps) {
    const frame = useRef<HTMLElement>(null);
    const retryButton = useRef<HTMLButtonElement>(null);
    /** Each Retry is a new image: a failed one doesn't fetch again. */
    const [attempt, setAttempt] = useState(0);
    /** Set by Retry, whose button goes with the failure, so focus lands on the photograph's box instead of the page. */
    const [refocus, setRefocus] = useState(false);
    /**
     * The photograph's fitted width, for zoomWidth(), kept current while it isn't zoomed: read at once, then whenever the
     * box resizes. In the modal the first read comes before showModal() gives the box its place, so the observer's
     * later reads are the ones that count.
     */
    const [fitted, setFitted] = useState<number | null>(null);
    /** Its zoomed width as it is, which grows with the window, so the file asked for keeps up. */
    const [enlarged, setEnlarged] = useState(0);
    useLayoutEffect(() => {
        const element = frame.current;
        if (failed || element === null) return;
        if (!zoomed) setEnlarged(0);
        const take = (width: number) => {
            if (width > 0) (zoomed ? setEnlarged : setFitted)(width);
        };
        take(element.getBoundingClientRect().width);
        if (typeof ResizeObserver === 'undefined') {
            const onResize = () => take(element.getBoundingClientRect().width);
            window.addEventListener('resize', onResize);
            return () => window.removeEventListener('resize', onResize);
        }
        const observer = new ResizeObserver((entries) => {
            for (const entry of entries) take(entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect.width);
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, [zoomed, failed, attempt]);
    // On a slow connection the series page under the modal often has this photograph already, small: it stands in until
    // the stage's own file arrives, over the 20 px blur. Before paint, and only for a photograph that isn't in yet.
    useLayoutEffect(() => {
        const shown = frame.current?.querySelector('img');
        const small = document.getElementById(`photo-${photoId}`)?.querySelector('img');
        if (!shown || shown.complete || !small?.complete || small.naturalWidth === 0) return;
        shown.style.backgroundImage = [`url("${small.currentSrc}")`, shown.style.backgroundImage].filter(Boolean).join(', ');
    }, [photoId, attempt]);
    // After Retry, focus goes where the visitor can act: the photograph's box once it shows, or Retry again if it failed again.
    useEffect(() => {
        if (!refocus) return;
        if (failed) retryButton.current?.focus({ preventScroll: true });
        else frame.current?.focus({ preventScroll: true });
    }, [refocus, failed, attempt]);
    // The connection is back: ask again, as Retry does, but leave focus alone unless it's on Retry, which goes.
    useWhenBackOnline(failed, () => {
        setRefocus(document.activeElement === retryButton.current);
        setAttempt((value) => value + 1);
        setFailed(false);
    });
    const zoomedWidth = zoomed ? Math.max(zoomWidth(fitted, largest), Math.ceil(enlarged)) : null;
    // The box grows at once, and the file on screen fills it until the larger one is in.
    const zoomFile = useZoomFile(frame, zoomedWidth);
    const shape = { '--ratio': `${image.width} / ${image.height}` } as CSSProperties;
    if (failed) {
        return (
            <div className={`${styles.missing} ${styles.failed}`} style={shape} data-photo="unavailable" data-viewer-current="">
                <p className={styles.failedLabel}>{FAILED_LABEL}</p>
                {alt !== '' && <p className={styles.failedAlt}>{alt}</p>}
                <button
                    ref={retryButton}
                    type="button"
                    className={styles.control}
                    onClick={() => {
                        setRefocus(true);
                        setAttempt((value) => value + 1);
                        setFailed(false);
                    }}
                >
                    {RETRY_LABEL}
                </button>
            </div>
        );
    }
    return (
        <figure
            ref={frame}
            className={styles.frame}
            style={zoomedWidth === null ? shape : ({ ...shape, '--zoom-file': `${largest}px` } as CSSProperties)}
            tabIndex={refocus ? -1 : undefined}
            data-viewer-current=""
        >
            <ResponsivePhoto
                key={attempt}
                asset={image}
                alt={alt}
                sizes={zoomedWidth === null || zoomFile === null ? fitSizes(image.width, image.height) : `${zoomFile}px`}
                loading="eager"
                fetchPriority="high"
                preload={zoomedWidth === null}
                onError={() => setFailed(true)}
                className={styles.image}
            />
        </figure>
    );
}

/**
 * A neighbor peeking in beside the photograph while it follows the finger
 * (9a), in its own fitted box, at the same sizes the photograph asks for, so
 * the file it loads is the one the photograph shows once the move lands.
 * Decorative: it's the next photograph's picture, not its content, so it's
 * hidden from assistive technology, and its box isn't a figure. `far` puts
 * it one place further out.
 */
function Peek({ side, peek, far = false }: { side: 'previous' | 'next'; peek: ViewerPeek; far?: boolean }) {
    const { image } = peek;
    const [failed, setFailed] = useState(false);
    return (
        <div className={styles.peek} style={{ '--slot': (side === 'next' ? 1 : -1) * (far ? 2 : 1) } as CSSProperties} data-viewer-peek={far ? 'far' : side} aria-hidden="true">
            {image === null || failed ? (
                <div className={styles.missing} style={image === null ? undefined : ({ '--ratio': `${image.width} / ${image.height}` } as CSSProperties)}>
                    {failed ? <span className={styles.failedLabel}>{FAILED_LABEL}</span> : <span className={styles.missingLabel}>{UNAVAILABLE_LABEL}</span>}
                </div>
            ) : (
                <div className={styles.frame} style={{ '--ratio': `${image.width} / ${image.height}` } as CSSProperties}>
                    <ResponsivePhoto
                        asset={image}
                        alt=""
                        sizes={fitSizes(image.width, image.height)}
                        loading="eager"
                        fetchPriority="low"
                        onError={() => setFailed(true)}
                        className={styles.image}
                    />
                </div>
            )}
        </div>
    );
}

/**
 * One photograph in the Viewer (#7) in Chromatic Chapters: the photograph at
 * decisive scale and a bounded reading area that keeps authored copy apart
 * from the camera facts, which stay collapsed until asked for. Authored text
 * renders as text nodes only. When the revision holds no usable set for the
 * photo, the stage keeps a reserved box with the series page's missing-image
 * copy, and Zoom has nothing to enlarge.
 *
 * Inside #9's ViewerShell, which outlives every move, this component tells
 * the shell its position and neighbors, and the shell renders the header and
 * Previous and Next, so focus stays on them when the photograph changes.
 * Until the shell takes them over (the server HTML and hydration), and
 * outside a shell, this component renders them itself, in the same places,
 * with the links working before hydration. Outside a shell it is the whole
 * Viewer, with its own surface root.
 */
export default function StoryViewer({ viewer, closeHref, previousHref, nextHref, pendingCopy }: StoryViewerProps) {
    const { series, photo, position, total, nextSeries } = viewer;
    const shell = useContext(ViewerContext);
    const { seriesHref } = useSiteRoutes();
    const [ownZoom, setOwnZoom] = useState(false);
    // In the shell the panel stays open across moves within a visit (#7, decided). Outside one there's one photograph.
    const [ownTechnical, setOwnTechnical] = useState(false);
    const technicalOpen = shell === null ? ownTechnical : shell.technicalOpen;
    const setTechnicalOpen = shell === null ? setOwnTechnical : shell.setTechnicalOpen;
    const technicalId = useId();
    const panel = useRef<HTMLDivElement>(null);
    /** Set by a press that opens the panel, not by a move that keeps it open. */
    const revealPanel = useRef(false);
    // The panel opens under the fold, so a press that opens it brings it into view: the facts are what it asked for.
    useEffect(() => {
        if (!revealPanel.current) return;
        revealPanel.current = false;
        if (technicalOpen) panel.current?.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'instant' : 'smooth' });
    }, [technicalOpen]);
    const readingId = useId();

    const accent = accentValue(photo.accent, series.accent);
    const placeOnly = photo.namedByPlace && photo.title === null;
    const { image } = photo;
    /** The file that failed, by its URL, so the next photograph starts without the last one's failure. */
    const file = image?.variants.w1200.webp.url ?? null;
    const [failedFile, setFailedFile] = useState<string | null>(null);
    const failed = file !== null && failedFile === file;
    const chrome = useMemo<ViewerChromeState>(
        () => ({
            photoId: photo.id,
            seriesTitle: series.title,
            closeHref,
            previousHref,
            nextHref,
            position,
            total,
            hasImage: image !== null && !failed,
            failed,
            namedByPlace: photo.namedByPlace && photo.title === null,
            accent,
            seriesSlug: series.slug,
            revisionId: viewer.catalogRevision,
            previousPhotoId: viewer.previousPhotoId,
            nextPhotoId: viewer.nextPhotoId,
            ends: viewer.ends,
            image,
            title: photo.title,
            description: photo.description,
        }),
        [photo.id, photo.namedByPlace, photo.title, photo.description, series.title, series.slug, closeHref, previousHref, nextHref, position, total, image, failed, accent, viewer.catalogRevision, viewer.previousPhotoId, viewer.nextPhotoId, viewer.ends],
    );
    const report = shell?.report;
    // Before paint, so the shell's controls replace these in the same frame and show this photograph's state.
    useLayoutEffect(() => {
        report?.(chrome);
    }, [report, chrome]);

    const claimed = shell?.claimed ?? false;
    const zoomed = shell === null ? ownZoom : shell.claimed && shell.zoomed;
    const surface = (accent === null ? undefined : { '--cc-accent': accent }) as CSSProperties | undefined;
    const facts = technicalFacts(photo.technical);
    // The alt is the description (viewer.ts), so while an element carrying it is on the page, the photograph or its
    // failed box, the reading area's copy is for the eye only: a screen reader hears it once (bug 9). With no usable
    // set no element carries it, and the reading area says it. A caption takes the reading area's place for it.
    const altShown = image !== null;
    const showDescription = photo.description !== null && (photo.caption === null || !altShown);
    // On a phone, which isn't offered the fifth width, twice the fitted width stays under w1920 too.
    const largest = image === null ? null : (image.variants.w2560 ?? image.variants.w1920).webp.width;
    const zoomedIn = zoomed && largest !== null && !failed;
    // The neighbors that peek in while the photograph follows the finger (9a), once the shell has them. Never zoomed.
    const peeks = shell?.peeks;
    const peekOf = (photoId: string | null) => (zoomedIn || photoId === null ? undefined : peeks?.get(peekKey(viewer.catalogRevision, photoId)));
    const farther = zoomedIn ? null : (shell?.farther ?? null);
    const inPlaceOf = farther?.near ? farther.side : null;
    const previousPeek = inPlaceOf === 'previous' ? undefined : peekOf(viewer.previousPhotoId);
    const nextPeek = inPlaceOf === 'next' ? undefined : peekOf(viewer.nextPhotoId);

    const content: ReactNode = (
        <>
            {!claimed && (
                <ViewerChrome
                    state={chrome}
                    mode={shell?.mode ?? 'page'}
                    headingId={shell?.headingId}
                    zoomed={zoomedIn}
                    onZoom={shell === null ? () => setOwnZoom((value) => !value) : undefined}
                    actions={null}
                />
            )}
            <div
                className={styles.viewport}
                // Where a swipe can start (#9's useSwipe), and only there: the controls and the reading area sit outside it.
                data-viewer-stage=""
                data-zoomed={zoomedIn ? 'true' : undefined}
                // From a move's press to its photograph's arrival (#178): this photograph is on its way out.
                aria-busy={shell?.busy ? 'true' : undefined}
                // Zoomed, the photograph can overflow its box, and a scroll region has to be reachable by keyboard.
                tabIndex={zoomedIn ? 0 : undefined}
                role={zoomedIn ? 'region' : undefined}
                aria-label={zoomedIn ? 'Zoomed photograph' : undefined}
            >
                {/* The strip the swipe moves (9a's StageMotion): the photograph, with its neighbors beside it once they peek in. */}
                <div className={styles.track} data-viewer-track="">
                    {previousPeek && <Peek key={viewer.previousPhotoId} side="previous" peek={previousPeek} />}
                    {image === null ? (
                        <div className={styles.missing} data-photo="unavailable" data-viewer-current="">
                            <span className={styles.missingLabel}>{UNAVAILABLE_LABEL}</span>
                        </div>
                    ) : (
                        // Keyed on the file, so the next photograph starts afresh.
                        <Photograph
                            key={file}
                            photoId={photo.id}
                            image={image}
                            alt={photo.alt}
                            zoomed={zoomedIn}
                            largest={largest ?? image.variants.w1920.webp.width}
                            failed={failed}
                            setFailed={(value) => {
                                setFailedFile(value ? file : null);
                                // Retry shows the photograph fitted, as it opens. The shell does the same with its own zoom.
                                setOwnZoom(false);
                            }}
                        />
                    )}
                    {nextPeek && <Peek key={viewer.nextPhotoId} side="next" peek={nextPeek} />}
                    {farther && <Peek side={farther.side} peek={farther.peek} far={!farther.near} />}
                </div>
            </div>

            {/* The Viewer stops at the last photograph, so the way on is by Next, in sight as the photograph lands. Out of
                sight while zoomed, when the photograph runs under it, but keeping its room, so Zoom moves nothing. */}
            {nextSeries && (
                <IntentPrefetchLink
                    href={seriesHref(nextSeries.slug)}
                    className={styles.onward}
                    style={{ visibility: zoomedIn ? 'hidden' : undefined }}
                    data-viewer-onward=""
                >
                    {NEXT_SERIES_LABEL} {keepRoads(nextSeries.title)}
                    <LinkPending />
                </IntentPrefetchLink>
            )}

            {/* An untitled photograph named by its place says it on the image alone: no heading, so no region named the same. */}
            <section className={styles.reading} aria-labelledby={placeOnly ? undefined : readingId} data-viewer-reading="">
                {/* The title line, which the first screen keeps in view on a wide screen, the same height with or without them. */}
                <div className={styles.lead}>
                    {!placeOnly && (
                        <h2 id={readingId} className={photo.title === null ? 'sr-only' : styles.title}>
                            {keepRoads(photo.title ?? positionText(position, total))}
                        </h2>
                    )}
                    {photo.caption !== null && <p className={styles.caption}>{keepRoads(photo.caption)}</p>}
                </div>
                {(showDescription || (photo.description === null && pendingCopy !== null)) && (
                    // The words follow the title as they are. Only the pending copy, a note and not the photograph's words, takes the label.
                    <div className={styles.description} aria-hidden={showDescription && altShown ? true : undefined}>
                        {showDescription ? (
                            <p className={styles.descriptionText}>{keepRoads(photo.description ?? '')}</p>
                        ) : (
                            <>
                                <p className={styles.label}>{DESCRIPTION_LABEL}</p>
                                <p className={styles.pending} data-description="pending">
                                    {pendingCopy}
                                </p>
                            </>
                        )}
                    </div>
                )}
                {facts.length > 0 && (
                    <div className={styles.technical}>
                        <button
                            type="button"
                            className={styles.control}
                            aria-expanded={technicalOpen}
                            aria-controls={technicalId}
                            data-viewer-focus="technical"
                            onClick={() => {
                                revealPanel.current = !technicalOpen;
                                setTechnicalOpen(!technicalOpen);
                            }}
                        >
                            {TECHNICAL_LABEL}
                            {technicalOpen ? <ChevronUp aria-hidden="true" {...WORD_ICON} /> : <ChevronDown aria-hidden="true" {...WORD_ICON} />}
                        </button>
                        <div ref={panel} id={technicalId} className={styles.panel} hidden={!technicalOpen}>
                            <dl className={styles.facts}>
                                {facts.map((fact) => (
                                    <div key={fact.key} className={styles.fact}>
                                        <dt>{fact.label}</dt>
                                        <dd>{fact.value}</dd>
                                    </div>
                                ))}
                            </dl>
                        </div>
                    </div>
                )}
                <Copyright />
            </section>
        </>
    );

    // Outside a shell this is the whole Viewer, on its own surface root.
    if (shell === null) {
        return (
            <main data-surface="viewer" data-viewer-mode="page" className={styles.viewer} style={surface}>
                {content}
            </main>
        );
    }
    // In the shell its pieces sit in the shell's grid, and the accent reaches the controls it renders before the shell takes them.
    // Once the shell has them, its root carries the accent for both rules, so a move can change them together at the lift.
    return (
        <div className={styles.content} style={claimed ? undefined : surface} data-viewer-photo={photo.id}>
            {content}
        </div>
    );
}
