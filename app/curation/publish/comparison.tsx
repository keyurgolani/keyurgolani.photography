'use client';

import { Fragment } from 'react';
import { CircleAlert } from 'lucide-react';
import curator from '../curator.module.css';
import { orderRuns, type Compare, type DisplayFacts, type OrderCompare } from '@/lib/curation/publish-facts';
import { shownText, type TextPart } from '@/lib/curation/text-diff';
import type { Refusal } from './HistoryContext';
import styles from './publish.module.css';

/** What a ledger row and History's What it changed both show: a change's two sides, and a refused press. */

function OrderBlock({ compare, side }: { compare: OrderCompare; side: 'before' | 'after' }) {
    const entries = compare[side];
    const runs = orderRuns(compare);
    const movedAt = side === 'before' ? compare.from : compare.to;
    // An added entry (`from` 0) has no place before, so only the draft's side marks it.
    const note = side === 'before' ? `, moves to ${compare.to}` : compare.from === 0 ? ', new here' : `, moved from ${compare.from}`;
    return (
        <>
            {runs.map((run, index) => {
                const previous = runs[index - 1];
                const gap = previous ? run[0] - (previous.at(-1) ?? 0) - 1 : 0;
                return (
                    <Fragment key={run[0]}>
                        {gap > 0 ? (
                            <p className={styles.orderGap}>
                                <span aria-hidden="true">…</span>
                                <span className={curator.visuallyHidden}>{gap === 1 ? '1 position' : `${gap} positions`} not shown</span>
                            </p>
                        ) : null}
                        <ol className={styles.order} start={run[0]}>
                            {run
                                .filter((position) => position <= entries.length)
                                .map((position) =>
                                    position === movedAt ? (
                                        <li key={position} className={styles.moved}>
                                            {compare.moved}
                                            {note}
                                        </li>
                                    ) : (
                                        <li key={position}>{entries[position - 1]}</li>
                                    ),
                                )}
                        </ol>
                    </Fragment>
                );
            })}
        </>
    );
}

/**
 * #198: one side of a text change, its words kept as they are and the rest in
 * `<del>` (the published side) or `<ins>` (the draft's), each with a hidden
 * word a screen reader says, since most don't announce the elements.
 */
function Words({ parts, side }: { parts: TextPart[]; side: 'before' | 'after' }) {
    return (
        <>
            {parts.map((part, index) => {
                if (part.type === 'same') return <Fragment key={index}>{part.text}</Fragment>;
                if (side === 'before' && part.type === 'removed') {
                    return (
                        <del key={index} className={styles.removed}>
                            <span className={curator.visuallyHidden}>removed: </span>
                            {shownText(part)}
                        </del>
                    );
                }
                if (side === 'after' && part.type === 'added') {
                    return (
                        <ins key={index} className={styles.added}>
                            <span className={curator.visuallyHidden}>added: </span>
                            {shownText(part)}
                        </ins>
                    );
                }
                return null;
            })}
        </>
    );
}

/** A change's two sides, or a new photograph's description. */
export function Comparison({ compare, labels }: { compare: Compare; labels: DisplayFacts['compareLabels'] }) {
    if (compare.type === 'description') {
        return (
            <dl className={styles.compare} data-single="true">
                <div>
                    <dt>{compare.label}</dt>
                    <dd>{compare.text}</dd>
                </div>
            </dl>
        );
    }
    if (compare.type === 'text') {
        return (
            <dl className={styles.compare}>
                <div>
                    <dt>{labels.before}</dt>
                    <dd>{compare.before === null ? <span className={styles.none}>None yet</span> : compare.diff ? <Words parts={compare.diff} side="before" /> : compare.before}</dd>
                </div>
                <div>
                    <dt>{labels.after}</dt>
                    <dd>{compare.after === null ? <span className={styles.none}>None</span> : compare.diff ? <Words parts={compare.diff} side="after" /> : compare.after}</dd>
                </div>
            </dl>
        );
    }
    if (compare.type === 'images') {
        // Both images in one box, side by side, filling the column.
        return (
            <dl className={`${styles.compare} ${styles.compareImages}`}>
                {(['before', 'after'] as const).map((side) => {
                    const picture = compare[side];
                    return (
                        <div key={side}>
                            <dt>{labels[side]}</dt>
                            <dd>{picture ? <img className={styles.compareImage} src={picture.src} alt={picture.alt} width={480} height={320} /> : <span className={styles.none}>None</span>}</dd>
                        </div>
                    );
                })}
            </dl>
        );
    }
    return (
        <dl className={styles.compare}>
            <div>
                <dt>{labels.before}</dt>
                <dd>
                    <OrderBlock compare={compare} side="before" />
                </dd>
            </div>
            <div>
                <dt>{labels.after}</dt>
                <dd>
                    <OrderBlock compare={compare} side="after" />
                </dd>
            </div>
        </dl>
    );
}

/** A refused fix: inside the fix, under its action, with focus on it (spec, Fixes on a row). One that may go through on a second press leaves that to its button. */
export function RefusalStrip({ refusal }: { refusal: Refusal }) {
    return (
        <div id="fix-refusal" tabIndex={-1} className={`${curator.notice} ${styles.refusal}`} data-tone="alert">
            <p>
                <CircleAlert size={16} aria-hidden="true" />
                {refusal.text}
            </p>
            {refusal.retry ? null : (
                <a className={`${curator.linkButton} ${styles.primaryLink}`} href="/curation/publish">
                    Load the latest changes
                </a>
            )}
        </div>
    );
}
