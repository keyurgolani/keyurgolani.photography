'use client';

import { startTransition, useActionState, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type FormEvent, type MouseEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ArchiveRestore, Check, Plus, Save } from 'lucide-react';
import styles from '../curator.module.css';
import { keepEnterOffChoices, submitGate, submitOff, useHydrated } from './useHydrated';
import { approveItem, archiveItem, bindItem, confirmItem, deferItem, dismissItem, editItem, leaveOutItem, listAgainItem, releaseItem, reopenItem, resolveItem, restoreItem, retryItem } from './actions';
import { keepPage, pressUnanswered } from '../keepPage';
import PressButton from '../PressButton';
import { useMissing } from '../useMissing';
import ErrorSummary, { type SummaryEntry } from './ErrorSummary';
import { useArrivalSlot } from './arrivalSlot';
import DraftNote from './DraftNote';
import MoreSummary from './MoreSummary';
import { alreadyThere, madeOnly, makeSeriesFirst, NEW_SERIES, useMadeSeries } from './newSeries';
import NewSeriesTitle from './NewSeriesTitle';
import OlderWords from './OlderWords';
import { carryDraft, discardSaved, draftOf, dropOlderWords, forgetDraft, holdsWords, isDiscarded, itemBasis, itemUrl, keepOlderWords, keepUnderDecorative, lastSeries, moveOn, olderWords, rememberDraft, rememberedDraft, rememberSeries, setAside, underDecorative } from './journey';
import { KEPT_FIELD, keptFieldKey, useKeptText } from './useKeptText';
import Thumbnail from '../series/Thumbnail';
import {
    ARCHIVE_TAKEDOWN,
    ARCHIVE_UNSEEN,
    archiveQuestion,
    arrivalMessage,
    decideLaterRefuses,
    DEFER_LABEL,
    fileParts,
    defaultDescription,
    defaultTitle,
    defaultPlacement,
    descriptionHint,
    dismissLeaves,
    formStart,
    IDLE,
    itemName,
    movesFrom,
    outdatedNote,
    outdatedText,
    moveText,
    LIBRARY_PATH_HINT,
    keepsPlace,
    nextItemId,
    nowInText,
    parsePlacementValue,
    placementLabel,
    placementValue,
    PRIMARY_ACTION,
    RELEASE_HINT,
    reopenHint,
    restoreHint,
    seriesCaption,
    seriesName,
    STAY,
    suggestedFileLabel,
    suggestionEvidence,
    unseenByVisitors,
    type InboxActionKind,
    type InboxActionState,
    type InboxDetail,
    type MatchQuestion,
    type GoneSeries,
    type SeriesOption,
} from '@/lib/curation/inbox-view';
import { FIELD_LIMITS, lengthNote, oneLine } from '@/lib/catalog/plain-text';
import { ITEM_CHANGED_EVENT } from '@/lib/curation/inbox-watch';

const ACTIONS: Record<InboxActionKind, (previous: InboxActionState, form: FormData) => Promise<InboxActionState>> = {
    approve: approveItem,
    edit: editItem,
    defer: deferItem,
    dismiss: dismissItem,
    retry: retryItem,
    reopen: reopenItem,
    confirm: confirmItem,
    bind: bindItem,
    archive: archiveItem,
    restore: restoreItem,
    release: releaseItem,
    resolve: resolveItem,
    leaveOut: leaveOutItem,
    listAgain: listAgainItem,
};

/** Every form's submit button names its action as `intent`, and this sends the form to that action. */
const send = keepPage(async (previous: InboxActionState, form: FormData): Promise<InboxActionState> => {
    const intent = form.get('intent');
    const action = typeof intent === 'string' && Object.hasOwn(ACTIONS, intent) ? ACTIONS[intent as InboxActionKind] : null;
    return action ? action(previous, form) : previous;
});

let serial = 0;

/** The same, with the series New series… asks for made first, for the two actions that save one. */
async function dispatchByIntent(previous: InboxActionState, form: FormData): Promise<InboxActionState> {
    const intent = form.get('intent');
    if (intent !== 'approve' && intent !== 'edit') return send(previous, form);
    const first = await makeSeriesFirst(form);
    if ('lost' in first) return previous;
    if ('refused' in first) {
        const { status, message, field } = first.refused;
        serial += 1;
        return { status: status === 'done' || status === 'unchanged' ? 'failed' : status, action: intent, eventId: String(form.get('eventId')), message, ...(field === 'title' ? { field: 'newSeries' as const } : {}), serial: -serial };
    }
    const state = await send(previous, form);
    const { made } = first;
    if (made === null || state === previous || state.status === 'idle') return state;
    if (state.status !== 'done') return { ...state, made, message: madeOnly(made, intent === 'approve' ? 'the approval' : 'the save', state.message) };
    // An approval's own words go on to the next item, after these (moveOn below).
    return { ...state, made, ...(intent === 'edit' ? { message: `${made.said} ${state.message}` } : {}) };
}

interface ItemActionsProps {
    detail: InboxDetail;
    /** Every item's ID, in list order. The order the curator saw is what the next item follows. */
    order: string[];
    /** The items that need a decision now, in list order. A finished action's page refresh brings them up to date. */
    open: string[];
    activeRevisionId: string | null;
    series: SeriesOption[];
    /** The series deleted since, which a suggestion can still name. */
    gone?: readonly GoneSeries[];
    seriesProblem: string | null;
}

/** The fields every item form sends: the item, and the versions the page showed, which the action checks under the lock. */
function ItemFields({ detail, activeRevisionId }: Pick<ItemActionsProps, 'detail' | 'activeRevisionId'>) {
    return (
        <>
            <input type="hidden" name="eventId" value={detail.id} />
            <input type="hidden" name="version" value={detail.version} />
            <input type="hidden" name="base" value={activeRevisionId ?? 'none'} />
        </>
    );
}

const TONE: Record<Exclude<InboxActionState, { status: 'idle' }>['status'], 'done' | 'change' | 'alert'> = {
    done: 'done',
    stale: 'change',
    busy: 'change',
    refused: 'alert',
    invalid: 'alert',
    failed: 'alert',
};

/**
 * Reload the item. A link to the URL the page is already on, `#item` and all,
 * would only scroll to the fragment and read nothing again, so once the page
 * is hydrated this puts the item's URL in place and reloads it. Before that,
 * the plain link still works from any URL that differs in more than its fragment.
 */
function reloadItem(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    window.history.replaceState(window.history.state, '', event.currentTarget.href);
    window.location.reload();
}

type Answered = Exclude<InboxActionState, { status: 'idle' }>;

/** #14 (A8): each field an answer can be about, by the ID of the control to focus and the words that name it. */
const FIELDS: Record<NonNullable<Answered['field']>, { target: (action: InboxActionKind) => string; label: (action: InboxActionKind) => string }> = {
    title: { target: () => 'item-title', label: () => 'Title' },
    newSeries: { target: () => 'item-new-series', label: () => 'Title of the new series' },
    description: { target: () => 'item-description', label: () => 'Draft description' },
    reason: {
        target: (action) => (action === 'archive' ? 'archive-reason' : action === 'release' ? 'release-reason' : 'dismiss-reason'),
        label: (action) => (action === 'archive' ? 'Reason for archiving' : action === 'release' ? 'Reason for releasing (optional)' : 'Reason'),
    },
    path: { target: () => 'bind-path', label: () => 'Library path' },
    bindTo: { target: () => 'bind-to-first', label: () => 'File to bind' },
};

const failedSubmit = (state: InboxActionState): Answered | null => (state.status === 'refused' || state.status === 'invalid' || state.status === 'failed' ? state : null);

/**
 * #14 (A8): whether a failed answer shows by its own field too, which then takes focus and reads it out. Then the
 * summary only links the field, and stays out of the live region, so it's said once. Every field shows its refusal
 * but Dismiss's reason, and the files to bind when none is listed.
 */
function shownByField(state: Answered, detail: InboxDetail): boolean {
    if (state.field === undefined) return false;
    if (state.field === 'reason') return state.action === 'archive';
    if (state.field === 'bindTo') return detail.linkedFiles.length + detail.suggestedFiles.length > 0;
    return true;
}

/** The links a failed answer's summary holds: the item itself, and the field the answer is about, when it's about one. */
function summaryEntries(state: Answered, detail: InboxDetail): SummaryEntry[] {
    const entries: SummaryEntry[] = [{ text: `Item: ${itemName(detail)}`, href: '#item-heading', target: 'item-heading' }];
    if (state.field) {
        const field = FIELDS[state.field];
        entries.push({ text: field.label(state.action), href: `#${field.target(state.action)}`, target: field.target(state.action) });
    }
    return entries;
}

/** #14 (A8): what the stale alert adds when the item has a form the curator may have typed in, which nothing resets. */
/** What the form's unsaved edits come to once the page is refreshed: words are kept while the browser keeps this tab's draft. */
const EDITS = {
    kept: ' Your words are kept in this tab.',
    lost: ' Your edits are still in the form, so copy anything you want to keep before you refresh.',
    picked: ' You may have to pick the series or position again.',
} as const;

/** Which of those hold now, from the fields as they stand and what the browser took of them. */
function editsNow(id: string): string {
    const [title, description] = ['item-title', 'item-description'].map((field) => document.getElementById(field) as HTMLInputElement | HTMLTextAreaElement | null);
    if (title === null || description === null) return '';
    const was = (name: string) => (title.form?.elements.namedItem(name) as HTMLInputElement | null)?.value ?? '';
    const draft = draftOf(id);
    const words = title.value !== was('titleWas') || description.value !== was('descriptionWasText');
    const kept = draft?.title === title.value && draft.description === description.value;
    return `${words ? (kept ? EDITS.kept : EDITS.lost) : ''}${draft?.picked ? EDITS.picked : ''}`;
}

/** #14 (A8): what the stale alert says when the poll, not an action, sees the item move. */
export const POLLED_STALE = 'This item changed since the page loaded, somewhere else or by the watcher, so an action on it now would save nothing.';

/** The same, when a press here got no answer: what the poll saw may be that press, saved after all. */
const POLLED_OWN = 'This item changed since the page loaded. Your earlier press, the one that got no answer, may have been saved.';

/**
 * #14 (A8): an item that changed since the page loaded, from an action's stale answer or the poll. `role="alert"`, so
 * it's said at once and once, outside the polite region. It leaves the form as it is, so what was typed stays there.
 */
function StaleAlert({ message, detail }: { message: string; detail: InboxDetail }) {
    const [edits, setEdits] = useState(() => editsNow(detail.id));
    useEffect(() => {
        // What's typed under the alert counts too, once the form has kept it.
        const typed = () => setTimeout(() => setEdits(editsNow(detail.id)));
        document.addEventListener('input', typed);
        return () => document.removeEventListener('input', typed);
    }, [detail.id]);
    return (
        <div className={styles.notice} role="alert" data-tone="change" data-state="stale">
            <p>
                {message}
                {edits}
            </p>
            <a className={styles.linkButton} href={`/curation/inbox?item=${detail.id}#item`} onClick={reloadItem}>
                Refresh and review again
            </a>
        </div>
    );
}

/** On an item decided elsewhere, whose form is gone: the words typed here before that, which the form offers again once it's back. */
function KeptWords({ detail }: { detail: InboxDetail }) {
    const ready = useHydrated();
    const saved = defaultDescription(detail);
    if (!ready || !holdsWords(detail.id, { title: defaultTitle(detail), description: saved?.kind === 'described' ? saved.text : '' })) return null;
    return <p className={styles.hint}>Words you typed here and didn’t save are kept in this tab. Reopen it to use them.</p>;
}

function Notice({ state, detail }: { state: InboxActionState; detail: InboxDetail }) {
    if (state.status === 'idle') return null;
    // #14 (A8): a failed submit is one error summary, with its message as the heading and a link to the item and field.
    const failed = failedSubmit(state);
    if (failed) return <ErrorSummary id={`answer-${failed.action}`} title={failed.message} entries={summaryEntries(failed, detail)} state={failed.status} />;
    // #118: a bind, or a match's answer, that went through only waits for the watcher, so it takes the waiting tone, not the done one.
    const tone = state.status === 'done' && (state.action === 'bind' || state.action === 'resolve') ? 'change' : TONE[state.status];
    return (
        <div className={styles.notice} data-tone={tone} data-state={state.status}>
            <p>{state.message}</p>
        </div>
    );
}

/**
 * Where an answer shows: by the field it's about, inside the match, Dismiss, Bind or Archive for an answer that form can still
 * take, or under the action buttons.
 */
type AnswerSlot = 'description' | 'match' | 'dismiss' | 'bind' | 'archive' | 'release' | 'actions';

function slotOf(state: InboxActionState, can: InboxDetail['can'], release: boolean, match: boolean): AnswerSlot | null {
    if (state.status === 'idle') return null;
    if (state.action === 'resolve' && match) return 'match';
    // #14 (A8): a refused title or description shows by the field, and its error summary under the buttons that sent it.
    if (state.field === 'description' || state.field === 'title' || state.field === 'newSeries') return 'actions';
    // A dismissal that went through leaves no Dismiss to show it in, so its answer shows under the buttons, by Reopen.
    // So does a bind or an archive once the refresh after it takes its form away (#118).
    if (state.action === 'dismiss' && can.dismiss) return 'dismiss';
    if (state.action === 'bind' && can.bind) return 'bind';
    if (state.action === 'archive' && can.archive) return 'archive';
    if (state.action === 'release' && release) return 'release';
    return 'actions';
}

/**
 * A polite live region, there from the start, so an answer put in it is read
 * out. It holds the answers to actions taken on this page; what an approval
 * or Decide later did before this item opened is ArrivalStrip's, at the top.
 * The one under the buttons takes focus when the control that was pressed is
 * gone after the refresh, so focus never drops to the page's body.
 */
function AnswerRegion({ show, state, detail, regionRef, announce }: { show: boolean; state: InboxActionState; detail: InboxDetail; regionRef?: RefObject<HTMLDivElement | null>; announce?: { text: string; serial: number } | null }) {
    // #14 (A8): a refusal its field shows and reads out on focus gets a summary outside this region, so it's said once;
    // a stale answer is an alert of its own beside it.
    const failed = show ? failedSubmit(state) : null;
    const byField = failed !== null && shownByField(failed, detail) ? failed : null;
    const stale = show && state.status === 'stale' ? state : null;
    return (
        <>
            <div role="status" aria-live="polite" className={styles.answer} ref={regionRef} tabIndex={regionRef ? -1 : undefined}>
                {/* #118: a refusal the page makes itself, before any post, said here too, since the field it's by may already
                    hold focus. A new node each time, so the same words are read again. The field shows it on screen. */}
                {announce ? (
                    <p key={announce.serial} className={styles.visuallyHidden}>
                        {announce.text}
                    </p>
                ) : show && byField === null && stale === null ? (
                    <Notice state={state} detail={detail} />
                ) : null}
            </div>
            {byField ? <ErrorSummary id={`answer-${byField.action}-field`} title="There is a problem with this item" entries={summaryEntries(byField, detail)} state={byField.status} /> : null}
            {stale ? <StaleAlert key={stale.serial} message={stale.message} detail={detail} /> : null}
        </>
    );
}

/** What each action's button says while its own press is out. */
const WORKING: Record<InboxActionKind, string> = {
    approve: 'Approving…',
    edit: 'Saving…',
    defer: 'Leaving…',
    dismiss: 'Dismissing…',
    retry: 'Asking…',
    reopen: 'Reopening…',
    confirm: 'Switching…',
    bind: 'Binding…',
    archive: 'Archiving…',
    restore: 'Restoring…',
    release: 'Releasing…',
    resolve: 'Recording…',
    leaveOut: 'Leaving…',
    listAgain: 'Listing…',
};

/** An action's submit button. `out` is the action whose press is out, if one is. */
function ActionButton({ action, out, ...rest }: Omit<ComponentProps<typeof PressButton>, 'working'> & { action: InboxActionKind; out: InboxActionKind | null }) {
    return <PressButton name="intent" value={action} working={out === action ? WORKING[action] : null} {...rest} />;
}

interface ResolveProps {
    detail: InboxDetail;
    activeRevisionId: string | null;
    state: InboxActionState;
    pending: boolean;
    /** The action whose press is out, whose button says so. */
    out: InboxActionKind | null;
    /** The form has mounted, so it's ready at the submit gate (useHydrated). */
    ready: boolean;
    slot: AnswerSlot | null;
    submit: (event: FormEvent<HTMLFormElement>) => void;
}

/**
 * m-257: an ambiguous match, asked with the pictures: each photograph its file may be, with its series and where its
 * own file was, and one press to say it's that one, or a new one. It's the CLI's bind --to and resolve --as new: it
 * records the answer, which the watcher applies on its next pass, and publishes nothing. Until then the question
 * stays with the answer in place of the buttons, so there's nothing to press twice.
 */
function MatchForm({ match, regionRef, detail, activeRevisionId, state, pending, out, ready, slot, submit }: ResolveProps & { match: MatchQuestion; regionRef: RefObject<HTMLDivElement | null> }) {
    const [pressed, setPressed] = useState<string | null>(null);
    const button = (answer: string) => ({ name: 'answer', value: answer, className: styles.button, off: pending, working: out === 'resolve' && pressed === answer ? WORKING.resolve : null, onClick: () => pending || setPressed(answer) });
    // The answer below says the same while it's new.
    const answered = slot === 'match' && state.status === 'done';
    return (
        <section className={styles.box} aria-labelledby="match-heading">
            <h3 className={styles.boxTitle} id="match-heading">
                Which photograph is this?
            </h3>
            {match.note !== null && !answered ? <p>{match.note}</p> : null}
            <form method="post" onSubmit={submit} aria-labelledby="match-heading" {...submitGate(ready)}>
                <ItemFields detail={detail} activeRevisionId={activeRevisionId} />
                <input type="hidden" name="intent" value="resolve" />
                {match.candidates.length > 0 ? (
                    <ul className={styles.matches}>
                        {match.candidates.map(({ photoId, name, path, series, thumbnailUrl, unavailable }, index) => (
                            <li key={photoId}>
                                {thumbnailUrl === null ? <span aria-hidden="true">No picture yet</span> : <img src={thumbnailUrl} alt="" width={400} height={300} decoding="async" />}
                                <p id={`match-${index}`}>
                                    <strong>{name}</strong>
                                    <br />
                                    {series.length > 0 ? `In ${series.join(' and ')}` : 'In no series'}
                                    <br />
                                    Its file was {path}
                                </p>
                                {match.open && unavailable === null ? (
                                    <PressButton {...button(photoId)} aria-describedby={`match-${index}`}>
                                        It is this one
                                    </PressButton>
                                ) : unavailable !== null ? (
                                    <p className={styles.hint}>{unavailable}</p>
                                ) : null}
                            </li>
                        ))}
                    </ul>
                ) : null}
                {match.open ? (
                    <>
                        <p className={styles.hint}>The watcher applies the answer on its next pass, and nothing is published. A new photograph then gets an item here, to place it.</p>
                        <PressButton {...button('new')}>It is a new photograph</PressButton>
                    </>
                ) : null}
            </form>
            <AnswerRegion show={slot === 'match'} state={state} detail={detail} regionRef={regionRef} />
        </section>
    );
}

/**
 * #118: Bind, for a missing source: #17's bindReplacement() gives the photograph the file at a library path. The file
 * #10 linked at its last path is chosen when there's one; several are offered with none chosen; and another file's
 * path can be typed, which the server checks is inside the library. The watcher applies the bind on its next pass,
 * so the item stays open until then, and the answer says it waits.
 */
function BindForm({ detail, activeRevisionId, state, pending, out, ready, slot, submit }: ResolveProps) {
    const linked = detail.linkedFiles;
    // #17: the files the watcher suggests, after the linked ones. Never chosen for the curator: one is only a hint,
    // since another shoot's IMG_0001.JPG has the same name. Choosing one puts its path in Library path, which is what
    // the form sends, as `curation bind --path` takes it.
    const suggested = detail.suggestedFiles;
    const arrivals = detail.arrivalPaths;
    const choices = linked.length + suggested.length;
    // A linked file goes by its item's ID, never its path, which the page shows escaped: the server reads the path again.
    const [choice, setChoice] = useState<string | null>(linked.length === 1 ? linked[0].id : linked.length === 0 ? 'typed' : null);
    const more = useRef<HTMLDetailsElement>(null);
    const { text: path, setText: setPath, kept } = useKeptText(keptFieldKey(detail.id, 'bind'), (typed) => {
        if (more.current) more.current.open = true;
        // The path back in the field is the file it sends, whether it was typed or a suggestion's.
        const file = suggested.find((entry) => entry.libraryPath === typed);
        setChoice(file ? `suggested:${file.id}` : 'typed');
    });
    const noPath = useMissing();
    const pathRef = useRef<HTMLInputElement>(null);
    const firstFileRef = useRef<HTMLInputElement>(null);
    const refusedBind = state.status !== 'idle' && state.status !== 'done' && state.action === 'bind' ? state : null;
    const refusedPath = refusedBind?.field === 'path' ? refusedBind.message : null;
    const pathError = noPath.missing ? 'Type the library path of the file that replaces it.' : refusedPath;
    // A refusal about which linked file shows by the files, while there are files to show it by.
    const filesError = refusedBind?.field === 'bindTo' && choices > 0 ? refusedBind.message : null;
    const answerSerial = state.status === 'idle' ? 0 : state.serial;
    useEffect(() => {
        if (refusedPath) pathRef.current?.focus();
        else if (filesError) firstFileRef.current?.focus();
    }, [answerSerial, refusedPath, filesError]);
    return (
        <details className={styles.more} ref={more}>
            <MoreSummary>Bind to the file that replaces it</MoreSummary>
            <form method="post" onSubmit={submit} aria-label="Bind" {...submitGate(ready)}>
                <ItemFields detail={detail} activeRevisionId={activeRevisionId} />
                {choices > 0 ? (
                    <fieldset className={styles.sequence} aria-describedby={filesError ? 'bind-to-error' : undefined}>
                        <legend>File to bind</legend>
                        {linked.map((file, index) => (
                            <label key={file.id} className={styles.slot}>
                                <input ref={index === 0 ? firstFileRef : undefined} id={index === 0 ? 'bind-to-first' : undefined} type="radio" name="bindTo" value={file.id} checked={choice === file.id} onChange={() => setChoice(file.id)} onKeyDown={keepEnterOffChoices} />
                                {linked.length === 1 ? `${file.path}, the new file at its last path` : file.path}
                            </label>
                        ))}
                        {/* A suggestion sends its path in Library path, so its own value is the typed path's. */}
                        {suggested.map((file, index) => (
                            <label key={file.id} className={styles.slot}>
                                <input
                                    ref={linked.length === 0 && index === 0 ? firstFileRef : undefined}
                                    id={linked.length === 0 && index === 0 ? 'bind-to-first' : undefined}
                                    type="radio"
                                    name="bindTo"
                                    value="typed"
                                    checked={choice === `suggested:${file.id}`}
                                    onChange={() => {
                                        setChoice(`suggested:${file.id}`);
                                        setPath(file.libraryPath);
                                    }}
                                    onKeyDown={keepEnterOffChoices}
                                />
                                {suggestedFileLabel(file.path, file.by)}
                            </label>
                        ))}
                        <label className={styles.slot}>
                            <input type="radio" name="bindTo" value="typed" checked={choice === 'typed'} onChange={() => setChoice('typed')} onKeyDown={keepEnterOffChoices} />
                            Another file in the library
                        </label>
                    </fieldset>
                ) : (
                    <input type="hidden" name="bindTo" value="typed" />
                )}
                {filesError ? (
                    <p className={styles.fieldError} id="bind-to-error" data-state="invalid">
                        {filesError}
                    </p>
                ) : null}
                <label className={styles.label}>
                    Library path
                    <input
                        ref={pathRef}
                        id="bind-path"
                        className={styles.control}
                        name="path"
                        value={path}
                        required={choices === 0}
                        autoComplete="off"
                        spellCheck={false}
                        list={arrivals.length > 0 ? 'bind-arrivals' : undefined}
                        onChange={(event) => {
                            setPath(event.target.value);
                            noPath.typed();
                            // Typing a path chooses it, so the file sent is the one in the field.
                            if (choices > 0) setChoice('typed');
                        }}
                        onInvalid={noPath.onInvalid}
                        aria-invalid={pathError ? true : undefined}
                        aria-describedby={pathError ? 'bind-path-error bind-path-hint' : 'bind-path-hint'}
                    />
                </label>
                {pathError ? (
                    <p className={styles.fieldError} id="bind-path-error" data-state="invalid" role={noPath.missing ? 'alert' : undefined}>
                        {pathError}
                    </p>
                ) : null}
                {/* The new files nothing has placed, to pick by name instead of typing a long path. Any other path can still be typed. */}
                {arrivals.length > 0 ? (
                    <datalist id="bind-arrivals">
                        {arrivals.map((file) => (
                            <option key={file} value={file} />
                        ))}
                    </datalist>
                ) : null}
                <p className={styles.hint} id="bind-path-hint">
                    {LIBRARY_PATH_HINT}
                    {arrivals.length > 0 ? ' New files waiting in the inbox are offered here.' : ''}
                </p>
                {kept === null ? null : <DraftNote kept={kept} />}
                <p className={styles.hint}>The watcher applies a bind on its next pass, so this item stays open until then. Nothing a visitor sees changes.</p>
                <div className={styles.actions}>
                    <ActionButton action="bind" out={out} off={pending} className={styles.button}>
                        Bind
                    </ActionButton>
                </div>
            </form>
            {/* A refused path or file shows by its field, with its summary here (#14, A8); every other answer to Bind shows here too, while Bind is still offered. */}
            <AnswerRegion show={slot === 'bind'} state={state} detail={detail} />
        </details>
    );
}

/**
 * #118: Archive, for a missing source: #17's archiveMissing() takes the photograph out of every series in the draft
 * and archives it, which the next publish makes public. That is a takedown, so it needs a reason and a second,
 * explicit step that names the file, and only that step's button sends the form.
 */
function ArchiveForm({ detail, activeRevisionId, series, state, pending, out, ready, slot, submit }: ResolveProps & Pick<ItemActionsProps, 'series'>) {
    const more = useRef<HTMLDetailsElement>(null);
    const { text: reason, setText: setReason, kept } = useKeptText(keptFieldKey(detail.id, 'archive'), () => {
        if (more.current) more.current.open = true;
    });
    const [confirming, setConfirming] = useState(false);
    const [missingReason, setMissingReason] = useState(false);
    // Counts each time the page asks for a reason, so the live region says it every time, and the field takes focus
    // once the error is there to describe it.
    const [asked, setAsked] = useState(0);
    const reasonRef = useRef<HTMLInputElement>(null);
    const archiveRef = useRef<HTMLButtonElement>(null);
    const questionRef = useRef<HTMLParagraphElement>(null);
    const refused = state.status === 'invalid' && state.action === 'archive' && state.field === 'reason' ? state.message : null;
    const reasonError = missingReason ? 'Archiving needs a reason.' : refused;
    const answerSerial = state.status === 'idle' ? 0 : state.serial;
    useEffect(() => {
        if (refused) reasonRef.current?.focus();
    }, [answerSerial, refused]);
    useEffect(() => {
        if (confirming) questionRef.current?.focus();
    }, [confirming]);
    useEffect(() => {
        if (asked > 0) reasonRef.current?.focus();
    }, [asked]);
    const toggle = () => {
        if (confirming) {
            setConfirming(false);
            return;
        }
        if (reason.trim() === '') {
            setMissingReason(true);
            setAsked((count) => count + 1);
            return;
        }
        setMissingReason(false);
        setConfirming(true);
    };
    const cancel = () => {
        setConfirming(false);
        archiveRef.current?.focus();
    };
    const now = nowInText(detail.references, series);
    const unseen = unseenByVisitors(detail.references);
    const question = archiveQuestion(fileParts(detail.sourcePath).name, unseen);
    return (
        <details className={styles.more} ref={more}>
            <MoreSummary>{unseen ? 'Archive it' : 'Archive and take it down'}</MoreSummary>
            <form method="post" onSubmit={submit} aria-label="Archive" {...submitGate(ready)}>
                <ItemFields detail={detail} activeRevisionId={activeRevisionId} />
                <p className={styles.hint} id="archive-takedown">
                    {unseen ? ARCHIVE_UNSEEN : ARCHIVE_TAKEDOWN}
                </p>
                {now ? <p className={styles.hint}>{now}</p> : null}
                <label className={styles.label}>
                    Reason for archiving
                    <input
                        ref={reasonRef}
                        id="archive-reason"
                        className={styles.control}
                        name="reason"
                        value={reason}
                        // Until its second step this form has no submit button, so Enter here would send it the plain way
                        // before the form has mounted: the submit gate drops that, and the typing too.
                        required
                        maxLength={500}
                        autoComplete="off"
                        onChange={(event) => {
                            setReason(event.target.value);
                            if (event.target.value.trim() !== '') setMissingReason(false);
                        }}
                        onKeyDown={(event) => {
                            // Enter in the field opens the second step, as Archive does; it never sends the form by itself.
                            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                                event.preventDefault();
                                if (!confirming) toggle();
                            }
                        }}
                        aria-invalid={reasonError ? true : undefined}
                        aria-describedby={reasonError ? 'archive-reason-error' : undefined}
                    />
                </label>
                {reasonError ? (
                    <p className={styles.fieldError} id="archive-reason-error" data-state="invalid">
                        {reasonError}
                    </p>
                ) : null}
                {kept === null ? null : <DraftNote kept={kept} />}
                <div className={styles.actions}>
                    <button ref={archiveRef} type="button" className={styles.button} aria-expanded={confirming} aria-controls="archive-confirm" aria-describedby="archive-takedown" onClick={toggle}>
                        Archive
                    </button>
                </div>
                <div id="archive-confirm" role={confirming ? 'group' : undefined} aria-labelledby={confirming ? 'archive-question' : undefined}>
                    {confirming ? (
                        <div className={styles.notice} data-tone="alert">
                            {/* tabIndex -1: the second step takes focus when it opens, so the question is read first. */}
                            <p id="archive-question" tabIndex={-1} ref={questionRef}>
                                {question}
                            </p>
                            {/* Sent only from this step, and the server refuses an archive without it. */}
                            <input type="hidden" name="confirmed" value="yes" />
                            <div className={styles.actions}>
                                <button type="button" className={styles.button} onClick={cancel}>
                                    Cancel
                                </button>
                                <ActionButton action="archive" out={out} off={pending} className={styles.button}>
                                    Yes, archive it
                                </ActionButton>
                            </div>
                        </div>
                    ) : null}
                </div>
            </form>
            {/* A refused reason shows by its field; every other answer to Archive shows here, while Archive is still offered. */}
            <AnswerRegion show={slot === 'archive'} state={state} detail={detail} announce={missingReason ? { text: 'Archiving needs a reason.', serial: asked } : null} />
        </details>
    );
}

/**
 * #17: Release, on a missing item the library item holds: `curation confirm-missing`, with an optional reason. The item
 * then counts as missing, and Bind or Archive settles it. Releasing every held item at once stays the library item's
 * Dismiss.
 */
function ReleaseForm({ detail, activeRevisionId, state, pending, out, ready, slot, submit }: ResolveProps) {
    const { text: reason, setText: setReason, kept } = useKeptText(keptFieldKey(detail.id, 'release'));
    return (
        // Its own part, as Bind and Archive under it are, so its hint isn't read on from Decide later's.
        <div className={styles.more}>
            <form method="post" onSubmit={submit} aria-label="Release" {...submitGate(ready)}>
                <ItemFields detail={detail} activeRevisionId={activeRevisionId} />
                <p className={styles.hint} id="release-hint">
                    {RELEASE_HINT}
                </p>
                <label className={styles.label}>
                    Reason for releasing (optional)
                    <input className={styles.control} id="release-reason" name="reason" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} autoComplete="off" />
                </label>
                {kept === null ? null : <DraftNote kept={kept} />}
                <div className={styles.actions}>
                    <ActionButton action="release" out={out} off={pending} className={styles.button} aria-describedby="release-hint">
                        Release
                    </ActionButton>
                </div>
            </form>
            <AnswerRegion show={slot === 'release'} state={state} detail={detail} />
        </div>
    );
}

/** What dismissing leaves in a series, and the way to the photograph's row there, where Remove is (gc-1). */
function StillPlaced({ leaves }: { leaves: NonNullable<ReturnType<typeof dismissLeaves>> }) {
    return (
        <>
            <p className={styles.hint} id="dismiss-leaves">
                {leaves.text}
            </p>
            <div className={styles.actions}>
                {leaves.ways.map((way) => (
                    <a key={way.href} className={styles.linkButton} href={way.href}>
                        Open it in {way.name}
                    </a>
                ))}
            </div>
        </>
    );
}

/** Dismiss, with the reason it needs. */
function DismissForm({ detail, activeRevisionId, series, state, pending, out, ready, slot, submit }: ResolveProps & Pick<ItemActionsProps, 'series'>) {
    const more = useRef<HTMLDetailsElement>(null);
    const { text: reason, setText: setReason, kept } = useKeptText(keptFieldKey(detail.id, 'dismiss'), () => {
        if (more.current) more.current.open = true;
    });
    const { missing, onInvalid, typed } = useMissing();
    const leaves = dismissLeaves(detail, series);
    return (
        <details className={styles.more} ref={more}>
            <MoreSummary>Dismiss with a reason</MoreSummary>
            <form method="post" onSubmit={submit} {...submitGate(ready)}>
                <ItemFields detail={detail} activeRevisionId={activeRevisionId} />
                <label className={styles.label}>
                    Reason
                    <input
                        className={styles.control}
                        id="dismiss-reason"
                        name="reason"
                        value={reason}
                        required
                        maxLength={500}
                        autoComplete="off"
                        onChange={(event) => {
                            setReason(event.target.value);
                            typed();
                        }}
                        onInvalid={onInvalid}
                        aria-invalid={missing ? true : undefined}
                        aria-describedby={missing ? 'dismiss-reason-error' : undefined}
                    />
                </label>
                {missing ? (
                    <p className={styles.fieldError} id="dismiss-reason-error" data-state="invalid" role="alert">
                        Dismissing needs a reason.
                    </p>
                ) : null}
                {kept === null ? null : <DraftNote kept={kept} />}
                {leaves ? <StillPlaced leaves={leaves} /> : null}
                <div className={styles.actions}>
                    <ActionButton action="dismiss" out={out} off={pending} className={styles.button} aria-describedby={leaves ? 'dismiss-leaves' : undefined}>
                        Dismiss
                    </ActionButton>
                </div>
            </form>
            <AnswerRegion show={slot === 'dismiss'} state={state} detail={detail} />
        </details>
    );
}

/** The suggestion a new photograph comes with, as fields the curator can change before approving. */
function SuggestionFields({ detail, series, gone = [], seriesProblem, answer, saving, onNoSeries }: Pick<ItemActionsProps, 'detail' | 'series' | 'gone' | 'seriesProblem'> & { answer: InboxActionState; saving: boolean; onNoSeries: (none: boolean) => void }) {
    const start = formStart(detail, series.map((option) => option.id));
    const initialSeries = start.series;
    const known = (id: string) => series.some((option) => option.id === id);
    const initialValue = initialSeries === undefined ? '' : initialSeries === null ? 'unassigned' : known(initialSeries) ? initialSeries : '';
    const [seriesValue, setSeriesValue] = useState<string>(initialValue);
    const [seriesTouched, setSeriesTouched] = useState(false);
    // Approve names it before the press.
    useLayoutEffect(() => onNoSeries(seriesValue === 'unassigned'), [seriesValue, onNoSeries]);
    const chosen = series.find((option) => option.id === seriesValue) ?? null;
    const making = seriesValue === NEW_SERIES;
    const [newTitle, setNewTitle] = useState('');
    // Once it's made it's in the list, and chosen, whether or not the rest of that press went through.
    const made = useMadeSeries();
    const madeBefore = useRef(made);
    useEffect(() => {
        if (made === madeBefore.current) return;
        madeBefore.current = made;
        if (made === null || !making) return;
        setSeriesValue(made.id);
        setNewTitle('');
    }, [made, making]);
    // Photographs come in batches, so the series the last one went to is offered on one press. Never chosen for the curator.
    const [last, setLast] = useState<string | null>(null);
    useEffect(() => setLast(lastSeries()), []);
    const again = seriesTouched ? null : (series.find((option) => option.id === last && option.id !== seriesValue) ?? null);
    const [took, setTook] = useState<string | null>(null);
    const arrivalSlot = useArrivalSlot();
    const seriesRef = useRef<HTMLSelectElement>(null);
    // A photograph a series already holds moves: approving it into another takes it out of the one it's in.
    const from = movesFrom(detail, start, making ? NEW_SERIES : (chosen?.id ?? null));
    // One the series holds already stays where it is unless a position is picked, so the list says so.
    const place = chosen ? keepsPlace(detail, chosen) : null;
    const stay = place === null ? null : `Stay at ${String(place).padStart(2, '0')}`;
    const initialPlacement = stay !== null ? STAY : chosen ? placementValue(defaultPlacement(detail, chosen.id)) : 'end';
    const [placement, setPlacement] = useState<string | null>(null);
    const [editor, setEditor] = useState(false);
    const placementShown = placement ?? initialPlacement;
    // A saved edit, or for a reopened item what its photo record already holds, so a clear can withdraw either.
    const saved = defaultDescription(detail);
    const [description, setDescription] = useState(saved?.kind === 'described' ? saved.text : '');
    const [decorative, setDecorative] = useState(saved?.kind === 'decorative');
    // What the form holds that nothing has saved yet, kept in this tab (journey.ts), since every row is a page of its own.
    const savedText = saved?.kind === 'described' ? saved.text : '';
    const savedTitle = defaultTitle(detail);
    const [title, setTitle] = useState(savedTitle);
    const unsaved = seriesTouched || placement !== null || title !== savedTitle || description !== savedText || decorative !== (saved?.kind === 'decorative');
    const basis = itemBasis(detail.version, saved, savedTitle);
    const [kept, setKept] = useState(true);
    // Words typed over an older version of the item, which the form offers and never puts in by itself.
    const [older, setOlder] = useState<Record<'title' | 'description', string[]>>({ title: [], description: [] });
    const restored = useRef(false);
    useEffect(() => {
        if (restored.current) {
            if (unsaved) setKept(rememberDraft(detail.id, basis, { title, description, decorative: decorative ? 'on' : 'off', ...(seriesTouched ? { series: seriesValue } : {}), ...(making && newTitle !== '' ? { newTitle } : {}), ...(placement === null ? {} : { placement }) }));
            else forgetDraft(detail.id);
            return;
        }
        // The first run, once the page is hydrated: the server can't know the draft, so the form opens on what's stored.
        restored.current = true;
        // Words already saved, as when only the answer to the save was lost, need no offer.
        setAside(detail.id, basis, ['title', 'description']);
        const typedBefore = (name: 'title' | 'description', stored: string) => {
            dropOlderWords(detail.id, name, stored);
            // And words saved on the item before the photograph's own changed, unless they're back in the field.
            const outdated = outdatedText(detail, name);
            const list = olderWords(detail.id, name);
            return outdated === '' || outdated === draft?.[name] || list.includes(outdated) || isDiscarded(detail.id, name, outdated) ? list : [outdated, ...list];
        };
        const draft = rememberedDraft(detail.id, basis);
        setOlder({ title: typedBefore('title', savedTitle), description: typedBefore('description', savedText) });
        if (draft === null) return;
        setTitle(draft.title ?? savedTitle);
        setDescription(draft.description ?? savedText);
        setDecorative(draft.decorative === 'on');
        // A series or a position the page no longer offers is left out, and a position never moves to another series.
        const seriesKept = draft.series !== undefined && (draft.series === 'unassigned' || draft.series === NEW_SERIES || known(draft.series)) ? draft.series : null;
        if (seriesKept !== null) {
            setSeriesValue(seriesKept);
            setSeriesTouched(true);
            setNewTitle(draft.newTitle ?? '');
        } else if (draft.series !== undefined) return;
        const into = series.find((option) => option.id === (seriesKept ?? seriesValue));
        if (draft.placement !== undefined && into && (draft.placement === 'start' || draft.placement === 'end' || into.members.some((member) => `after:${member.photoId}` === draft.placement))) setPlacement(draft.placement);
        // Only what the form holds writes the draft.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [title, description, decorative, seriesValue, seriesTouched, placement, newTitle]);

    const suggested = detail.suggestions.series;
    const suggestedPlacement = detail.suggestions.placement;
    const deleted = (seriesId: string) => gone.some((entry) => entry.id === seriesId);
    const unknownSuggestion = suggested?.value && !known(suggested.value) && !deleted(suggested.value) ? suggested.value : null;
    const labelOf = (seriesId: string) => seriesName([...series, ...gone], seriesId);
    // While the select still shows where the form started, the caption says where that is; once the curator picks, it gives the suggestion.
    const caption =
        seriesValue === initialValue && initialValue !== ''
            ? seriesCaption(detail, start, labelOf, deleted)
            : seriesCaption(detail, suggested ? { series: suggested.value, from: 'suggestion' } : { series: undefined, from: 'none' }, labelOf, deleted);
    const move = moveText(detail, from, making ? NEW_SERIES : (chosen?.id ?? null), (id) => (id === NEW_SERIES ? 'the new series' : labelOf(id)));
    const evidence = suggestionEvidence(suggested);
    // A refused title or description shows by the field, and the field takes focus, so the curator is where the fix goes.
    const titleError = answer.status === 'invalid' && answer.field === 'title' ? answer.message : null;
    const descriptionError = answer.status === 'invalid' && answer.field === 'description' ? answer.message : null;
    const newTitleError = answer.status === 'invalid' && answer.field === 'newSeries' && making ? answer.message : null;
    const newTitleRef = useRef<HTMLInputElement>(null);
    const titleRef = useRef<HTMLInputElement>(null);
    const descriptionRef = useRef<HTMLTextAreaElement>(null);
    const answerSerial = answer.status === 'idle' ? 0 : answer.serial;
    useEffect(() => {
        if (newTitleError) newTitleRef.current?.focus();
        else if (titleError) titleRef.current?.focus();
        else if (descriptionError) descriptionRef.current?.focus();
    }, [answerSerial, newTitleError, titleError, descriptionError]);
    // The box grows with what's typed: CSS does it where field-sizing works, and this elsewhere, again whenever the
    // box's width changes or the fonts arrive, since either rewraps the text.
    useEffect(() => {
        const box = descriptionRef.current;
        if (box === null || (typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content'))) return;
        let width = -1;
        const fit = () => {
            box.style.height = 'auto';
            box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
        };
        fit();
        void document.fonts?.ready.then(fit);
        if (typeof ResizeObserver !== 'function') return;
        const observer = new ResizeObserver(([entry]) => {
            if (entry.contentRect.width === width) return;
            width = entry.contentRect.width;
            fit();
        });
        observer.observe(box);
        return () => observer.disconnect();
    }, [description]);
    // Unticked, the box gives back the description it was saved without, unless there's another in the field.
    const tickDecorative = (ticked: boolean) => {
        setDecorative(ticked);
        if (!ticked && description === '') setDescription(underDecorative(detail.id));
    };
    const dropOlder = (name: 'title' | 'description', text: string) => {
        dropOlderWords(detail.id, name, text);
        setOlder((words) => ({ ...words, [name]: words[name].filter((entry) => entry !== text) }));
        // The buttons go with the press, so focus goes to the field they're about.
        (name === 'title' ? titleRef : descriptionRef).current?.focus({ preventScroll: true });
    };
    const applyOlder = (name: 'title' | 'description', text: string) => {
        if (saving) return;
        // What's typed there now and not saved takes the place of what goes in, so neither is lost.
        const [now, stored] = name === 'title' ? [title, savedTitle] : [description, savedText];
        const typed = now.trim();
        const swapped = typed !== '' && typed !== text && now !== stored;
        if (swapped) keepOlderWords(detail.id, name, typed);
        if (name === 'title') setTitle(text);
        else {
            setDescription(text);
            setDecorative(false);
        }
        dropOlder(name, text);
        if (swapped) setOlder((words) => ({ ...words, [name]: [...words[name].filter((entry) => entry !== typed), typed] }));
    };
    /** Each names its field only where the form offers both. */
    const discardOlder = (name: 'title' | 'description', text: string) => {
        if (saving) return;
        if (text === outdatedText(detail, name)) discardSaved(detail.id, name, text);
        dropOlder(name, text);
    };
    const offered = (name: 'title' | 'description') => <OlderWords words={older[name]} record={outdatedText(detail, name) === '' ? 'item' : 'photograph'} field={name === 'title' || older.title.length > 0 ? name : undefined} onUse={(text) => applyOlder(name, text)} onDiscard={(text) => discardOlder(name, text)} off={submitOff(saving)} />;
    // A position chosen for one series means nothing in another, so a new series starts from its own default.
    const pickSeries = (value: string) => {
        if (saving) return;
        setSeriesValue(value);
        setSeriesTouched(true);
        setPlacement(null);
        setEditor(false);
    };
    // In the strip that says where the last one went, while it shows: that's in view when the item opens, and this list isn't.
    const againButton = again ? (
        <button
            type="button"
            className={`${styles.button} ${styles.again}`}
            onClick={(event) => {
                pickSeries(again.id);
                setTook(again.id);
                // The button goes with the press, so focus goes to the list that now shows the series.
                // A pointer's page stays where it is; a key's follows the focus, which can be a screen away from the strip.
                seriesRef.current?.focus({ preventScroll: event.detail > 0 });
            }}
            {...submitOff(saving)}
        >
            <Plus size={16} aria-hidden="true" />
            {/* In the strip, "it" would be the photograph the strip is about, the one just left (gc-7). */}
            {movesFrom(detail, start, again.id) ? `Move ${arrivalSlot ? 'this next one' : 'it'} to ${again.label}` : `Put ${arrivalSlot ? 'this next one' : 'it'} in ${again.label} too`}
        </button>
    ) : null;
    const members = chosen?.members.filter((member) => member.photoId !== detail.photoId) ?? [];
    const options = ['start', 'end', ...members.map((member) => `after:${member.photoId}`)];

    return (
        <section className={styles.box} aria-labelledby="suggestion-heading">
            <h3 className={styles.boxTitle} id="suggestion-heading">
                Place it
            </h3>
            {/* The shown series is always sent, so what the page shows is what an approval stores; Save edits counts it only once it's changed. */}
            {seriesValue !== '' ? <input type="hidden" name="series" value={seriesValue} /> : null}
            {seriesTouched ? <input type="hidden" name="seriesTouched" value="1" /> : null}
            {/* A position is sent only once the curator picks one, so a suggested position stays a suggestion and never reads as an authored move. */}
            {placement !== null && chosen ? <input type="hidden" name="placement" value={placement} /> : null}

            <label className={styles.label}>
                Series
                <select ref={seriesRef} className={styles.control} value={seriesValue} onChange={(event) => pickSeries(event.target.value)} onKeyDown={keepEnterOffChoices}>
                    {seriesValue === '' ? <option value="">Choose a series</option> : null}
                    {series.map((option) => (
                        <option key={option.id} value={option.id}>
                            {option.label}
                            {option.visibility === 'published' ? '' : ` (${option.visibility})`}
                        </option>
                    ))}
                    <option value="unassigned">Leave unassigned</option>
                    <option value={NEW_SERIES}>New series…</option>
                </select>
            </label>
            {making ? <NewSeriesTitle ref={newTitleRef} id="item-new-series" value={newTitle} readOnly={saving} onChange={(event) => setNewTitle(oneLine(event.target.value))} error={newTitleError} twin={alreadyThere(newTitle, series)} /> : null}
            {caption ? <p className={styles.hint}>{caption}</p> : null}
            {move ? <p className={styles.hint}>{move}</p> : null}
            {from ? <input type="hidden" name="moveFrom" value={from} /> : null}
            {arrivalSlot ? createPortal(againButton ?? (took !== null && took === seriesValue ? <p>{`${itemName(detail)} goes in ${chosen?.label} when you approve it.`}</p> : null), arrivalSlot) : againButton}
            {evidence.length > 0 ? (
                <ul className={styles.evidence}>
                    {evidence.map((line, index) => (
                        <li key={index}>{line}</li>
                    ))}
                </ul>
            ) : null}
            {unknownSuggestion ? <p className={styles.hint}>The suggested series {unknownSuggestion} isn&apos;t in the draft any more.</p> : null}
            {seriesProblem ? <p className={styles.hint}>{seriesProblem}</p> : null}

            {offered('title')}
            <label className={styles.label}>
                Title (optional)
                <input
                    ref={titleRef}
                    id="item-title"
                    className={styles.control}
                    name="title"
                    value={title}
                    autoComplete="off"
                    readOnly={saving}
                    onChange={(event) => setTitle(oneLine(event.target.value))}
                    aria-invalid={titleError ? true : undefined}
                    aria-describedby={titleError ? 'title-error title-hint' : 'title-hint'}
                />
            </label>
            {/* What the page opened on, so a title left as it was is never written over one changed since. */}
            <input type="hidden" name="titleWas" value={savedTitle} />
            {titleError ? (
                <p className={styles.fieldError} id="title-error" data-state="invalid">
                    {titleError}
                </p>
            ) : null}
            <p className={styles.hint} id="title-hint">
                {lengthNote(title, FIELD_LIMITS.title)} Shown with the photograph on the site.
            </p>
            {outdatedNote(detail, 'title') ? <p className={styles.hint}>{outdatedNote(detail, 'title')}</p> : null}
            {/* On a phone the photograph above has scrolled away by here, so a small copy stands by the words about it. It's
                always in its place, since one that came and went with the focus would move what's about to be pressed. */}
            {detail.previewUrl ? <img className={styles.nearby} src={detail.previewUrl} alt="" loading="lazy" decoding="async" /> : null}
            {offered('description')}
            <label className={styles.label}>
                Draft description
                {/* Three lines at least, so it reads as a sentence to write, and it grows. A description can't hold a line
                    break or a tab, as the server stores it, so Enter adds none and a pasted run of them, with the spaces around it, becomes one space. */}
                <textarea
                    ref={descriptionRef}
                    id="item-description"
                    rows={3}
                    className={`${styles.control} ${styles.description}`}
                    name="description"
                    value={description}
                    disabled={decorative}
                    autoComplete="off"
                    onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault();
                    }}
                    // What's changed while an answer is out would be in neither the draft nor the page that follows it.
                    readOnly={saving}
                    onChange={(event) => setDescription(oneLine(event.target.value))}
                    aria-invalid={descriptionError ? true : undefined}
                    aria-describedby={descriptionError ? 'description-error description-hint' : 'description-hint'}
                />
            </label>
            {/* What the page opened on, as the title's: left alone it's never written over a newer one, and emptied or unchecked it's cleared. */}
            {saved ? <input type="hidden" name="descriptionWas" value={saved.kind} /> : null}
            <input type="hidden" name="descriptionWasText" value={savedText} />
            {descriptionError ? (
                <p className={styles.fieldError} id="description-error" data-state="invalid">
                    {descriptionError}
                </p>
            ) : null}
            <p className={styles.hint} id="description-hint">
                {/* First, so it's right under the field: how long it is, once it nears the most it can be. */}
                {lengthNote(description, FIELD_LIMITS.alt)} {descriptionHint(detail)}
            </p>
            {outdatedNote(detail, 'description') ? <p className={styles.hint}>{outdatedNote(detail, 'description')}</p> : null}
            <label className={styles.check}>
                <input type="checkbox" checked={decorative} onChange={(event) => saving || tickDecorative(event.target.checked)} onKeyDown={keepEnterOffChoices} />
                Decorative: it needs no description
            </label>
            {decorative && description.trim() !== '' ? <p className={styles.hint}>{kept ? 'It’s saved without the description above, which stays in this tab: untick this to have it back.' : 'It’s saved without the description above, which this browser can’t keep.'}</p> : null}
            {/* The box's state, sent every time, so unchecked means not decorative. */}
            <input type="hidden" name="decorative" value={decorative ? 'on' : 'off'} />

            <label className={styles.label}>
                Position in the series
                <select
                    className={styles.control}
                    value={editor ? 'editor' : placementShown}
                    disabled={!chosen}
                    onChange={(event) => {
                        if (saving) return;
                        if (event.target.value === 'editor') {
                            setEditor(true);
                            return;
                        }
                        setEditor(false);
                        setPlacement(event.target.value === STAY ? null : event.target.value);
                    }}
                    onKeyDown={keepEnterOffChoices}
                >
                    {!chosen ? <option value={placementShown}>{seriesValue === 'unassigned' ? 'No position: left unassigned' : making ? 'First in the new series' : 'Choose a series first'}</option> : null}
                    {stay ? <option value={STAY}>{stay}</option> : null}
                    {chosen
                        ? options.map((value) => (
                              <option key={value} value={value}>
                                  {placementLabel(parsePlacementValue(value) ?? 'end', chosen.members)}
                              </option>
                          ))
                        : null}
                    {chosen ? <option value="editor">Choose in sequence editor</option> : null}
                </select>
            </label>
            {chosen && suggestedPlacement && suggested?.value === chosen.id ? (
                <p className={styles.hint}>
                    Suggested {placementLabel(suggestedPlacement.value, chosen.members).replace(/^A/, 'a')}, {suggestedPlacement.confidence} confidence.
                </p>
            ) : null}
            {chosen && editor ? (
                <fieldset className={styles.sequence}>
                    <legend>Place it in {chosen.label}</legend>
                    {stay ? (
                        <label className={styles.slot}>
                            <input type="radio" name="sequenceSlot" value={STAY} checked={placementShown === STAY} onChange={() => saving || setPlacement(null)} onKeyDown={keepEnterOffChoices} />
                            {stay}
                        </label>
                    ) : null}
                    <label className={styles.slot}>
                        <input type="radio" name="sequenceSlot" value="start" checked={placementShown === 'start'} onChange={() => saving || setPlacement('start')} onKeyDown={keepEnterOffChoices} />
                        At the start
                    </label>
                    {members.map((member, index) => (
                        <div key={member.photoId}>
                            <div className={styles.member}>
                                <Thumbnail url={member.thumbnailUrl ?? null} />
                                <span>
                                    {String(chosen.members.findIndex((entry) => entry.photoId === member.photoId) + 1).padStart(2, '0')} {member.name ?? member.shortId}
                                </span>
                            </div>
                            <label className={styles.slot}>
                                <input
                                    type="radio"
                                    name="sequenceSlot"
                                    value={`after:${member.photoId}`}
                                    checked={placementShown === `after:${member.photoId}` || (index === members.length - 1 && placementShown === 'end')}
                                    onChange={() => saving || setPlacement(index === members.length - 1 ? 'end' : `after:${member.photoId}`)}
                                    onKeyDown={keepEnterOffChoices}
                                />
                                {index === members.length - 1 ? 'At the end' : `After photograph ${String(chosen.members.findIndex((entry) => entry.photoId === member.photoId) + 1).padStart(2, '0')}`}
                            </label>
                        </div>
                    ))}
                </fieldset>
            ) : null}
            {unsaved ? <DraftNote kept={kept} /> : null}
        </section>
    );
}

/** The actions that save none of the item's fields, so what's typed there stays the curator's. */
const SAVES_NO_FIELDS: readonly unknown[] = ['defer', 'dismiss', 'reopen', 'retry'];

/** The actions that keep their button, or open the next item, so their answer has no focus to catch. */
const MOVES_ON: readonly InboxActionKind[] = ['edit', 'approve', 'defer'];

/** 14-1's actions on the selected item, each a form the page's server actions take. */
export default function ItemActions({ detail, order, open, activeRevisionId, series: listed, gone, seriesProblem }: ItemActionsProps) {
    const made = useMadeSeries();
    // One made here, until the page's own list has it.
    const series = made === null || listed.some((option) => option.id === made.id) ? listed : [...listed, { id: made.id, label: made.title, visibility: 'draft' as const, members: [] }];
    const [answered, dispatch, pending] = useActionState(dispatchByIntent, IDLE);
    const [pressed, setPressed] = useState<InboxActionKind | null>(null);
    const out = pending ? pressed : null;
    const ready = useHydrated();
    // A8 review S4: the version the last press was sent for. A stale answer stands only while the page still shows
    // that version: once a refresh shows a newer one, it's about a page that's gone.
    const [sentFor, setSentFor] = useState<number | null>(null);
    const state = answered.status === 'stale' && sentFor !== detail.version ? IDLE : answered;
    // The list order as the page first showed it, so the next item is the one after this in the list the curator saw.
    const [seen] = useState(order);
    // The version an approval or Decide later was sent for. Once the page shows a newer one, the refresh after it has landed, and `open` is current.
    const sentVersion = useRef<number | null>(null);
    /** The version a press that saves none of the fields was sent for, and the answer the page showed then. */
    const carrying = useRef<{ version: number; state: InboxActionState } | null>(null);
    /** What a save's answer keeps of the description under a ticked Decorative, or lets go. */
    const underDecorativeSent = useRef<{ text: string | null } | null>(null);
    /** The series the last press sent, or null for none. */
    const sentSeries = useRef<string | null>(null);
    // Where the page was when a submit named this item in the URL, and what the page showed then. See the effect below.
    const pinned = useRef<{ scrollY: number; panelTop: number; state: InboxActionState; detail: InboxDetail } | null>(null);
    // Submitting by hand, not through <form action>, so React never resets the form after an answer: a reset would put
    // each select back to its page-load option while the curator's choice is still what the form sends.
    const submit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        // While an action is out, its buttons say they're unavailable with aria-disabled, not `disabled`: a focused
        // button that turns disabled drops keyboard focus to the page's body (#1's focus contract). So this is the guard.
        if (pending) return;
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        const form = new FormData(event.currentTarget);
        if (submitter instanceof HTMLButtonElement && submitter.name) form.set(submitter.name, submitter.value);
        const intent = form.get('intent');
        sentVersion.current = intent === 'approve' || intent === 'defer' ? detail.version : null;
        carrying.current = SAVES_NO_FIELDS.includes(intent) ? { version: detail.version, state: answered } : null;
        // The form leaves out a decorative photograph's description, so the page keeps it. Saving another lets it go.
        const box = event.currentTarget.elements.namedItem('description');
        underDecorativeSent.current = (intent === 'edit' || intent === 'approve') && box instanceof HTMLTextAreaElement ? { text: form.get('decorative') === 'on' ? box.value : null } : null;
        const into = form.get('series');
        sentSeries.current = typeof into === 'string' && into !== 'unassigned' ? into : null;
        setSentFor(detail.version);
        setPressed(intent as InboxActionKind | null);
        // On the plain inbox URL a wide screen shows the first item that needs judgment, and the refresh after an action
        // would show the next one in its place, with no answer. Naming this item in the URL before the action is sent
        // keeps it on the page, so its answer shows and moving on runs. The data must not be Next's own history state, or
        // its router skips the new URL, which the action posts to. It's the URL this item's row links to.
        pinned.current = null;
        if (new URLSearchParams(window.location.search).get('item') !== detail.id) {
            pinned.current = { scrollY: window.scrollY, panelTop: document.getElementById('item-details')?.scrollTop ?? 0, state, detail };
            window.history.replaceState(null, '', itemUrl(detail.id));
        }
        startTransition(() => dispatch(form));
    };
    // The refresh after a finished action renders the URL's new search, so Next's router scrolls the page to the top,
    // away from the curator's place and the answer under the buttons. Once both the answer and the refreshed item are
    // in, in one commit or two, this puts the scroll back. An answer that wrote nothing refreshes nothing, so nothing moved.
    useEffect(() => {
        const pin = pinned.current;
        if (pin === null || state === pin.state || state.status !== 'done' || detail === pin.detail) return;
        pinned.current = null;
        window.scrollTo({ top: pin.scrollY, behavior: 'instant' });
        const panel = document.getElementById('item-details');
        if (panel) panel.scrollTop = pin.panelTop;
    }, [state, detail]);
    // Saved or approved: what was typed is in the draft. Once for each answer, so words typed since it stay. In a layout
    // effect, as the one after it, so it's done before the fields, new for each version, look for what to put back.
    useLayoutEffect(() => {
        if (answered.status === 'done' && answered.eventId === detail.id && (answered.action === 'edit' || answered.action === 'approve')) {
            if (underDecorativeSent.current) keepUnderDecorative(detail.id, underDecorativeSent.current.text);
            underDecorativeSent.current = null;
            forgetDraft(detail.id);
        }
        // Its reason or path went with it.
        if (answered.status === 'done' && answered.eventId === detail.id && Object.hasOwn(KEPT_FIELD, answered.action)) forgetDraft(keptFieldKey(detail.id, answered.action as keyof typeof KEPT_FIELD));
    }, [answered, detail.id]);
    // Any other action leaves it typed, so it moves on to the version that action made, one on, and only to that one: a
    // version someone else made since isn't what it was typed over.
    useLayoutEffect(() => {
        const sent = carrying.current;
        if (sent !== null && answered !== sent.state && answered.status !== 'done') carrying.current = null;
        else if (sent !== null && detail.version === sent.version + 1) {
            carryDraft(detail.id, sent.version, detail.version);
            carrying.current = null;
        }
    }, [answered, detail.id, detail.version]);
    // After an approval or Decide later, open the next item that needs a decision (owner, 2026-10-25). Reopen and the rest stay on the item.
    useEffect(() => {
        if (state.status !== 'done' || (state.action !== 'approve' && state.action !== 'defer') || state.eventId !== detail.id) return;
        if (sentVersion.current === null || detail.version === sentVersion.current) return;
        if (state.action === 'approve' && sentSeries.current) rememberSeries(state.made?.id ?? sentSeries.current);
        sentVersion.current = null;
        const fromName = fileParts(detail.sourcePath).name;
        moveOn({ to: nextItemId(seen, detail.id, open), from: detail.id, fromName, message: [state.made?.said, arrivalMessage(state.action, fromName, state.message, state.into)].filter(Boolean).join(' '), ...(state.action === 'approve' && state.into === null ? { noSeries: true } : {}) });
    }, [state, detail.id, detail.version, detail.sourcePath, seen, open]);
    // #14 (A8): the poll saw this item change since the page loaded. Its alert says so, and the form keeps what was typed.
    // A8 review S4: it records the version the poll compared against, and shows only while the page still shows that
    // one, so a poll in flight during the curator's own Save, which compared against the version before it, says nothing.
    const [polledFor, setPolledFor] = useState<number | null>(null);
    useEffect(() => {
        const heard = (event: Event) => {
            const said = (event as CustomEvent<{ id?: unknown; version?: unknown }>).detail;
            if (said?.id === detail.id && typeof said.version === 'number') setPolledFor(said.version);
        };
        window.addEventListener(ITEM_CHANGED_EVENT, heard);
        return () => window.removeEventListener(ITEM_CHANGED_EVENT, heard);
    }, [detail.id]);
    const primary = PRIMARY_ACTION[detail.type];
    /** The Series list says Leave unassigned, as the form's fields report it. */
    const [noSeries, setNoSeries] = useState(() => detail.type === 'new' && formStart(detail, series.map((option) => option.id)).series === null);
    const { can } = detail;
    const retryForm = can.retry ? (
        <form method="post" onSubmit={submit} className={styles.actions} {...submitGate(ready)}>
            <ItemFields detail={detail} activeRevisionId={activeRevisionId} />
            <ActionButton action="retry" out={out} off={pending} className={styles.button} aria-describedby={detail.failureCode === 'undecodable' ? 'retry-hint' : undefined}>
                Retry processing
            </ActionButton>
        </form>
    ) : null;
    const leftIn = detail.status === 'dismissed' ? dismissLeaves(detail, series) : null;
    // #17: a new photograph whose bytes are an archived one's restores it, with its own details, outside any series. So
    // Restore takes Approve's place, and the series, position and description fields, which it can't take, aren't shown.
    const restoring = detail.type === 'new' && can.approve && detail.restores !== null;
    const fields = detail.type === 'new' && can.edit && !restoring;
    // A new photograph's approve is unavailable only while a pending bind merges it (#17); its hint says why. A
    // replacement's Confirm is unavailable while its new set builds or can't be used (#118), with its own short reason,
    // since the hint beside it is about Decide later.
    const confirmReason = detail.type === 'replacement' && !can.confirm ? detail.confirmUnavailable : null;
    const unavailable = primary !== undefined && ((detail.type === 'new' && detail.primaryUnavailable !== null && !can.approve) || confirmReason !== null);
    // A replacement whose Decide later the page already knows would refuse shows it disabled, with the hint as its reason.
    const deferRefuses = can.defer && detail.type === 'replacement' && decideLaterRefuses(detail.replacement);
    const anyButton = unavailable || fields || (detail.type === 'new' && can.approve) || can.defer || can.confirm;
    const slot = slotOf(state, can, detail.release, Boolean(detail.match));
    // #118: an action that stays on the item and went through takes its control away once the page refreshes. Then the
    // answer under the buttons takes the focus, which would otherwise drop to the page's body, and comes into view with it.
    const answerRef = useRef<HTMLDivElement>(null);
    const matchRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (state.status !== 'done' || MOVES_ON.includes(state.action) || (slot !== 'actions' && slot !== 'match')) return;
        if (document.activeElement === null || document.activeElement === document.body) (slot === 'match' ? matchRef : answerRef).current?.focus();
    }, [state, slot, detail]);
    // On a phone the buttons stay at the bottom edge and their answer lands under them, off the screen, so it's scrolled
    // up to stand there, once, and focus stays on the button. An approval or Decide later that went through opens the
    // next item, and what's wrong with a field shows by the field. Where the refresh is still to put the scroll back, it waits for that.
    const brought = useRef<InboxActionState>(IDLE);
    useEffect(() => {
        if (state.status === 'idle' || slot !== 'actions' || brought.current === state || (state.status === 'done' && pinned.current !== null)) return;
        brought.current = state;
        const failed = failedSubmit(state);
        if ((state.status === 'done' && (state.action === 'approve' || state.action === 'defer')) || (failed && shownByField(failed, detail))) return;
        const region = answerRef.current;
        (region?.firstElementChild ? region : region?.nextElementSibling)?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
    }, [state, slot, detail]);
    return (
        <>
            {detail.match ? <MatchForm match={detail.match} regionRef={matchRef} detail={detail} activeRevisionId={activeRevisionId} state={state} pending={pending} out={out} ready={ready} slot={slot} submit={submit} /> : null}
            <form method="post" onSubmit={submit} aria-label="Review" {...submitGate(ready)}>
                <ItemFields detail={detail} activeRevisionId={activeRevisionId} />
                {/* The form version the page showed, so a form left open across a refresh never reads as another item's. */}
                {fields ? <SuggestionFields key={detail.version} detail={detail} series={series} gone={gone} seriesProblem={seriesProblem} answer={state} saving={pending} onNoSeries={setNoSeries} /> : null}
                {anyButton ? (
                    <div className={`${styles.actions} ${styles.reviewActions}`}>
                        {/* An action the inbox can't take yet stays visible with its reason, before the live ones and quieter than them. */}
                        {unavailable ? (
                            <button type="button" className={`${styles.button} ${styles.unavailable}`} disabled aria-describedby={confirmReason !== null ? 'confirm-unavailable' : 'primary-unavailable'}>
                                {primary}
                            </button>
                        ) : null}
                        {confirmReason !== null ? (
                            <span className={styles.visuallyHidden} id="confirm-unavailable">
                                {confirmReason}
                            </span>
                        ) : null}
                        {fields ? (
                            <ActionButton action="edit" out={out} off={pending} className={styles.button}>
                                Save edits
                            </ActionButton>
                        ) : null}
                        {can.defer && deferRefuses ? (
                            <button type="button" className={`${styles.button} ${styles.unavailable}`} disabled aria-describedby="primary-unavailable">
                                {DEFER_LABEL}
                            </button>
                        ) : can.defer ? (
                            // On a replacement the hint says what Decide later does to the draft, and on a missing source what it keeps
                            // (#118), so it describes the button.
                            <ActionButton action="defer" out={out} off={pending} className={styles.button} aria-describedby={(detail.type === 'replacement' || detail.type === 'missing') && detail.primaryUnavailable ? 'primary-unavailable' : undefined}>
                                {DEFER_LABEL}
                            </ActionButton>
                        ) : null}
                        {primary && detail.type === 'new' && can.approve && !restoring ? (
                            <ActionButton action="approve" out={out} off={pending} className={`${styles.button} ${styles.primary}`}>
                                <Save size={16} aria-hidden="true" />
                                {noSeries ? 'Approve, no series' : primary}
                            </ActionButton>
                        ) : null}
                        {/* #17: in Approve's place. It writes the restore for the watcher's next pass, and no photo record. */}
                        {restoring ? (
                            <ActionButton action="restore" out={out} off={pending} className={`${styles.button} ${styles.primary}`} aria-describedby="restore-hint">
                                <ArchiveRestore size={16} aria-hidden="true" />
                                Restore
                            </ActionButton>
                        ) : null}
                        {/* #118: Confirm takes the primary place, as Approve does. It writes the draft only; a publish makes it public. */}
                        {primary && detail.type === 'replacement' && can.confirm ? (
                            <ActionButton action="confirm" out={out} off={pending} className={`${styles.button} ${styles.primary}`}>
                                <Check size={16} aria-hidden="true" />
                                {primary}
                            </ActionButton>
                        ) : null}
                    </div>
                ) : null}
                {detail.primaryUnavailable ? (
                    <p className={styles.hint} id="primary-unavailable">
                        {detail.primaryUnavailable}
                    </p>
                ) : null}
                {restoring && detail.restores ? (
                    <p className={styles.hint} id="restore-hint">
                        {restoreHint(detail.restores.name)}
                    </p>
                ) : null}
                {detail.status === 'approved' && !detail.fileBack ? <p className={styles.hint}>{reopenHint(detail)}</p> : null}
                {detail.type === 'new' && !fields && can.reopen ? <KeptWords detail={detail} /> : null}
            </form>

            {/* The same damaged bytes fail the same way, so there it's folded away, under what does help (gc-5). */}
            {can.retry && detail.failureCode === 'undecodable' ? (
                <details className={styles.more}>
                    <MoreSummary>Try the same file again</MoreSummary>
                    <p className={styles.hint} id="retry-hint">
                        A damaged file fails the same way each time.
                    </p>
                    {retryForm}
                </details>
            ) : (
                retryForm
            )}

            {can.reopen ? (
                <form method="post" onSubmit={submit} className={styles.actions} {...submitGate(ready)}>
                    <ItemFields detail={detail} activeRevisionId={activeRevisionId} />
                    <ActionButton action="reopen" out={out} off={pending} className={styles.button}>
                        Reopen
                    </ActionButton>
                    {/* Two buttons, not one that changes: a second press of the first can't undo it. */}
                    {detail.noSeries ? (
                        <ActionButton key="leaveOut" action="leaveOut" out={out} off={pending} className={styles.button}>
                            Leave out on purpose
                        </ActionButton>
                    ) : null}
                    {detail.leftOut ? (
                        <ActionButton key="listAgain" action="listAgain" out={out} off={pending} className={styles.button}>
                            List it again
                        </ActionButton>
                    ) : null}
                </form>
            ) : null}

            {/* Every answer but a dismissal, a bind or an archive lands here, right under the buttons that produced it. */}
            <AnswerRegion show={slot === 'actions'} state={state} detail={detail} regionRef={answerRef} />
            {/* Under its own answer, and still there each time the dismissed item is opened. */}
            {leftIn ? <StillPlaced leaves={leftIn} /> : null}
            {/* #14 (A8): the poll's word that the item moved, unless an action already said so. */}
            {polledFor === detail.version && state.status !== 'stale' ? <StaleAlert message={pressUnanswered(detail.id, detail.version) ? POLLED_OWN : POLLED_STALE} detail={detail} /> : null}

            {/* #17: on a held missing item, before Bind and Archive, which settle it once it's released. */}
            {detail.release ? <ReleaseForm key={`release-${detail.version}`} detail={detail} activeRevisionId={activeRevisionId} state={state} pending={pending} out={out} ready={ready} slot={slot} submit={submit} /> : null}

            {/* Keyed by the version the page showed, as the suggestion is, so a form left open across a refresh never reads as another state's. */}
            {can.bind ? <BindForm key={`bind-${detail.version}`} detail={detail} activeRevisionId={activeRevisionId} state={state} pending={pending} out={out} ready={ready} slot={slot} submit={submit} /> : null}
            {can.archive ? <ArchiveForm key={`archive-${detail.version}`} detail={detail} series={series} activeRevisionId={activeRevisionId} state={state} pending={pending} out={out} ready={ready} slot={slot} submit={submit} /> : null}

            {can.dismiss ? <DismissForm detail={detail} series={series} activeRevisionId={activeRevisionId} state={state} pending={pending} out={out} ready={ready} slot={slot} submit={submit} /> : null}
        </>
    );
}
