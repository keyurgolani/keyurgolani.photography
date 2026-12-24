'use client';

import Link from 'next/link';
import { Undo2 } from 'lucide-react';
import type { RefObject } from 'react';
import styles from '../curator.module.css';
import series from './series.module.css';
import { offWhile, type Offer, type Undo } from './useOrder';
import type { OrderActionState, SeriesActionState, WordsActionState } from '@/lib/curation/series-view';

const TONE: Record<Exclude<SeriesActionState | OrderActionState | WordsActionState, { status: 'idle' }>['status'], 'done' | 'change' | 'alert' | undefined> = {
    done: 'done',
    // Nothing went wrong, so no tone: the plain box.
    unchanged: undefined,
    stale: 'change',
    busy: 'change',
    refused: 'alert',
    invalid: 'alert',
    failed: 'alert',
};

interface SeriesAnswerProps {
    state: SeriesActionState | OrderActionState | WordsActionState;
    regionRef: RefObject<HTMLDivElement | null>;
    refreshHref: string;
    onRefresh?: () => void;
    pinned?: boolean;
    /** What the section can put back: in the answer to the change itself, then in a line of its own once that has gone. */
    offers?: Offer[];
    onPutBack?: (undo: Undo) => void;
    pending?: boolean;
}

/**
 * A polite live region, there from the start, so an answer put in it is read
 * out, as the Inbox's AnswerRegion is. New series and Save use it, and so
 * does each of 2b's ordering sections. It takes focus after every answer
 * that isn't about one field, so focus never drops to the page's body and
 * the way on (Open, Refresh) is next. An answer about a field shows by that
 * field instead, and the field takes focus. `pinned`, under a list longer
 * than the screen, holds it at the bottom edge while the list runs past it.
 */
export default function SeriesAnswer({ state, regionRef, refreshHref, onRefresh, pinned, offers = [], onPutBack, pending = false }: SeriesAnswerProps) {
    const show = state.status !== 'idle' && state.field === undefined;
    const href = state.status !== 'idle' && 'href' in state ? state.href : undefined;
    const putBack = ({ undo }: Offer) => (
        // Named by what it undoes, since a page can offer more than one (contract rule 2).
        <button key={undo.kind} type="button" className={styles.button} aria-label={`Put it back: ${undo.text.replace(/\.$/, '')}`} onClick={() => onPutBack?.(undo)} {...offWhile(pending)}>
            <Undo2 size={16} aria-hidden="true" />
            Put it back
        </button>
    );
    const region = (
        <div role="status" aria-live="polite" ref={regionRef} tabIndex={-1}>
            {show ? (
                <div className={styles.notice} data-tone={TONE[state.status]} data-state={state.status}>
                    <p>{state.message}</p>
                    {state.status === 'done' && href && 'title' in state ? (
                        <Link className={styles.linkButton} href={href}>
                            Open {state.title}
                        </Link>
                    ) : null}
                    {offers.filter((offer) => offer.fresh).map(putBack)}
                    {/* A plain link, so the page is read again in full, as the Inbox's Refresh and review again is. An order's section reads it again in place instead. */}
                    {state.status === 'stale' ? (
                        <a
                            className={styles.linkButton}
                            href={refreshHref}
                            onClick={(event) => {
                                if (!onRefresh || event.metaKey || event.ctrlKey || event.shiftKey) return;
                                event.preventDefault();
                                onRefresh();
                            }}
                        >
                            Refresh
                        </a>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
    // Outside the region: it was said when the change was answered, and isn't read out again.
    const standing = offers.filter((offer) => !offer.fresh || !show).map((offer) => (
        <div key={offer.undo.kind} className={styles.notice}>
            <p>{offer.undo.text}</p>
            {putBack(offer)}
        </div>
    ));
    return pinned ? (
        <div className={series.pinned}>
            {region}
            {standing}
        </div>
    ) : (
        <>
            {region}
            {standing}
        </>
    );
}
