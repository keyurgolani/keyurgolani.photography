import { dropOlderWords, forgetDraft, holdsDraft, keepOlderWords, keepUnderDecorative, olderWords, rememberDraft, rememberedDraft, setAside } from '../inbox/journey';
import { asStored } from '@/lib/catalog/plain-text';
import type { WordsField } from '@/lib/curation/series-view';

/** What the tab keeps of a placed photograph's words, typed in its row on a series' page and not saved (journey.ts). */

const TEXTS = ['title', 'description', 'caption', 'location'] as const satisfies readonly WordsField[];
/** What the form holds and sends. */
export type Typed = Record<WordsField, string> & { decorative: boolean };

/** Where this tab keeps a photograph's words, apart from its Inbox item's. */
export const keyOf = (photoId: string) => `words:${photoId}`;
/** What was typed was typed over these, not over a version, which a publish moves on too. A photograph with no location reads as it did before the form had one, so what a tab kept then stands. */
export const basisOf = ({ title, description, caption, location, decorative }: Typed) => JSON.stringify([title, description, caption, decorative, ...(location === '' ? [] : [location])]);

/** Whether two sets of words are stored as one. A decorative photograph has no description, whatever its field holds. */
export function sameWords(a: Typed, b: Typed): boolean {
    return a.decorative === b.decorative && TEXTS.every((name) => (name === 'description' && a.decorative) || asStored(a[name]) === asStored(b[name]));
}

/** Whether this tab holds words typed for the photograph and not saved. */
export const holdsWords = (photoId: string) => unkept.has(keyOf(photoId)) || holdsDraft(keyOf(photoId)) || TEXTS.some((name) => olderWords(keyOf(photoId), name).length > 0);

/** Typed in a browser that wouldn't keep it: there until the page is left, so closing the form loses none either. */
const unkept = new Map<string, { basis: string; fields: Record<string, string> }>();

/** The fields that differ from what's stored: only those are the curator's own, to be offered if others come to be stored. */
function changed(words: Typed, typed: Typed): Record<string, string> {
    const texts = TEXTS.filter((name) => asStored(typed[name]) !== words[name]).map((name) => [name, typed[name]]);
    return Object.fromEntries([...texts, ...(typed.decorative === words.decorative ? [] : [['decorative', typed.decorative ? 'on' : 'off']])]);
}

/** Keeps what's typed, or forgets it once it's what's stored. False when the browser wouldn't keep it. */
export function keepWords(photoId: string, words: Typed, typed: Typed): boolean {
    const key = keyOf(photoId);
    unkept.delete(key);
    const [basis, fields] = [basisOf(words), changed(words, typed)];
    if (Object.keys(fields).length === 0) {
        forgetDraft(key);
        return true;
    }
    if (rememberDraft(key, basis, fields)) return true;
    unkept.set(key, { basis, fields });
    return false;
}

/** Once the words are stored, what was typed is no draft any more. A description saved as decorative stays in the tab, since nothing stores it. */
export function forgetWords(photoId: string, saved: Typed): void {
    unkept.delete(keyOf(photoId));
    forgetDraft(keyOf(photoId));
    keepUnderDecorative(keyOf(photoId), saved.decorative ? saved.description : null);
}

/** Words that Put it back took out of the draft: offered in the form, so a press on it by mistake loses none. */
export function keepUndone(photoId: string, was: Typed, undone: Typed): void {
    const fields = changed(was, undone);
    for (const name of TEXTS) if (fields[name]?.trim()) keepOlderWords(keyOf(photoId), name, fields[name].trim());
}

/** What the form opens with: the words typed here before over the same stored ones, or those stored, and any typed before they changed. */
export function opening(photoId: string, words: Typed): { typed: Typed; older: Record<WordsField, string[]> } {
    const key = keyOf(photoId);
    const basis = basisOf(words);
    setAside(key, basis, TEXTS);
    const there = unkept.get(key);
    const older = Object.fromEntries(
        TEXTS.map((name) => {
            const all = [...olderWords(key, name), ...(there && there.basis !== basis && there.fields[name]?.trim() ? [there.fields[name].trim()] : [])];
            // Words the photograph holds now need no offer.
            const held = all.filter((entry) => asStored(entry) === words[name]);
            for (const entry of held) dropOlderWords(key, name, entry);
            return [name, all.filter((entry) => !held.includes(entry))];
        }),
    ) as Record<WordsField, string[]>;
    const { decorative, ...draft } = (there?.basis === basis ? there.fields : rememberedDraft(key, basis)) ?? {};
    return { typed: { title: words.title, description: words.description, caption: words.caption, location: words.location, ...draft, decorative: decorative === undefined ? words.decorative : decorative === 'on' }, older };
}
