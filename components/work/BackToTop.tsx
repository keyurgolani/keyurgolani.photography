'use client';

import type { MouseEvent } from 'react';
import { focusableHeading } from '@/components/series/returnPosition';
import { TOP, TOP_NAME } from './titleId';

/**
 * Up to the title in place, with focus on it, so the next Tab is the page's first photograph. The link's own jump would add
 * a history entry without Next's state, and coming back to it would reload the page and lose the visitor's place.
 */
export default function BackToTop({ titleId, className }: { titleId: string; className: string }) {
    const toTop = (event: MouseEvent<HTMLAnchorElement>) => {
        if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        const title = document.getElementById(titleId);
        if (title !== null) focusableHeading(title).focus({ preventScroll: true });
        window.scrollTo({ top: 0, behavior: 'instant' });
    };
    return (
        <a href={`#${titleId}`} className={className} aria-label={TOP_NAME} onClick={toTop}>
            {TOP}
        </a>
    );
}
