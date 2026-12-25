'use client';

import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { ImageOff } from 'lucide-react';
import styles from '../curator.module.css';
import { createInboxWatch, fetchInboxPictures, PICTURES_MAX_CHECKS, PICTURES_WATCH_MS, type InboxPictures, type PicturesAnswer } from '@/lib/curation/inbox-watch';

/**
 * A row's picture that was still being made as the page loaded. Its square
 * stays empty and its small line says "Picture on its way", since a crossed
 * out picture reads as a file that failed. PictureWatch asks for the ones made
 * since, and each goes into its own square, so no row moves.
 */

let settled: InboxPictures = {};
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
};
const settle = (next: InboxPictures) => {
    settled = next;
    for (const listener of listeners) listener();
};
/** Undefined while it's being made. */
const usePicture = (id: string) => useSyncExternalStore<string | null | undefined>(subscribe, () => settled[id], () => undefined);

/** 56 CSS px square, so a row is the same height whether its thumbnail has loaded, is still loading, or has none. */
const THUMB = 56;

/**
 * The row's thumbnail: the ready set's w400 WebP from the curator-only route, never the original, loaded only as the
 * row nears the screen. Its alt is empty, since the file name beside it names the photograph. Null is a picture that
 * won't come.
 */
export function RowThumbnail({ url }: { url: string | null }) {
    if (url !== null) return <img className={styles.thumb} src={url} alt="" width={THUMB} height={THUMB} loading="lazy" decoding="async" />;
    return (
        <span className={styles.thumb} data-thumb="none" aria-hidden="true">
            <ImageOff size={18} />
        </span>
    );
}

export function ArrivingThumbnail({ id }: { id: string }) {
    const url = usePicture(id);
    return url === undefined ? <span className={styles.thumb} data-thumb="making" aria-hidden="true" /> : <RowThumbnail url={url} />;
}

/** In the place of the row's age (`children`), which comes back with the picture, so the line never wraps for it. */
export function PictureNote({ id, children }: { id: string; children: ReactNode }) {
    return usePicture(id) === undefined ? 'Picture on its way' : children;
}

/** Asks for the pictures of `ids`, on the Inbox poll's own terms (lib/curation/inbox-watch.ts), until each has settled. */
export function PictureWatch({ ids }: { ids: string[] }) {
    const wanted = ids.join(' ');
    useEffect(() => {
        // The page has just read them all as still being made.
        settle({});
        const waiting = () => wanted.split(' ').filter((id) => settled[id] === undefined);
        const watch = createInboxWatch<PicturesAnswer>({
            check: () => fetchInboxPictures(waiting()),
            onAnswer: (answer) => {
                if (answer.kind !== 'summary') return;
                if (Object.keys(answer.pictures).length > 0) settle({ ...settled, ...answer.pictures });
                if (waiting().length === 0) watch.stop();
            },
            interval: PICTURES_WATCH_MS,
            maxChecks: PICTURES_MAX_CHECKS,
            now: () => Date.now(),
            setTimer: (run, ms) => globalThis.setTimeout(run, ms),
            clearTimer: (timer) => globalThis.clearTimeout(timer as ReturnType<typeof setTimeout>),
            hidden: () => document.hidden,
            offline: () => navigator.onLine === false,
        });
        const wake = () => watch.wake();
        const resume = () => watch.resume();
        document.addEventListener('visibilitychange', wake);
        window.addEventListener('online', resume);
        watch.start();
        return () => {
            watch.stop();
            document.removeEventListener('visibilitychange', wake);
            window.removeEventListener('online', resume);
        };
    }, [wanted]);
    return null;
}
