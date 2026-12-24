'use client';

import { useState, type ReactNode } from 'react';
import { ListFilter } from 'lucide-react';
import styles from '../curator.module.css';

interface FilterFoldProps {
    /** The list's heading and summary, at the start of its header. */
    heading: ReactNode;
    /** What stands at the header's end, after Filter. */
    end: ReactNode;
    /** What goes between the header and the filters. */
    children?: ReactNode;
    /** The filters' form, or null when the inbox has nothing to filter. */
    filters: ReactNode;
    /** A filter is on, so the form starts open: it says which, and clears it. */
    filtered: boolean;
}

/**
 * The list's header, and its filters under it. Where the list is narrow, as on a phone and an upright tablet, the
 * filters wait behind the Filter button, so the photographs start higher up; the stylesheet hides the button and shows
 * the form where there's room for both.
 */
export default function FilterFold({ heading, end, children, filters, filtered }: FilterFoldProps) {
    const [open, setOpen] = useState(filtered);
    return (
        <>
            <header className={styles.listHeader}>
                {heading}
                {filters ? (
                    <button type="button" className={`${styles.button} ${styles.filterToggle}`} aria-expanded={open} aria-controls="inbox-filters" onClick={() => setOpen(!open)}>
                        <ListFilter size={17} aria-hidden="true" />
                        Filter
                    </button>
                ) : null}
                {end}
            </header>
            {children}
            {filters ? (
                <div className={styles.filterFold} id="inbox-filters" data-open={open || undefined}>
                    {filters}
                </div>
            ) : null}
        </>
    );
}
