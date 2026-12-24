'use client';

import { useLayoutEffect, useRef, type RefObject } from 'react';
import { DURATION_MS } from '@/components/motion/tokens';

/** Each cover's last file that was on screen, by its shared name (coverTravelName()). The browser has it already. */
const seen = new Map<string, string>();
/** Each cover on the page now, by the same name. */
const here = new Map<string, HTMLImageElement>();

/** Next's page waits for the running view transition to end, so a link pressed while a cover still travels ends it there. */
const letGo = (event: MouseEvent) => {
    if (event.target instanceof Element && event.target.closest('a[href]')) (document as Document & { activeViewTransition?: { skipTransition(): void } | null }).activeViewTransition?.skipTransition();
};

/**
 * On a slow connection a cover travels between Work and its series page before the next page's own file is in. The file
 * the last page showed stands in behind it until then, cropped as the cover is, so the photograph never turns into a
 * blur or an empty box on the way. Before paint, and only for a file that isn't in yet. Nothing more is downloaded.
 * An image with a ref already passes it.
 */
export function useCoverStandIn(name: string | null | undefined, ref?: RefObject<HTMLImageElement | null>) {
    const own = useRef<HTMLImageElement>(null);
    const image = ref ?? own;
    useLayoutEffect(() => {
        // One listener however many covers there are, and it stays: the next page may be one with none.
        document.addEventListener('click', letGo, true);
        const shown = image.current;
        if (!name || shown === null) return;
        here.set(name, shown);
        const last = seen.get(name);
        if (last !== undefined && !shown.complete) {
            const { objectFit, objectPosition } = getComputedStyle(shown);
            Object.assign(shown.style, { backgroundImage: `url("${last}")`, backgroundPosition: objectPosition, backgroundSize: objectFit, backgroundRepeat: 'no-repeat' });
        }
        return () => {
            if (here.get(name) === shown) here.delete(name);
            if (shown.complete && shown.naturalWidth > 0) seen.set(name, shown.currentSrc);
        };
    }, [name, image]);
    return image;
}

/** A duration token's milliseconds. The built stylesheet may say .6s for 600ms. Reduced motion makes it 0. */
const msOf = (token: string) => {
    const value = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
    return (parseFloat(value) || 0) * (value.endsWith('ms') ? 1 : 1000);
};

/**
 * The cover left behind says its travel has begun (its ViewTransition's onShare, before the first frame is drawn). Only
 * the photograph travels, so the frame it's going to would wait there at full size, empty. Its box, and
 * its surround where the theme has one, come in over the last third of the way instead, round a photograph that has all
 * but arrived.
 */
export function arriveInFrame(name: string | null | undefined) {
    const frame = name ? here.get(name)?.closest<HTMLElement>('[data-cover], [data-photo]') : null;
    const duration = msOf('--motion-slow');
    if (!frame || duration === 0) return;
    // The outline too: the pointer that pressed is often over the new cover, which marks itself with one.
    const bare = { backgroundColor: 'transparent', boxShadow: 'none', outlineColor: 'transparent' };
    frame.animate([bare, { ...bare, offset: 2 / 3 }], duration);
    // It travels at full strength, and Work fades a cover a little away from the middle of the screen: that eases in once it's there.
    const settled = duration + DURATION_MS.base;
    if (parseFloat(getComputedStyle(frame).opacity) < 1) frame.animate([{ opacity: 1 }, { opacity: 1, offset: duration / settled }, {}], settled);
}
