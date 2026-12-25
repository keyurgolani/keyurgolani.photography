'use client';

import { useRef, type FocusEvent } from 'react';
import { bringIntoRoom, px } from '@/components/bringIntoRoom';
import IntentPrefetchLink, { type IntentPrefetchLinkProps } from '@/components/IntentPrefetchLink';

export type WorkEntryLinkProps = Omit<IntentPrefetchLinkProps, 'onFocus' | 'onBlur'>;

/**
 * Brings a Work entry, its list item, cover and copy, into view once keyboard
 * focus has landed on its link, if some of it is off screen. The browser
 * scrolls only the title into view, and Chromium does that after the focus
 * event, centring it on Tab, so Shift+Tab back up the list could leave the
 * cover's top above the screen, and Tab down it could too (B3's body, item
 * 93). So it measures in the next frame, once the browser has scrolled, and
 * does nothing if focus has moved on. How far it scrolls is bringIntoRoom()'s.
 * The box is the entry grown by however far the link's ::after, its target
 * and focus ring (B3), reaches past it, --work-reach (6 px or the
 * surround, and half a rem) in most themes.
 */
function revealEntry(link: HTMLElement): void {
    requestAnimationFrame(() => {
        if (document.activeElement !== link) return;
        const entry = link.closest('li');
        if (entry === null) return;
        const ring = getComputedStyle(link, '::after');
        bringIntoRoom(entry, -px(ring.top), -px(ring.bottom));
    });
}

/**
 * Work's entry link (#171): B3's heading link, prefetching on intent (B10),
 * and revealing its entry on keyboard focus. Focus from a click or a tap,
 * which isn't :focus-visible, doesn't reveal, and neither does the window
 * coming back into focus onto the link it left.
 */
export default function WorkEntryLink(props: WorkEntryLinkProps) {
    /** Whether focus last left this link with the window, so its coming back is the window's, not the visitor's. */
    const leftWithWindow = useRef(false);
    const onBlur = (event: FocusEvent<HTMLAnchorElement>) => {
        leftWithWindow.current = event.relatedTarget === null && !document.hasFocus();
    };
    const onFocus = (event: FocusEvent<HTMLAnchorElement>) => {
        const refocus = (leftWithWindow.current && event.relatedTarget === null) || (event.relatedTarget === null && !document.hasFocus());
        leftWithWindow.current = false;
        if (refocus || !event.currentTarget.matches(':focus-visible')) return;
        revealEntry(event.currentTarget);
    };
    return <IntentPrefetchLink {...props} onFocus={onFocus} onBlur={onBlur} />;
}
