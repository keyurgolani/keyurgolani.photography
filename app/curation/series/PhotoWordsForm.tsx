import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from 'react';
import { Save } from 'lucide-react';
import styles from '../curator.module.css';
import PressButton from '../PressButton';
import DraftNote from '../inbox/DraftNote';
import { dropOlderWords, keepOlderWords, underDecorative } from '../inbox/journey';
import MoreSummary from '../inbox/MoreSummary';
import OlderWords from '../inbox/OlderWords';
import { submitGate, submitOff } from '../inbox/useHydrated';
import series from './series.module.css';
import { keepWords, keyOf, opening, sameWords, type Typed } from './wordsDraft';
import { asStored, FIELD_LIMITS, lengthNote, oneLine } from '@/lib/catalog/plain-text';
import type { PhotoWords, WordsActionState, WordsField } from '@/lib/curation/series-view';

interface PhotoWordsFormProps {
    photoId: string;
    /** The photograph, by its place and name. */
    name: string;
    words: PhotoWords;
    /** The last answer, when it's about this photograph. */
    state: WordsActionState;
    /** In the describing view, not a row: the description comes first, and Save goes on to the next photograph, as Skip does. */
    describing?: { ready: boolean; onSkip: () => void };
    saving: boolean;
    /** Another change of the sequence is out. */
    pending: boolean;
    onSave: (typed: Typed) => void;
    /** Closes a row's form. What was typed stays in the tab. */
    onClose?: () => void;
    /** Something was typed, or taken back. */
    onTyped: () => void;
}

/**
 * A placed photograph's words, in its own row: its title, description, caption and location. Opened by a press on its name, and
 * keyed by the words stored, so a refresh that finds others opens it on those, with what was typed offered above its
 * field. The credit stays `photos edit`'s. The describing view (DescribeView.tsx) shows the same form beside a
 * photograph at a size to see it.
 */
export default function PhotoWordsForm({ photoId, name, words, state, describing, saving, pending, onSave, onClose, onTyped }: PhotoWordsFormProps) {
    const key = keyOf(photoId);
    // A row's is only ever mounted by a press, so the tab's storage is there from the first render. The describing view's is
    // in the server's HTML too, which can't know what the tab holds, so it takes that in once hydrated. Nothing is typed
    // before then: the submit gate drops it.
    const ready = describing?.ready ?? true;
    const [start, setStart] = useState(() => (ready ? opening(photoId, words) : null));
    const [typed, setTyped] = useState<Typed>(start?.typed ?? words);
    const [older, setOlder] = useState<Record<WordsField, string[]>>(start?.older ?? { title: [], description: [], caption: [], location: [] });
    const [kept, setKept] = useState(true);
    /** What the describing view folds away: a title waits in the open where there is none yet. By what's stored, so nothing moves as one is typed. */
    const away: readonly WordsField[] = words.title === '' ? ['caption', 'location'] : ['title', 'caption', 'location'];
    /** Whether the tab holds something for those. */
    const folded = ({ typed, older }: ReturnType<typeof opening>) => away.some((name) => older[name].length > 0 || asStored(typed[name]) !== words[name]);
    const [openMore, setOpenMore] = useState(() => !!start && folded(start));
    if (ready && !start) {
        const held = opening(photoId, words);
        setStart(held);
        setTyped(held.typed);
        setOlder(held.older);
        setOpenMore(folded(held));
    }
    const form = useRef<HTMLFormElement>(null);
    const title = useRef<HTMLInputElement>(null);
    const description = useRef<HTMLTextAreaElement>(null);
    const caption = useRef<HTMLTextAreaElement>(null);
    const location = useRef<HTMLInputElement>(null);
    const decorative = useRef<HTMLInputElement>(null);
    const more = useRef<HTMLDetailsElement>(null);
    const refs: Record<WordsField, RefObject<HTMLInputElement | HTMLTextAreaElement | null>> = { title, description, caption, location };
    const unsaved = !sameWords(typed, words);
    useEffect(() => {
        if (!describing) {
            // It opens under the row's buttons, which can be at the screen's bottom edge.
            form.current?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
            return;
        }
        // The view keeps the photograph on the screen, so focus moves nothing. A decorative one's description takes none.
        if (ready) (typed.decorative ? decorative : description).current?.focus({ preventScroll: true });
        // Once, as it opens.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [ready]);
    const change = (next: Partial<Typed>) => {
        if (saving) return;
        const now = { ...typed, ...next };
        setTyped(now);
        setKept(keepWords(photoId, words, now));
        onTyped();
    };
    const error = state.status === 'invalid' && state.field ? { field: state.field, message: state.message } : null;
    const serial = state.status === 'idle' ? 0 : state.serial;
    useEffect(() => {
        if (error && away.includes(error.field) && more.current) more.current.open = true;
        if (error) refs[error.field].current?.focus();
        // The refs are stable; only a new answer moves focus.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [serial]);
    const dropOlder = (field: WordsField, text: string) => {
        if (saving) return;
        dropOlderWords(key, field, text);
        setOlder((now) => ({ ...now, [field]: now[field].filter((entry) => entry !== text) }));
        // The buttons go with the press, so focus goes to the field they're about.
        refs[field].current?.focus({ preventScroll: true });
        onTyped();
    };
    const applyOlder = (field: WordsField, text: string) => {
        if (saving) return;
        // What's typed there now and not saved takes the place of what goes in, so neither is lost.
        const now = typed[field].trim();
        const swapped = now !== '' && now !== text && asStored(now) !== words[field];
        if (swapped) keepOlderWords(key, field, now);
        change({ [field]: text, ...(field === 'description' ? { decorative: false } : {}) });
        dropOlder(field, text);
        if (swapped) setOlder((all) => ({ ...all, [field]: [...all[field].filter((entry) => entry !== now), now] }));
    };
    const offered = (field: WordsField) => <OlderWords words={older[field]} record="photograph" field={field} onUse={(text) => applyOlder(field, text)} onDiscard={(text) => dropOlder(field, text)} off={{ 'aria-disabled': saving || undefined }} />;
    /** A field's own attributes, and its refusal under it. */
    const field = (of: WordsField, hint?: string) => ({
        name: of,
        value: typed[of],
        autoComplete: 'off',
        // What's typed while a save is out would be in neither the save nor the page that follows it.
        readOnly: saving,
        'aria-invalid': error?.field === of || undefined,
        'aria-describedby': [error?.field === of ? `words-${of}-error` : null, hint].filter(Boolean).join(' ') || undefined,
    });
    const refusal = (of: WordsField) =>
        error?.field === of ? (
            <p className={styles.fieldError} id={`words-${of}-error`} data-state="invalid">
                {error.message}
            </p>
        ) : null;
    const submit = (event: FormEvent) => {
        event.preventDefault();
        if (!saving && !pending) onSave(typed);
    };
    // Each name starts with the words shown, then the photograph, since the page has a Title of the series' own (contract rule 2).
    const titleField = (
        <>
            {offered('title')}
            <label className={styles.label}>
                Title
                <input ref={title} className={styles.control} aria-label={`Title: ${name}`} {...field('title')} onChange={(event) => change({ title: oneLine(event.target.value) })} />
            </label>
            {refusal('title')}
        </>
    );
    const descriptionField = (
        <>
            {offered('description')}
            <label className={styles.label}>
                Description
                {/* One paragraph, as the server stores it: Enter adds no line break, and a pasted run of them becomes one space. */}
                <textarea
                    ref={description}
                    rows={3}
                    className={`${styles.control} ${styles.description}`}
                    aria-label={`Description: ${name}`}
                    {...field('description', 'words-description-hint')}
                    disabled={typed.decorative}
                    onKeyDown={(event: KeyboardEvent) => {
                        if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault();
                    }}
                    onChange={(event) => change({ description: oneLine(event.target.value) })}
                />
            </label>
            {refusal('description')}
            <p className={styles.hint} id="words-description-hint">
                {lengthNote(typed.description, FIELD_LIMITS.alt)} {words.suggested ? 'Suggested, and not marked ready yet: Publish asks you to, unless you write another here.' : 'What the photograph shows, for someone who can’t see it.'}
            </p>
            <label className={styles.check}>
                <input ref={decorative} type="checkbox" checked={typed.decorative} aria-label={`Decorative: it needs no description, ${name}`} onChange={(event) => change({ decorative: event.target.checked, ...(!event.target.checked && typed.description === '' ? { description: underDecorative(key) } : {}) })} />
                Decorative: it needs no description
            </label>
        </>
    );
    const captionField = (
        <>
            {offered('caption')}
            <label className={styles.label}>
                Caption
                <textarea ref={caption} rows={3} className={`${styles.control} ${styles.description}`} aria-label={`Caption: ${name}`} {...field('caption', 'words-caption-hint')} onChange={(event) => change({ caption: event.target.value })} />
            </label>
            {refusal('caption')}
            <p className={styles.hint} id="words-caption-hint">
                Shown with the photograph on the site. Its credit is changed with <code>photos edit</code>.
            </p>
        </>
    );
    const locationField = (
        <>
            {offered('location')}
            <label className={styles.label}>
                Location
                <input ref={location} className={styles.control} aria-label={`Location: ${name}`} {...field('location', 'words-location-hint')} onChange={(event) => change({ location: oneLine(event.target.value) })} />
            </label>
            {refusal('location')}
            <p className={styles.hint} id="words-location-hint">
                A place name visitors see among the series’ facts, such as Bhuj, Kutch. It is only what you type: never coordinates, and nothing from the file.
            </p>
        </>
    );
    const save = describing ? 'Save and next' : 'Save words';
    return (
        <form ref={form} className={series.wordsForm} method="post" data-row-form aria-label={`Words of ${name}`} onSubmit={submit} {...submitGate(ready)}>
            {describing ? (
                <>
                    {descriptionField}
                    {away.includes('title') ? null : titleField}
                    {/* Folded, since a photograph needs none of it to be published, but open where the tab holds something for it. */}
                    <details ref={more} className={styles.more} open={openMore} onToggle={(event) => setOpenMore(event.currentTarget.open)}>
                        <MoreSummary>{away.includes('title') ? 'Title, caption and location' : 'Caption and location'}</MoreSummary>
                        {away.includes('title') ? titleField : null}
                        {captionField}
                        {locationField}
                    </details>
                </>
            ) : (
                <>
                    {titleField}
                    {descriptionField}
                    {captionField}
                    {locationField}
                </>
            )}
            {unsaved ? <DraftNote kept={kept} /> : null}
            <div className={styles.actions}>
                <PressButton className={`${styles.button} ${styles.primary}`} aria-label={`${saving ? 'Saving…' : save}: ${name}`} off={saving || pending} working={saving ? 'Saving…' : null}>
                    <Save size={16} aria-hidden="true" />
                    {save}
                </PressButton>
                {describing ? (
                    <button type="button" className={styles.button} aria-label={`Skip: ${name}`} onClick={() => saving || describing.onSkip()} {...submitOff(saving)}>
                        Skip
                    </button>
                ) : (
                    <button type="button" className={styles.button} aria-label={`Close: ${name}`} onClick={onClose}>
                        Close
                    </button>
                )}
            </div>
        </form>
    );
}
