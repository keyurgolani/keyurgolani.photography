'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, WifiOff, X } from 'lucide-react';
import styles from './curator.module.css';
import { isSignedIn, PRESS_LOST_EVENT, type Lost } from './keepPage';

/** Only a press the server turned away can say nothing was written: any other may have arrived, and only its answer been lost. */
const TEXT: Record<Lost, string> = {
    unreachable: "The curator can't be reached, so that may not have been saved. This page is as you left it. Check your connection, then press the button again.",
    'signed-out': "You're signed out, so that wasn't saved. This page is as you left it. Sign in again in a new tab, then come back and press the button again.",
    'signed-out-since': "You're signed out, and what you pressed may have been saved before that. This page is as you left it. Sign in again in a new tab, then come back and press the button again.",
    updated: "The curator was updated while this page was open, so that wasn't saved. Refresh the page, then do it again.",
};

/** Once the page has seen the sign-in made in another tab. */
const SIGNED_IN = {
    'signed-out': "You're signed in again. This page is as you left it. Press the button again.",
    'signed-out-since': "You're signed in again. This page is as you left it. Press the button again: if your press was saved, the answer will say so.",
} as const;

/**
 * What a press that got no answer says (keepPage.ts), over the top of the screen, since the button can be anywhere
 * down the page. A popover, so it also shows over the restore dialog. It goes with its close button, or when a button
 * on the page is pressed again. Signing in again in another tab changes what it says, once this one is back in view.
 */
export default function PressLost() {
    const [lost, setLost] = useState<Lost | null>(null);
    const [signedIn, setSignedIn] = useState(false);
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const heard = (event: Event) => {
            setLost((event as CustomEvent<Lost | null>).detail);
            setSignedIn(false);
        };
        window.addEventListener(PRESS_LOST_EVENT, heard);
        return () => window.removeEventListener(PRESS_LOST_EVENT, heard);
    }, []);
    useEffect(() => {
        if (lost) ref.current?.showPopover?.();
    }, [lost]);
    const signedOut = lost === 'signed-out' || lost === 'signed-out-since' ? lost : null;
    // One look each time this tab comes back, never a timer.
    useEffect(() => {
        if (signedOut === null || signedIn) return;
        let here = true;
        // Coming back fires both events.
        let looking = false;
        const look = async () => {
            if (looking || document.visibilityState !== 'visible') return;
            looking = true;
            const yes = await isSignedIn();
            looking = false;
            if (yes && here) setSignedIn(true);
        };
        document.addEventListener('visibilitychange', look);
        window.addEventListener('focus', look);
        return () => {
            here = false;
            document.removeEventListener('visibilitychange', look);
            window.removeEventListener('focus', look);
        };
    }, [signedOut, signedIn]);
    if (lost === null) return null;
    const back = signedOut !== null && signedIn;
    return (
        <div ref={ref} popover="manual" role="alert" className={`${styles.notice} ${styles.pressLost}`} data-tone={back ? 'done' : 'alert'} data-state={back ? 'signed-in' : lost}>
            {back ? <Check size={18} aria-hidden="true" /> : <WifiOff size={18} aria-hidden="true" />}
            <p>{back ? SIGNED_IN[signedOut] : TEXT[lost]}</p>
            <button type="button" className={styles.pressLostClose} aria-label="Close" onClick={() => setLost(null)}>
                <X size={18} aria-hidden="true" />
            </button>
            {signedOut !== null && !back ? (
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
