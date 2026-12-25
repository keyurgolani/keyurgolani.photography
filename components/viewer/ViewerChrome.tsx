'use client';

import { ArrowLeft, ArrowRight, X, ZoomIn, ZoomOut } from 'lucide-react';
import Link from 'next/link';
import type { MouseEvent } from 'react';
import { isBefore, markViewerClose } from '@/components/series/returnPosition';
import LinkPending from '@/components/site/LinkPending';
import type { ViewerChromeState, ViewerMode } from './viewerContext';
import type { ViewerStep } from './viewerKeys';
import { LONE_ICON, WORD_ICON } from '../iconSizes';
import { positionRoom } from '../positionLabel';
import { CLOSE_LABEL, NEXT_LABEL, PREVIOUS_LABEL, ZOOM_LABEL, headingLabel, positionLabel } from './viewerLabels';
import styles from './StoryViewer.module.css';

/** What the shell does with the controls. Null is the server's form, before the shell takes them over. */
export interface ViewerChromeActions {
    step(step: ViewerStep): void;
    /** A pointer has come onto an arrow, or focus has: a press may follow. */
    toward(step: ViewerStep): void;
    close(): void;
}

export interface ViewerChromeProps {
    state: ViewerChromeState;
    mode: ViewerMode;
    headingId?: string;
    zoomed: boolean;
    onZoom?: () => void;
    actions: ViewerChromeActions | null;
}

const STEPS = {
    previous: { label: PREVIOUS_LABEL, hint: 'Previous', className: styles.previous, icon: <ArrowLeft aria-hidden="true" {...LONE_ICON} /> },
    next: { label: NEXT_LABEL, hint: 'Next', className: styles.next, icon: <ArrowRight aria-hidden="true" {...LONE_ICON} /> },
} as const;

/**
 * Previous or Next. In the shell it's a button that survives every move, so
 * focus stays on it. At an end it stays a focusable button with
 * `aria-disabled`, never `disabled`, which would drop focus to the document,
 * and pressing it only announces the end. In the server's form, before the
 * shell takes over, a direction that has a photograph is a link that replaces
 * the history entry, so the page moves even before it hydrates.
 */
function Step({ step, href, zoomed, actions }: { step: ViewerStep; href: string | null; zoomed: boolean; actions: ViewerChromeActions | null }) {
    const { label, hint, className, icon: arrow } = STEPS[step];
    const icon = (
        <>
            {arrow}
            {/* For a resting mouse alone (.hint): its name says it to everyone else. Never on the zoomed photograph, which runs under it. */}
            {!zoomed && (
                <span className={styles.hint} aria-hidden="true">
                    {hint}
                </span>
            )}
        </>
    );
    const classes = `${styles.step} ${className}`;
    if (actions === null && href !== null) {
        return (
            <Link href={href} replace prefetch={false} className={classes} aria-label={label} data-viewer-step={step} data-glass="control">
                {icon}
            </Link>
        );
    }
    return (
        <button
            type="button"
            className={classes}
            aria-label={label}
            aria-disabled={href === null ? 'true' : undefined}
            data-viewer-step={step}
            data-glass="control"
            onPointerEnter={actions === null ? undefined : () => actions.toward(step)}
            onFocus={actions === null ? undefined : () => actions.toward(step)}
            onClick={actions === null ? undefined : () => actions.step(step)}
        >
            {icon}
        </button>
    );
}

/**
 * A plain activation of Close on the photograph's own page (#256), a click or Enter: the series page it lands on puts
 * focus on the photograph's entry, or its heading, as the modal's Close does. The link takes the photograph's place in
 * the history, so the browser's Back leads on from the series and not back into what was closed. Reloaded over its series,
 * the photograph has that page right before it, so Close is a Back to it, as the modal's is. A modified click opens elsewhere.
 */
function onPageClose(event: MouseEvent<HTMLAnchorElement>, closeHref: string, actions: ViewerChromeActions | null): void {
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    markViewerClose(closeHref);
    if (actions === null || !isBefore(closeHref)) return;
    event.preventDefault();
    actions.close();
}

/**
 * The Viewer's controls (#7, kept apart by #9): the header with Close, the
 * series title and position, and Zoom, then Previous and Next. The shell
 * renders them once and keeps them across moves. Close links back to the
 * series on a page, and in the modal it's a button the shell closes with.
 */
export default function ViewerChrome({ state, mode, headingId, zoomed, onZoom, actions }: ViewerChromeProps) {
    const { seriesTitle, closeHref, previousHref, nextHref, position, total, hasImage, namedByPlace } = state;
    return (
        <>
            <header className={styles.header}>
                {mode === 'modal' && actions !== null ? (
                    <button type="button" className={styles.control} onClick={actions.close} data-viewer-close="">
                        <X aria-hidden="true" {...WORD_ICON} />
                        {CLOSE_LABEL}
                    </button>
                ) : (
                    <Link href={closeHref} replace prefetch={false} className={styles.control} onClick={mode === 'page' ? (event) => onPageClose(event, closeHref, actions) : undefined} data-viewer-close="">
                        <X aria-hidden="true" {...WORD_ICON} />
                        {CLOSE_LABEL}
                        <LinkPending />
                    </Link>
                )}
                <div className={styles.heading} id={headingId}>
                    {/* Named "{series title}, photograph 3 of 12" (#7) by its aria-label; the title it shows is hidden from screen
                        readers, so it's said once. The image says "Photograph N of T" for a photograph named by its place, so this doesn't. */}
                    <h1 className={styles.series} aria-label={headingLabel(seriesTitle, position, total, namedByPlace)}>
                        <span aria-hidden="true">{seriesTitle}</span>
                    </h1>
                    {/* The numbers are for the eye: the heading says the place in words. */}
                    <p className={styles.position} style={positionRoom(total)}>
                        <span aria-hidden="true">{positionLabel(position, total)}</span>
                    </p>
                </div>
                {/* With no usable set, or a file that failed, there's nothing to enlarge. aria-disabled keeps focus on Zoom when a move lands on such a photo. */}
                <button
                    type="button"
                    className={`${styles.control} ${styles.zoom}`}
                    // Where focus goes when the zoomed region it was in resets (#178).
                    data-viewer-zoom=""
                    aria-pressed={zoomed && hasImage}
                    aria-disabled={hasImage ? undefined : 'true'}
                    // The server's form, which nothing answers until the page wakes.
                    data-asleep={hasImage && onZoom === undefined ? '' : undefined}
                    onClick={hasImage ? onZoom : undefined}
                >
                    {zoomed && hasImage ? <ZoomOut aria-hidden="true" {...WORD_ICON} /> : <ZoomIn aria-hidden="true" {...WORD_ICON} />}
                    {ZOOM_LABEL}
                </button>
            </header>
            <Step step="previous" href={previousHref} zoomed={zoomed} actions={actions} />
            <Step step="next" href={nextHref} zoomed={zoomed} actions={actions} />
        </>
    );
}
