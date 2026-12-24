'use client';

import { startTransition, useActionState, useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from 'react';
import Link from 'next/link';
import { Save } from 'lucide-react';
import styles from '../curator.module.css';
import PressButton from '../PressButton';
import DraftNote from '../inbox/DraftNote';
import { dropOlderWords, forgetDraft, keepOlderWords, olderWords, rememberDraft, rememberedDraft, setAside } from '../inbox/journey';
import OlderWords from '../inbox/OlderWords';
import { submitGate, useHydrated } from '../inbox/useHydrated';
import { keepPage } from '../keepPage';
import { saveSeries } from './actions';
import SeriesAnswer from './SeriesAnswer';
import { UNSENT, useLatest, useTurn } from './useTurn';
import series from './series.module.css';
import { asStored, oneLine } from '@/lib/catalog/plain-text';
import { IDLE_SERIES, NOTHING_PUBLIC, publishNeeds, VISIBILITIES, VISIBILITY_HINT, VISIBILITY_LABEL, type SeriesActionState, type SeriesDetail, type SeriesField, type SeriesVisibility } from '@/lib/curation/series-view';

const save = keepPage(saveSeries);

const TEXTS = ['title', 'statement', 'shortStatement'] as const;
type TextName = (typeof TEXTS)[number];
/** The fields' names in a sentence. */
const TEXT_LABEL: Record<TextName, string> = { title: 'title', statement: 'statement', shortStatement: 'short statement' };

type Refs = Record<TextName, RefObject<HTMLInputElement | HTMLTextAreaElement | null>> & { visibility: RefObject<HTMLFieldSetElement | null> };

/** What takes focus for a refusal about `field`: the field, or for visibility the chosen radio, else the first. */
function focusTarget(refs: Refs, field: SeriesField): HTMLElement | null {
    if (field === 'visibility') {
        const group = refs.visibility.current;
        return group?.querySelector<HTMLInputElement>('input:checked') ?? group?.querySelector<HTMLInputElement>('input') ?? null;
    }
    return field === 'slug' ? null : refs[field].current;
}

/** The answer's words when it's about `name`, shown by that field. */
const errorFor = (state: SeriesActionState, name: SeriesField) => (state.status === 'invalid' && state.field === name ? state.message : null);

/** Whether what's typed would change what's stored: the server trims it, so a space at the end is nothing to save. */
const differs = (typed: string, stored: string) => typed !== stored && asStored(typed) !== stored;

/** The three texts, as one value: what typing was typed over. */
const textOf = (detail: SeriesDetail) => JSON.stringify([detail.title, detail.statement, detail.shortStatement]);

/** A chosen visibility is a draft of its own, kept against the one it was chosen over, so words changed elsewhere don't take it away. */
const visibilityKey = (id: string) => `visibility:${id}`;
const isVisibility = (value: string | undefined): value is SeriesVisibility => (VISIBILITIES as readonly string[]).includes(value ?? '');

function forgetEdits(id: string) {
    forgetDraft(id);
    forgetDraft(visibilityKey(id));
}

/**
 * The four fields, opened on the version the page showed. Keyed by what
 * they show, so the refresh after a save opens them on what was stored, the
 * text as the cleaning left it, while a change to the series' order (2b),
 * which bumps the version but not the text, keeps what was typed here. What
 * was typed before the words themselves changed, in another tab or by the
 * command line, is offered above its field, for the curator to use or let go.
 */
function Fields({ detail, activeRevisionId, state, refs, saving, onUnsaved }: { detail: SeriesDetail; activeRevisionId: string | null; state: SeriesActionState; refs: Refs; saving: boolean; onUnsaved: () => void }) {
    const [title, setTitle] = useState(detail.title);
    const [statement, setStatement] = useState(detail.statement);
    const [shortStatement, setShortStatement] = useState(detail.shortStatement);
    const [visibility, setVisibility] = useState(detail.visibility);
    const text = { title: [title, setTitle], statement: [statement, setStatement], shortStatement: [shortStatement, setShortStatement] } as const;
    const [older, setOlder] = useState<Partial<Record<TextName, string[]>>>({});
    const [olderChoice, setOlderChoice] = useState<SeriesVisibility | null>(null);
    // Typed and not saved yet, kept in this tab (journey.ts) against the text it was typed over, not the version, which
    // a change to the series' order moves on too.
    const unsaved = differs(title, detail.title) || differs(statement, detail.statement) || differs(shortStatement, detail.shortStatement);
    const [kept, setKept] = useState(true);
    const chosen = visibility !== detail.visibility;
    const [choiceKept, setChoiceKept] = useState(true);
    const holdsUnsaved = unsaved || chosen;
    useEffect(() => {
        if (holdsUnsaved) onUnsaved();
        // Once, as the form comes to hold something the draft doesn't.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [holdsUnsaved]);
    const restored = useRef(false);
    const choiceRestored = useRef(false);
    useEffect(() => {
        const basis = textOf(detail);
        if (restored.current) {
            if (unsaved) setKept(rememberDraft(detail.id, basis, Object.fromEntries(TEXTS.filter((name) => differs(text[name][0], detail[name])).map((name) => [name, text[name][0]]))));
            else forgetDraft(detail.id);
            return;
        }
        restored.current = true;
        setAside(detail.id, basis, TEXTS);
        setOlder(
            Object.fromEntries(
                TEXTS.map((name) => {
                    const words = olderWords(detail.id, name);
                    // Words the series holds now, as after a save, need no offer.
                    const held = words.filter((entry) => asStored(entry) === detail[name]);
                    for (const entry of held) dropOlderWords(detail.id, name, entry);
                    return [name, words.filter((entry) => !held.includes(entry))];
                }),
            ),
        );
        const draft = rememberedDraft(detail.id, basis);
        if (draft === null) return;
        setTitle(draft.title ?? detail.title);
        setStatement(draft.statement ?? detail.statement);
        setShortStatement(draft.shortStatement ?? detail.shortStatement);
        // Only what was typed writes the draft.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [title, statement, shortStatement]);
    useEffect(() => {
        if (choiceRestored.current) {
            if (chosen) setChoiceKept(rememberDraft(visibilityKey(detail.id), detail.visibility, { visibility }));
            else forgetDraft(visibilityKey(detail.id));
            return;
        }
        choiceRestored.current = true;
        setAside(visibilityKey(detail.id), detail.visibility, ['visibility']);
        // Only the last choice counts, and none once the series has it.
        const before = olderWords(visibilityKey(detail.id), 'visibility');
        const last = before.at(-1);
        for (const entry of before) if (entry !== last || entry === detail.visibility) dropOlderWords(visibilityKey(detail.id), 'visibility', entry);
        if (isVisibility(last) && last !== detail.visibility) setOlderChoice(last);
        const had = rememberedDraft(visibilityKey(detail.id), detail.visibility)?.visibility;
        if (isVisibility(had)) setVisibility(had);
        // Only a choice writes the draft.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [visibility]);
    const dropOlder = (name: TextName, words: string) => {
        dropOlderWords(detail.id, name, words);
        setOlder((now) => ({ ...now, [name]: now[name]?.filter((entry) => entry !== words) }));
        // The buttons go with the press, so focus goes to the field they're about.
        refs[name].current?.focus({ preventScroll: true });
    };
    const applyOlder = (name: TextName, words: string) => {
        const [typed, set] = text[name];
        // What's typed there now and not saved takes the place of what goes in, so neither is lost.
        const swapped = typed.trim() !== '' && typed.trim() !== words && differs(typed, detail[name]) ? typed.trim() : null;
        if (swapped !== null) keepOlderWords(detail.id, name, swapped);
        set(words);
        dropOlder(name, words);
        if (swapped !== null) setOlder((now) => ({ ...now, [name]: [...(now[name] ?? []).filter((entry) => entry !== swapped), swapped] }));
    };
    const settleChoice = (value: SeriesVisibility, use: boolean) => {
        dropOlderWords(visibilityKey(detail.id), 'visibility', value);
        setOlderChoice(null);
        if (use) setVisibility(value);
        refs.visibility.current?.querySelector<HTMLInputElement>(use ? `input[value="${value}"]` : 'input:checked')?.focus({ preventScroll: true });
    };
    const off = { 'aria-disabled': saving || undefined } as const;
    const offered = (name: TextName) => <OlderWords words={older[name] ?? []} record="series" field={TEXT_LABEL[name]} onUse={(words) => saving || applyOlder(name, words)} onDiscard={(words) => saving || dropOlder(name, words)} off={off} />;
    const titleError = errorFor(state, 'title');
    const statementError = errorFor(state, 'statement');
    const shortError = errorFor(state, 'shortStatement');
    const visibilityError = errorFor(state, 'visibility');
    // As typed, saved or not, so each goes from the list as it's written.
    const needs = visibility === 'published' ? publishNeeds({ ...detail, title, statement, shortStatement }) : [];
    return (
        <>
            {/* The series, the version and the live revision the page showed, which the save checks under the lock. */}
            <input type="hidden" name="seriesId" value={detail.id} />
            <input type="hidden" name="version" value={detail.version} />
            <input type="hidden" name="base" value={activeRevisionId ?? 'none'} />
            {offered('title')}
            <label className={styles.label}>
                Title
                <input
                    id="series-title"
                    ref={refs.title as RefObject<HTMLInputElement | null>}
                    className={styles.control}
                    name="title"
                    value={title}
                    // What's typed while a save is out would be in neither the save nor the page that follows it.
                    readOnly={saving}
                    onChange={(event) => setTitle(event.target.value)}
                    autoComplete="off"
                    aria-invalid={titleError ? true : undefined}
                    aria-describedby={titleError ? 'series-title-error' : undefined}
                />
            </label>
            {titleError ? (
                <p className={styles.fieldError} id="series-title-error" data-state="invalid">
                    {titleError}
                </p>
            ) : null}
            {offered('statement')}
            {/* Beside its label, not inside it, so the label's text is the field's whole name, never its text too. */}
            <label className={styles.label} htmlFor="series-statement">
                Statement
            </label>
            <textarea
                id="series-statement"
                ref={refs.statement as RefObject<HTMLTextAreaElement | null>}
                rows={8}
                className={`${styles.control} ${series.statement}`}
                name="statement"
                value={statement}
                readOnly={saving}
                onChange={(event) => setStatement(event.target.value)}
                aria-invalid={statementError ? true : undefined}
                aria-describedby={statementError ? 'series-statement-error series-statement-hint' : 'series-statement-hint'}
            />
            {statementError ? (
                <p className={styles.fieldError} id="series-statement-error" data-state="invalid">
                    {statementError}
                </p>
            ) : null}
            <p className={`${styles.hint} ${series.clear}`} id="series-statement-hint">
                The series&apos; page opens with it. A blank line starts a new paragraph.
            </p>
            {offered('shortStatement')}
            <label className={styles.label} htmlFor="series-short-statement">
                Short statement
            </label>
            {/* One paragraph, as the server stores it: Enter adds no line break, and a pasted run of them becomes one space. */}
            <textarea
                id="series-short-statement"
                ref={refs.shortStatement as RefObject<HTMLTextAreaElement | null>}
                rows={3}
                className={styles.control}
                name="shortStatement"
                value={shortStatement}
                readOnly={saving}
                onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault();
                }}
                onChange={(event) => setShortStatement(oneLine(event.target.value))}
                aria-invalid={shortError ? true : undefined}
                aria-describedby={shortError ? 'series-short-error series-short-hint' : 'series-short-hint'}
            />
            {shortError ? (
                <p className={styles.fieldError} id="series-short-error" data-state="invalid">
                    {shortError}
                </p>
            ) : null}
            <p className={`${styles.hint} ${series.clear}`} id="series-short-hint">
                A sentence or two, with no line break: the series&apos; line on Work, and its description in search results.
            </p>
            {olderChoice ? (
                <OlderWords
                    words={[VISIBILITY_LABEL[olderChoice]]}
                    record="series"
                    field="visibility"
                    chosen
                    onUse={() => saving || settleChoice(olderChoice, true)}
                    onDiscard={() => saving || settleChoice(olderChoice, false)}
                    off={off}
                />
            ) : null}
            <fieldset
                ref={refs.visibility}
                className={`${styles.sequence} ${series.visibility}`}
                role="radiogroup"
                aria-labelledby="series-visibility-legend"
                aria-readonly={saving || undefined}
                aria-invalid={visibilityError ? true : undefined}
                aria-describedby={visibilityError ? 'series-visibility-error' : undefined}
            >
                <legend id="series-visibility-legend">Visibility</legend>
                {VISIBILITIES.map((value) => (
                    <div key={value} className={series.choice}>
                        <label className={styles.slot}>
                            <input
                                type="radio"
                                name="visibility"
                                value={value}
                                checked={visibility === value}
                                // As the text fields' readOnly, which a radio doesn't have.
                                onChange={() => saving || setVisibility(value)}
                                // The refusal first, so the radio that takes focus reads it out.
                                aria-describedby={[visibilityError && 'series-visibility-error', `series-visibility-${value}`, value === 'published' && needs.length > 0 && 'series-needs'].filter(Boolean).join(' ')}
                            />
                            {VISIBILITY_LABEL[value]}
                        </label>
                        <p className={`${styles.hint} ${series.choiceHint}`} id={`series-visibility-${value}`}>
                            {VISIBILITY_HINT[value]}
                        </p>
                    </div>
                ))}
            </fieldset>
            {visibilityError ? (
                <p className={styles.fieldError} id="series-visibility-error" data-state="invalid">
                    {visibilityError}
                </p>
            ) : null}
            {needs.length > 0 ? (
                <div role="group" aria-labelledby="series-needs-lead" id="series-needs">
                    <p className={styles.hint} id="series-needs-lead">
                        Before it can publish, this series needs:
                    </p>
                    <div className={series.jumps}>
                        {needs.map(({ label, href }) =>
                            // On this page, a plain link, so the browser gives the field focus.
                            href.startsWith('#') ? (
                                <a key={href} className={styles.linkButton} href={href}>
                                    {label}
                                </a>
                            ) : (
                                <Link key={href} className={styles.linkButton} href={href}>
                                    {label}
                                </Link>
                            ),
                        )}
                    </div>
                </div>
            ) : null}
            {holdsUnsaved ? <DraftNote kept={(!unsaved || kept) && (!chosen || choiceKept)} /> : null}
        </>
    );
}

/**
 * A series' page form (#150's 2a): its title, statements and visibility,
 * saved to the draft through `photos edit`'s path with the version the page
 * showed. A series that moved since answers refresh, and nothing is written.
 */
export default function SeriesEditForm({ detail, activeRevisionId }: { detail: SeriesDetail; activeRevisionId: string | null }) {
    const [answered, dispatch, out] = useActionState(save, IDLE_SERIES);
    // The order's sections change the same record, so a save takes its turn with them.
    const version = String(detail.version);
    const base = activeRevisionId ?? 'none';
    const { busy: pending, unsent, old, take, away } = useTurn(`${version} ${base}`, answered, out);
    const latest = useLatest({ version, base });
    // An answer that a change in another section has since made old isn't shown, but a refusal about a field still holds.
    // Nor is Saved once there's something more to save, or it would be read as being about that.
    const [typedAfter, setTypedAfter] = useState<SeriesActionState | null>(null);
    const saved = answered.status === 'done' || answered.status === 'unchanged';
    const past = (old && !(answered.status !== 'idle' && answered.field)) || (saved && typedAfter === answered);
    const state: SeriesActionState = useMemo(() => (unsent ? { status: 'busy', action: 'edit', seriesId: null, message: UNSENT, serial: 0 } : past ? IDLE_SERIES : answered), [unsent, past, answered]);
    // The form submits by hand, so it waits at the submit gate until it has mounted.
    const ready = useHydrated();
    const refs: Refs = { title: useRef(null), statement: useRef(null), shortStatement: useRef(null), visibility: useRef(null) };
    const answerRef = useRef<HTMLDivElement>(null);
    // Submitting by hand, not through <form action>, so React never resets the form after a refusal, which would lose what was typed.
    const submit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (pending) return;
        const form = new FormData(event.currentTarget);
        take(() => {
            for (const [name, value] of Object.entries(latest.current)) form.set(name, value);
            startTransition(() => dispatch(form));
            return true;
        });
    };
    // Each answer is a new state, so this runs once for each: the field it's about takes focus, or the answer does.
    useEffect(() => {
        if (answered.status === 'idle') return;
        // Either way the draft holds what was sent.
        if (saved) forgetEdits(detail.id);
        if (answered.status === 'done' && away(refs.title.current?.closest('form'))) return;
        ((answered.field ? focusTarget(refs, answered.field) : null) ?? answerRef.current)?.focus();
        // The refs are stable; only a new answer moves focus.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [answered]);
    return (
        <>
            {detail.carriedOver ? (
                <p className={styles.hint}>
                    This series was carried over from the legacy Gallery at the launch, so it may go without a statement until you write one. Writing either statement ends that, and then a publish needs both.
                </p>
            ) : null}
            <form method="post" onSubmit={submit} aria-label="Edit series" {...submitGate(ready)}>
                <Fields key={`${textOf(detail)}${detail.visibility}`} detail={detail} activeRevisionId={activeRevisionId} state={state} refs={refs} saving={pending} onUnsaved={() => setTypedAfter(answered)} />
                <p className={styles.hint}>Saving changes the draft only. {NOTHING_PUBLIC}</p>
                <div className={styles.actions}>
                    <PressButton className={`${styles.button} ${styles.primary}`} off={pending} working={pending ? 'Saving…' : null}>
                        <Save size={16} aria-hidden="true" />
                        Save
                    </PressButton>
                </div>
            </form>
            <SeriesAnswer state={state} regionRef={answerRef} refreshHref={`/curation/series/${detail.id}`} />
        </>
    );
}
