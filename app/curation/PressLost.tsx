'use client';

import { useEffect, useRef, useState } from 'react';
import { WifiOff, X } from 'lucide-react';
import styles from './curator.module.css';
import { PRESS_LOST_EVENT, type Lost } from './keepPage';

/** Only a press the server turned away can say nothing was written: any other may have arrived, and only its answer been lost. */
const TEXT: Record<Lost, string> = {
    unreachable: "The curator can't be reached, so that may not have been saved. This page is as you left it. Check your connection, then press the button again.",
    'signed-out': "You're signed out, so that wasn't saved. This page is as you left it. Sign in again in a new tab, then come back and press the button again.",
    'signed-out-since': "You're signed out, and what you pressed may have been saved before that. This page is as you left it. Sign in again in a new tab, then come back and press the button again.",
    updated: "The curator was updated while this page was open, so that wasn't saved. Refresh the page, then do it again.",
};

/**
 * What a press that got no answer says (keepPage.ts), over the top of the screen, since the button can be anywhere
 * down the page. A popover, so it also shows over the restore dialog. It goes with its close button, or when a button
 * on the page is pressed again.
 */
export default function PressLost() {
    const [lost, setLost] = useState<Lost | null>(null);
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const heard = (event: Event) => setLost((event as CustomEvent<Lost | null>).detail);
        window.addEventListener(PRESS_LOST_EVENT, heard);
        return () => window.removeEventListener(PRESS_LOST_EVENT, heard);
    }, []);
    useEffect(() => {
        if (lost) ref.current?.showPopover?.();
    }, [lost]);
    if (lost === null) return null;
    return (
        <div ref={ref} popover="manual" role="alert" className={`${styles.notice} ${styles.pressLost}`} data-tone="alert" data-state={lost}>
            <WifiOff size={18} aria-hidden="true" />
            <p>{TEXT[lost]}</p>
            <button type="button" className={styles.pressLostClose} aria-label="Close" onClick={() => setLost(null)}>
                <X size={18} aria-hidden="true" />
            </button>
            {lost === 'signed-out' || lost === 'signed-out-since' ? (
                <a className={styles.linkButton} href="/curation/login" target="_blank" rel="noopener">
                    Sign in
                    <span className={styles.visuallyHidden}> (opens in a new tab)</span>
                </a>
            ) : null}
            {lost === 'updated' ? (
                <button type="button" className={styles.button} onClick={() => window.location.reload()}>
                    Refresh
                </button>
            ) : null}
        </div>
    );
}
