import { startTransition, useActionState, useMemo, useState } from 'react';
import { keepPage } from '../keepPage';
import { savePhotoWords } from './actions';
import type { Offer } from './useOrder';
import { useAnswerAmong } from './useTurn';
import { forgetWords, keepUndone, sameWords, type Typed } from './wordsDraft';
import { IDLE_WORDS, type PhotoWords, type SequencePhoto, type WordsActionState } from '@/lib/curation/series-view';

/** A save, as sent: the photograph's version then, and the words it was to hold. */
interface Saved {
    photoId: string;
    version: number;
    /** The words it had. */
    was: Typed;
    typed: Typed;
}

interface Kept {
    answer: WordsActionState;
    /** The last save that was made, which Put it back takes back. */
    saved: Saved | null;
    /** One that got no answer, and may have been made all the same. */
    lost: Saved | null;
    /** What the page showed of the photograph when the answer's press went. */
    shown: string;
}

/** A photograph with its words read. */
type Worded = { id: string; words: PhotoWords };

/**
 * The words of a series' photographs, saved one photograph at a time, and the last save put back. They're the
 * photograph's own record, not the series', so a save waits for nobody's turn (useTurn.ts). Like a move's, Put it back
 * is offered while the page shows what the save left: that version, with those words. So it's there too after a save
 * whose answer was lost, once the page shows it was made, and goes once anything else has changed the photograph.
 */
export function usePhotoWords(photos: readonly SequencePhoto[], base: string) {
    const run = useMemo(() => {
        const kept = keepPage(savePhotoWords);
        return async (previous: Kept, { form, saved, shown }: { form: FormData; saved: Saved; shown: string }): Promise<Kept> => {
            const back = form.get('op') === 'back';
            const answer = await kept(previous.answer, form);
            // The answer before it goes: "Saved the words" isn't to be read as this press's.
            if (answer === previous.answer) return { ...previous, answer: IDLE_WORDS, lost: back ? previous.lost : saved };
            if (answer.status === 'done' || answer.status === 'unchanged') {
                // Before the page that follows it is shown, whose form would offer them as older words.
                if (back) keepUndone(saved.photoId, saved.was, saved.typed);
                else forgetWords(saved.photoId, saved.typed);
            }
            if (answer.status !== 'done') return { ...previous, answer, shown };
            return { answer, saved: back ? null : saved, lost: null, shown };
        };
    }, []);
    const [{ answer, saved, lost, shown }, dispatch, saving] = useActionState(run, { answer: IDLE_WORDS, saved: null, lost: null, shown: '' });
    const { old, press } = useAnswerAmong(answer);
    /** The finished save that words were typed after: "Saved the words" isn't said beside "Not saved yet" (gc-6). */
    const [typedSince, setTypedSince] = useState<WordsActionState | null>(null);
    const typed = () => {
        if (answer.status === 'done' || answer.status === 'unchanged') setTypedSince(answer);
    };
    /** A photograph as the page shows it: the version and live revision its save is checked against. */
    const shownNow = (photoId: string) => `${photos.find((photo) => photo.id === photoId)?.words?.version} ${base}`;
    const send = (sent: Saved, op: 'save' | 'back', version: number) => {
        if (saving) return;
        const form = new FormData();
        const { typed, photoId } = sent;
        for (const [name, value] of Object.entries({ op, photoId, version: String(version), base, title: typed.title, description: typed.description, caption: typed.caption, location: typed.location, decorative: typed.decorative ? 'on' : 'off' })) form.set(name, value);
        press();
        startTransition(() => dispatch({ form, saved: sent, shown: shownNow(photoId) }));
    };
    const save = ({ id, words }: Worded, typed: Typed) => send({ photoId: id, version: words.version, was: words, typed }, 'save', words.version);
    const standing = [lost, saved].find((one) => {
        const words = photos.find((photo) => photo.id === one?.photoId)?.words;
        return !!one && !!words && words.version === one.version + 1 && sameWords(words, one.typed);
    });
    const name = photos.find((photo) => photo.id === standing?.photoId)?.name;
    // Nor a "changed since" the page has caught up with, as useOrder.ts's.
    const past = old || typedSince === answer || (answer.status === 'stale' && answer.photoId !== null && shown !== shownNow(answer.photoId));
    const state = past ? IDLE_WORDS : answer;
    const offers: Offer[] = standing ? [{ undo: { kind: 'words', op: 'back', id: standing.photoId, text: `${name} had other words before.`, fields: () => ({}) }, fresh: standing === saved && state.status === 'done' && state.action === 'save' }] : [];
    const putBack = () => standing && send(standing, 'back', standing.version + 1);
    return { state, answered: answer, saving, save, typed, offers, putBack };
}
