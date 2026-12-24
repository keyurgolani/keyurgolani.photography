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

/**
 * What's chosen in a form and not sent yet, which this tab keeps as useKeptText() does its text, until it's what's
 * stored. `chosen` is null until something is. For a form keyed by what's stored: `isStored` is asked
 * of a kept choice as the form mounts, and `isGone` whether the photograph it names has left.
 */
export function useKeptChoice(key: string, isStored: (fields: Record<string, string>) => boolean, isGone: (fields: Record<string, string>) => boolean) {
    const [chosen, setChosen] = useState<Record<string, string> | null>(null);
    const [kept, setKept] = useState(true);
    useEffect(() => {
        const had = rememberedDraft(key, BASIS);
        if (had === null) return;
        if (isStored(had) || isGone(had)) forgetDraft(key);
        else setChosen(had);
        // Only as the form mounts: after that it's the curator's own choices that change this.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);
    const choose = (fields: Record<string, string>) => {
        // As it's typed, even where it comes to the stored one: "25." on the way to 25.5 mustn't turn back into 25.
        setChosen(fields);
        if (isStored(fields)) forgetDraft(key);
        else setKept(rememberDraft(key, BASIS, fields));
    };
    return { chosen, choose, kept };
}

/** The keys of an item's fields that aren't its description, by the action that sends each. */
export const KEPT_FIELD = { dismiss: 'reason:dismiss', archive: 'reason:archive', release: 'reason:release', bind: 'path' } as const;
export const keptFieldKey = (id: string, action: keyof typeof KEPT_FIELD) => `${KEPT_FIELD[action]}:${id}`;
