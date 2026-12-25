'use client';

import { createContext, useContext, type MouseEvent } from 'react';
import type { Answer, Intent } from '@/lib/curation/publish-facts';

/** A refused fix. `retry`: the same press may go through next time, so its button stays on. */
export interface Refusal {
    rowId: string;
    text: string;
    intent: Intent | null;
    retry: boolean;
}

/** The screen's one action, for a control outside the ledger: where to post, whether a press waits, and what refused the last one. */
export interface PublishFixes {
    dispatch: (form: FormData) => void;
    busy: boolean;
    refusal: Refusal | null;
    guard: (event: MouseEvent<HTMLButtonElement>, intent?: Intent) => void;
}

/**
 * 15-4: what the Publish screen's own answer means for History below it. The
 * screen provides its latest result and whether a press is pending, so
 * History can pause its Restore buttons while Validate or Publish waits, and
 * show the history an answer that moved the pointer carries (spec, History
 * by 16-3 state).
 */
export interface PublishAnswerState {
    result: Answer | null;
    pending: boolean;
    sent: Intent | null;
    /** The browser's time zone, which is the owner's, for History's times, as 16-3's answers name theirs. UTC before hydration. */
    zone: string;
    /** What the live entry's Put the old one back posts through. */
    fixes?: PublishFixes;
}

export const PublishAnswerContext = createContext<PublishAnswerState>({ result: null, pending: false, sent: null, zone: 'UTC' });

export const usePublishAnswer = () => useContext(PublishAnswerContext);
