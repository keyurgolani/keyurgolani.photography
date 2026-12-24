import { useEffect, useState, type RefObject } from 'react';
import { stopFetching } from '@/components/stopFetching';
import { useOnline } from '@/components/site/onlineStatus';

/**
 * The width whose file the zoomed photograph can show, or null until there is one. The larger file is fetched beside the
 * one on screen, through the same sources, and takes its place only once it's in: asked for in place, a file that
 * couldn't come (Zoom pressed with no connection) took the photograph away with it. One that failed is asked for again
 * when the connection returns.
 */
export function useZoomFile(frame: RefObject<HTMLElement | null>, wanted: number | null): number | null {
    const online = useOnline();
    const [ready, setReady] = useState<number | null>(null);
    useEffect(() => {
        const shown = frame.current?.querySelector('picture');
        if (wanted === null || wanted === ready || !shown) return;
        let probe: HTMLImageElement | null = null;
        const ask = (sources: HTMLSourceElement[]) => {
            const picture = document.createElement('picture');
            for (const source of sources) {
                const copy = source.cloneNode() as HTMLSourceElement;
                copy.sizes = `${wanted}px`;
                picture.append(copy);
            }
            const image = document.createElement('img');
            probe = image;
            image.onload = () => setReady(wanted);
            // AVIF first and then WebP, as the photograph itself goes (ResponsivePhoto).
            image.onerror = () => {
                const webp = sources.filter((source) => source.type !== 'image/avif');
                if (webp.length < sources.length) ask(webp);
            };
            // In its <picture> before it has a file to ask for, so it asks only for the one the sources pick.
            picture.append(image);
            image.src = shown.querySelector('img')!.src;
        };
        ask([...shown.querySelectorAll('source')]);
        return () => {
            if (probe === null) return;
            probe.onload = probe.onerror = null;
            if (!probe.complete) stopFetching(probe);
        };
    }, [frame, wanted, ready, online]);
    return ready;
}
