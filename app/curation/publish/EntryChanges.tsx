'use client';

import { useState } from 'react';
import { Check, ChevronDown, Undo2 } from 'lucide-react';
import curator from '../curator.module.css';
import { submitGate, useHydrated } from '../inbox/useHydrated';
import type { ChangedItem, ChangedView, OldValueOffer } from '@/lib/curation/publish-facts';
import { usePublishAnswer, type PublishFixes } from './HistoryContext';
import { Comparison, RefusalStrip } from './comparison';
import styles from './history.module.css';
import publish from './publish.module.css';

/**
 * What the live revision changed, folded under its History entry. A cover,
 * words, an order or a photograph's place in a series can go back to what it was, in the draft: the published
 * revisions stay as they are, and the rest of what went live stays live.
 */

const LABELS = { before: 'Before', after: 'Now live' };

function PutOldBack({ item, old, fixes }: { item: ChangedItem; old: OldValueOffer; fixes: PublishFixes }) {
    const ready = useHydrated();
    const refused = fixes.refusal?.rowId === item.key ? fixes.refusal : null;
    const off = refused !== null && !refused.retry;
    return (
        <div className={publish.restamp}>
            <form action={fixes.dispatch} {...submitGate(ready)}>
                <input type="hidden" name="intent" value="put-old-back" />
                <input type="hidden" name="kind" value={old.kind} />
                <input type="hidden" name="id" value={old.id} />
                <input type="hidden" name="field" value={old.field} />
                <input type="hidden" name="valueHash" value={old.valueHash} />
                <input type="hidden" name="oldHash" value={old.oldHash} />
                <input type="hidden" name="before" value={old.before} />
                <input type="hidden" name="active" value={old.live} />
                <button
                    type="submit"
                    className={curator.button}
                    aria-describedby={refused ? 'fix-refusal' : undefined}
                    aria-disabled={off || fixes.busy ? true : undefined}
                    data-off={off ? 'true' : undefined}
                    onClick={(event) => (off ? event.preventDefault() : fixes.guard(event, 'put-old-back'))}
                >
                    <Undo2 size={16} aria-hidden="true" />
                    {old.label ?? 'Put the old one back'}
                    <span className={curator.visuallyHidden}>: {old.record}</span>
                </button>
            </form>
            {refused ? <RefusalStrip refusal={refused} /> : null}
        </div>
    );
}

export default function EntryChanges({ changed }: { changed: ChangedView }) {
    const { fixes } = usePublishAnswer();
    // For the summary's words only: the element itself holds the state.
    const [open, setOpen] = useState(false);
    const plain = changed.items.filter((item) => !item.compare && !item.detail && !item.old && !item.why);
    const told = changed.items.filter((item) => !plain.includes(item));
    return (
        <details className={`${publish.collapse} ${styles.changed}`} onToggle={(event) => setOpen(event.currentTarget.open)}>
            <summary className={publish.collapseSummary}>
                <ChevronDown size={16} aria-hidden="true" className={publish.chevron} />
                {open ? 'Hide what it changed' : 'What it changed'}
            </summary>
            <ul className={publish.rows}>
                {told.map((item) => (
                    <li key={item.key} className={publish.row}>
                        <p className={styles.changedLine}>{item.summary}</p>
                        {item.detail ? <p className={publish.detail}>{item.detail}</p> : null}
                        {item.compare ? <Comparison compare={item.compare} labels={LABELS} /> : null}
                        {item.why ? (
                            <p className={`${publish.detail} ${styles.changedWhy}`}>
                                {item.back ? <Check size={14} aria-hidden="true" /> : null}
                                {item.why}
                            </p>
                        ) : null}
                        {item.old && fixes ? <PutOldBack item={item} old={item.old} fixes={fixes} /> : null}
                    </li>
                ))}
                {plain.map((item) => (
                    <li key={item.key} className={publish.row}>
                        <p className={styles.changedLine}>{item.summary}</p>
                    </li>
                ))}
                {changed.more > 0 ? (
                    <li className={publish.row}>
                        <p className={publish.detail}>
                            And {changed.more} more {changed.more === 1 ? 'change' : 'changes'}.
                        </p>
                    </li>
                ) : null}
            </ul>
        </details>
    );
}
