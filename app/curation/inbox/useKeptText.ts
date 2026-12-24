import { useCallback, useEffect, useRef, useState } from 'react';
import { forgetDraft, rememberDraft, rememberedDraft } from './journey';

/** What's typed in one field and not sent yet. Nothing stored goes with it, so unlike an item's own words it has no version to be out of date with. */
const BASIS = 'typed';

/**
 * A field whose text this tab keeps until it's sent, as a reason or a new series' title: `key` names it, and starts
 * as every draft does, so sign-out clears it. `onRestore` runs when leaving the page and coming back put text in it.
 * `kept` is what DraftNote shows, or null while the field is empty.
 */
export function useKeptText(key: string, onRestore?: (text: string) => void): { text: string; setText: (text: string) => void; kept: boolean | null } {
    const [text, setState] = useState('');
    const [stored, setStored] = useState(true);
    const restore = useRef(onRestore);
    useEffect(() => {
        restore.current = onRestore;
    });
    // Once the page is hydrated: the server can't know what the tab holds.
    useEffect(() => {
        const had = rememberedDraft(key, BASIS)?.text ?? '';
        if (had === '') return;
        setState(had);
        restore.current?.(had);
    }, [key]);
    const setText = useCallback(
        (next: string) => {
            setState(next);
            if (next === '') forgetDraft(key);
            else setStored(rememberDraft(key, BASIS, { text: next }));
        },
        [key],
    );
    return { text, setText, kept: text === '' ? null : stored };
}

/** The keys of an item's fields that aren't its description, by the action that sends each. */
export const KEPT_FIELD = { dismiss: 'reason:dismiss', archive: 'reason:archive', release: 'reason:release', bind: 'path' } as const;
export const keptFieldKey = (id: string, action: keyof typeof KEPT_FIELD) => `${KEPT_FIELD[action]}:${id}`;
