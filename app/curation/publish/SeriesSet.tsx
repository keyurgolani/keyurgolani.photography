'use client';

import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import curator from '../curator.module.css';
import type { SeriesSet } from '@/lib/curation/publish-facts';
import styles from './publish.module.css';

/** Rows folded into a native disclosure. A link to one opens it (jump.ts), and so does find in page. */
export function Fold({ label, about, children }: { label: (open: boolean) => string; about?: string; children: ReactNode }) {
    // For the summary's words only: the element itself holds the state.
    const [open, setOpen] = useState(false);
    return (
        <details className={styles.collapse} onToggle={(event) => setOpen(event.currentTarget.open)}>
            <summary className={styles.collapseSummary}>
                <ChevronDown size={16} aria-hidden="true" className={styles.chevron} />
                {label(open)}
                {about ? <span className={curator.visuallyHidden}>: {about}</span> : null}
            </summary>
            {children}
        </details>
    );
}

/** The series as it will be, small and uncropped, with what moves or joins outlined. The rows say the same in words, so it's hidden from a screen reader. */
export function Strip({ set }: { set: SeriesSet }) {
    return (
        <div className={styles.strip} aria-hidden="true">
            {set.strip.map((entry, index) => (
                <span key={entry.at} className={styles.stripEntry} data-changed={entry.changed ? 'true' : undefined}>
                    {entry.at > (set.strip[index - 1]?.at ?? 0) + 1 ? <span className={styles.stripGap}>…</span> : null}
                    <span className={styles.stripPhoto}>
                        {entry.src ? <img src={entry.src} alt="" loading="lazy" decoding="async" /> : <span className={styles.stripNone} />}
                        {set.kind === 'new' ? null : <span className={styles.stripPlace}>{entry.was === undefined ? entry.at : `${entry.was} → ${entry.at}`}</span>}
                    </span>
                </span>
            ))}
            {set.after > 0 ? <span className={styles.stripMore}>and {set.after} more</span> : null}
        </div>
    );
}
