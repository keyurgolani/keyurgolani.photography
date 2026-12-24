'use client';

import { useLayoutEffect, useRef } from 'react';

/** Each cover's last file that was on screen, by its shared name (coverTravelName()). The browser has it already. */
const seen = new Map<string, string>();

/**
 * On a slow connection a cover travels between Work and its series page before the next page's own file is in. The file
 * the last page showed stands in behind it until then, cropped as the cover is, so the photograph never turns into a
 * blur or an empty box on the way. Before paint, and only for a file that isn't in yet. Nothing more is downloaded.
 */
export function useCoverStandIn(name: string | null | undefined) {
    const image = useRef<HTMLImageElement>(null);
    useLayoutEffect(() => {
        const shown = image.current;
        if (!name || shown === null) return;
        const last = seen.get(name);
        if (last !== undefined && !shown.complete) {
            const { objectFit, objectPosition } = getComputedStyle(shown);
            Object.assign(shown.style, { backgroundImage: `url("${last}")`, backgroundPosition: objectPosition, backgroundSize: objectFit, backgroundRepeat: 'no-repeat' });
        }
        return () => {
            if (shown.complete && shown.naturalWidth > 0) seen.set(name, shown.currentSrc);
        };
    }, [name]);
    return image;
}
