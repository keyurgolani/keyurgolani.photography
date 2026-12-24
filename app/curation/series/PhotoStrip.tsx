import { useEffect, useRef, type MouseEvent } from 'react';
import Thumbnail from './Thumbnail';
import series from './series.module.css';
import type { SequencePhoto } from '@/lib/curation/series-view';

/**
 * Photographs, small, under a list that names them: a press on one chooses it there, since a photograph is known by
 * sight sooner than by its title, and titles repeat. On a phone it's one row to swipe. Hidden from a screen reader and
 * out of the tab order: the list does the same.
 */
export default function PhotoStrip({ photos, photoId, onChoose }: { photos: readonly SequencePhoto[]; photoId: string; onChoose: (photoId: string) => void }) {
    const strip = useRef<HTMLSpanElement>(null);
    // The one chosen, also from the list, is in view. Only the strip moves, never the page.
    useEffect(() => {
        const box = strip.current;
        const at = box?.querySelector<HTMLElement>('[data-chosen]');
        if (!box || !at) return;
        box.scrollLeft = at.offsetLeft - (box.clientWidth - at.offsetWidth) / 2;
        box.scrollTop = at.offsetTop - (box.clientHeight - at.offsetHeight) / 2;
    }, [photoId]);
    const choose = (event: MouseEvent<HTMLElement>) => {
        const pressed = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-choose]')?.dataset.choose : undefined;
        if (pressed) onChoose(pressed);
    };
    return (
        <span ref={strip} className={series.strip} aria-hidden="true" tabIndex={-1} onClick={choose}>
            {photos.map((photo) => (
                <span key={photo.id} data-choose={photo.id} data-chosen={photo.id === photoId ? 'true' : undefined}>
                    <Thumbnail url={photo.thumbnailUrl} />
                </span>
            ))}
        </span>
    );
}
