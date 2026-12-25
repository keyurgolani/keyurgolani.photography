import type { ReactNode } from 'react';
import { ArrowLeft, Maximize2 } from 'lucide-react';
import styles from '../curator.module.css';
import Thumbnail from '../series/Thumbnail';
import ArrivalStrip from './ArrivalStrip';
import { WatcherPointer } from './WatcherNotice';
import EventBadge from './EventBadge';
import ItemActions from './ItemActions';
import LandOnItem from './LandOnItem';
import LocalTime from './LocalTime';
import MoreSummary from './MoreSummary';
import { ANY_QUERY, inboxQueryString, listPage, type InboxQuery } from '@/lib/curation/inbox-list';
import {
    copyText,
    failureNotice,
    fileParts,
    identityLine,
    itemName,
    lacksDescription,
    largerUrl,
    placedReopened,
    placedText,
    referencedByText,
    seriesMembershipText,
    seriesName,
    statusLabel,
    systemResponse,
    SYSTEM_RESPONSE,
    bindWaitingText,
    whoText,
    type InboxDetail,
    type InboxView,
} from '@/lib/curation/inbox-view';

type ReadyView = Extract<InboxView, { state: 'ready' }>;

interface FactRow {
    label: string;
    value: ReactNode;
    /** An ID or a hash, set in the mono face as one run of text that wraps anywhere, so a copy takes it whole. */
    mono?: boolean;
    /** A date the value says in words, as `<time>` takes it. */
    dateTime?: string;
}

function Facts({ rows }: { rows: FactRow[] }) {
    if (rows.length === 0) return null;
    return (
        <dl className={styles.facts}>
            {rows.map((row) => (
                <div key={row.label}>
                    <dt>{row.label}</dt>
                    <dd className={row.mono ? styles.mono : undefined}>
                        {row.dateTime ? <time dateTime={row.dateTime}>{row.value}</time> : row.value}
                    </dd>
                </div>
            ))}
        </dl>
    );
}

/** The facts that show without opening the rest: which file it is, and what's wrong with it. */
const FIRST_FACTS: readonly string[] = ['Source file', 'Capture date', 'Size', 'Cause', 'Failure'];

/**
 * What the watcher saw, kept apart from anything the curator decides, with
 * the photo ID and the asset revision in full, once each, folded with the
 * rest that's seldom needed. A processing failure's reason is in the strip at
 * the top of the item.
 */
function SourceFacts({ view, detail }: { view: ReadyView; detail: InboxDetail }) {
    // The library itself is no file and no photograph, so it has none of theirs.
    const library = detail.type === 'library-unavailable';
    const rows: FactRow[] = [
        ...(library
            ? []
            : [
                  { label: 'Source file', value: detail.sourcePath },
                  // Each ID in full, once, as one run of text.
                  { label: 'Photo ID', value: detail.photoId ?? 'No photo ID', mono: detail.photoId !== null },
                  { label: 'File version', value: detail.assetRevision ?? 'None', mono: detail.assetRevision !== null },
                  ...(detail.fromPath ? [{ label: 'Moved from', value: detail.fromPath }] : []),
                  { label: 'File status', value: detail.identity },
                  { label: 'Web copies', value: detail.derivatives },
              ]),
        ...detail.facts,
        // A processing failure's reason is in the strip at the top while it's open, and here once it's settled.
        ...(detail.failure && failureNotice(detail) === null ? [{ label: 'Failure', value: detail.failure }] : []),
        ...(detail.candidates.length > 0 ? [{ label: 'May be', value: detail.candidates.join(', ') }] : []),
        ...(library ? [] : [{ label: 'Used in', value: referencedByText(detail.references, view.series) }]),
        { label: 'Live revision', value: view.activeRevisionId ?? 'None yet', mono: view.activeRevisionId !== null },
        {
            label: 'Observed',
            value:
                detail.lastObservedAt !== detail.observedAt ? (
                    <>
                        <LocalTime at={detail.observedAt} />, last <LocalTime at={detail.lastObservedAt} />
                    </>
                ) : (
                    <LocalTime at={detail.observedAt} />
                ),
        },
        ...(detail.reviewedAt
            ? [
                  {
                      label: 'Reviewed',
                      value: (
                          <>
                              <LocalTime at={detail.reviewedAt} /> {whoText(detail.reviewedBy)}
                          </>
                      ),
                  },
              ]
            : []),
    ];
    return (
        <section className={styles.box} aria-labelledby="source-facts">
            <h3 className={styles.boxTitle} id="source-facts">
                Source facts
            </h3>
            {/* The library's own few facts have nothing to fold. */}
            <Facts rows={library ? rows : rows.filter((row) => FIRST_FACTS.includes(row.label))} />
            {library ? null : (
                <details className={styles.more}>
                    <MoreSummary>More about this file</MoreSummary>
                    <Facts rows={rows.filter((row) => !FIRST_FACTS.includes(row.label))} />
                </details>
            )}
        </section>
    );
}

function TypeBox({ view, detail }: { view: ReadyView; detail: InboxDetail }) {
    if (detail.type === 'replacement') {
        return (
            <section className={styles.box} aria-labelledby="type-box">
                <h3 className={styles.boxTitle} id="type-box">
                    Same photograph, new file
                </h3>
                {/* The picture above is the new file's, and visitors still see the other one. */}
                {detail.versions ? (
                    <ul className={styles.matches}>
                        {([['Live now', detail.versions.live], ['New file', detail.versions.next]] as const).map(([label, url]) => (
                            <li key={label}>
                                {url === null ? <span aria-hidden="true">No picture yet</span> : <img src={url} alt="" width={400} height={300} decoding="async" />}
                                <p>{label}</p>
                            </li>
                        ))}
                    </ul>
                ) : null}
                <Facts
                    rows={[
                        { label: 'Series', value: seriesMembershipText(detail.photoId, detail.references, view.series) },
                        { label: 'Your words', value: 'Its title, description and story stay with it' },
                        // Why it can't be used yet, which only the greyed button's own description said.
                        ...(detail.confirmUnavailable !== null && detail.waiting === null && detail.group !== 'settled' ? [{ label: 'New version', value: detail.confirmUnavailable }] : []),
                    ]}
                />
            </section>
        );
    }
    // Settled, as when #17's watcher saw the source back or an archive took it: nothing is left to recover. And only where
    // the live site is known to show the photograph.
    if (detail.type === 'missing' && detail.group !== 'settled' && detail.references?.some((ref) => ref.kind === 'revision')) {
        return (
            <section className={styles.box} aria-labelledby="type-box">
                <h3 className={styles.boxTitle} id="type-box">
                    Still on the site
                </h3>
                <p>Visitors keep seeing this photograph, from its web copies, while you choose what to do about its file.</p>
            </section>
        );
    }
    // A6's library item (#14, A8): what it holds back, and how that ends. What happened says the rest.
    if (detail.type === 'library-unavailable' && detail.group !== 'settled') {
        return (
            <section className={styles.box} aria-labelledby="type-box">
                <h3 className={styles.boxTitle} id="type-box">
                    On hold with it
                </h3>
                <p>
                    Missing items the watcher found since then wait here instead of counting as missing. Once it can read the library again, it releases them
                    and closes this item. If a file is really gone, open its item and release it.
                </p>
            </section>
        );
    }
    return null;
}

const sentence = (text: string) => `${text[0].toUpperCase()}${text.slice(1)}`;

/**
 * A phone's way back from the one item it shows to the whole list, landing
 * on the row it came from (`#row-<id>`, which ReturnToRow takes). It keeps
 * the list's filters and page, as the row's own link does (#248), so the row
 * is on the page it lands on. A wide screen shows the list beside the item,
 * so it hides this.
 */
function BackToInbox({ itemId, query }: { itemId: string | null; query: InboxQuery }) {
    return (
        <a className={styles.backToList} href={`/curation/inbox${inboxQueryString(query)}${itemId ? `#row-${itemId}` : ''}`}>
            <ArrowLeft size={16} aria-hidden="true" />
            Back to inbox
        </a>
    );
}

/**
 * The detail side of the Inbox: what identifies the photograph first (the
 * photograph, its file name, folder and capture date), then what the system
 * did, where that says something of this item, the suggestion, and the
 * actions. Source facts below holds its IDs in full.
 */
export default function InboxDetailView({ view, query = ANY_QUERY }: { view: ReadyView; query?: InboxQuery }) {
    const detail = view.selected;
    // The list's query with its page as the list shows it: past the end is the last page, as InboxList's listPage().
    const listQuery: InboxQuery = { ...query, page: listPage(view.items, query).page };
    if (detail === null) {
        // Nothing to pick from: the list says so, once (walkthrough, 018ec79a), and the stylesheet gives it the whole width.
        if (!view.missingSelection && listPage(view.items, query).total === 0) return null;
        // Nothing needs judgment, so nothing is selected. A wide screen's detail side says what's next; a phone shows the list alone then.
        if (view.needsJudgment === 0 && !view.missingSelection) {
            return (
                <section className={`${styles.state} ${styles.emptyPane}`} aria-label="Item">
                    <p>Nothing left to decide. Pick an item from the list to look at it again.</p>
                    <a className={styles.linkButton} href="/curation/publish">
                        Preview &amp; publish
                    </a>
                </section>
            );
        }
        return (
            <section className={styles.state} aria-label="Item">
                {view.missingSelection ? <BackToInbox itemId={null} query={listQuery} /> : null}
                {view.missingSelection ? <p role="status">That item isn&apos;t in the inbox any more. Pick another from the list.</p> : <p>Pick an item from the list to review it.</p>}
            </section>
        );
    }
    const gone = view.gone ?? [];
    const labelOf = (seriesId: string) => seriesName([...view.series, ...gone], seriesId);
    const deleted = (seriesId: string) => gone.some((entry) => entry.id === seriesId);
    // No photograph to show, so its item is the form alone.
    const library = detail.type === 'library-unavailable';
    const file = { ...fileParts(detail.sourcePath), name: itemName(detail) };
    const status = statusLabel(detail);
    const failure = failureNotice(detail);
    const response = systemResponse(detail, labelOf, deleted);
    const lacks = lacksDescription(detail);
    const retry = detail.retryWaiting ? (
        <>
            You asked for another try on <LocalTime at={detail.retryWaiting} />. The watcher does it on its next pass.
        </>
    ) : null;
    return (
        // `id="item"` is where every row's link lands; a phone shows only this then. Keyed, so the next item opened inside the
        // page starts at its own top, with nothing of the last one's: not its photograph, its scroll or what was unfolded.
        <section key={detail.id} className={styles.detail} id="item" aria-labelledby="item-heading">
            <LandOnItem targetId="item" focusId="item-heading" />
            <BackToInbox itemId={detail.id} query={listQuery} />
            {/* #14: on a phone a deep link lands here, past the watcher warning, so the item points back to it. */}
            <WatcherPointer watcher={view.watcher} />
            {/* What the last approval or Decide later did, above the photograph and the form, when it opened this item. */}
            <ArrivalStrip key={detail.id} itemId={detail.id} />
            {library ? null : (
                <div className={styles.photo}>
                    {/* Sticky on a wide screen, so the photograph stays in view while the curator describes it. */}
                    <div className={styles.photoFrame}>
                        <EventBadge type={detail.type} settled={detail.group === 'settled'} />
                        {detail.previewUrl ? (
                            // A private, uncached preview of one derivative, so next/image's optimizer and its cache stay out of it.
                            <>
                                <img src={detail.previewUrl} alt={`Candidate photograph ${file.name}`} width={800} decoding="async" />
                                {/* Over the whole photograph. The browser's own view of it zooms, and Back returns to the form, whose words are kept. */}
                                <a className={styles.larger} href={largerUrl(detail.previewUrl)}>
                                    <span>Open larger</span>
                                    <Maximize2 size={14} aria-hidden="true" />
                                </a>
                            </>
                        ) : (
                            <p className={styles.noPreview}>{detail.match ? 'No preview: the watcher makes one once it knows whose file this is.' : detail.photoId === null && !detail.identified ? 'No photograph: nothing was made from this file.' : 'No preview yet: its web copies aren\'t ready.'}</p>
                        )}
                    </div>
                </div>
            )}
            {/* On a wide screen this scrolls on its own beside the photograph (#145), so it's a named region a keyboard can reach. */}
            <div className={styles.fields} id="item-details" role="region" aria-label="Item details" tabIndex={0}>
                <header className={styles.fieldsHeader}>
                    <div>
                        {library ? <EventBadge type={detail.type} settled={detail.group === 'settled'} /> : null}
                        {/* tabIndex -1: LandOnItem focuses it when a row or the next item opens, and it stays out of the tab order. */}
                        <h2 id="item-heading" tabIndex={-1}>
                            {file.name}
                        </h2>
                        <p className={styles.identityLine}>{library ? 'The whole library, as the watcher reads it' : identityLine(detail.sourcePath, detail.capturedDate)}</p>
                    </div>
                    {status.text === null ? null : (
                        <span className={styles.status} data-tone={status.tone ?? undefined}>
                            {status.text}
                        </span>
                    )}
                </header>
                {/* A processing failure says why, and what to do, on the first screen, in the refusal tone. */}
                {failure ? (
                    <div className={`${styles.notice} ${styles.failure}`} data-tone="alert" data-state="failure">
                        <p>
                            <strong>{failure.reason}</strong>
                        </p>
                        {failure.next || retry ? <p>{failure.next ?? retry}</p> : null}
                        {detail.retried ? (
                            <p>
                                You asked for another try on <LocalTime at={detail.retried} />: {detail.failureCode === 'undecodable' ? "it still can't be read" : 'it failed again'}.
                            </p>
                        ) : null}
                        {detail.newer?.itemId ? (
                            <a className={styles.linkButton} href={`/curation/inbox${inboxQueryString(listQuery, { item: detail.newer.itemId })}#item`}>
                                Open the newer version
                            </a>
                        ) : null}
                    </div>
                ) : null}
                {/* An exact copy looks brand new, so the one it copies is shown before it's placed twice. */}
                {detail.copyOf ? (
                    <div className={`${styles.member} ${styles.notice}`} data-tone="change">
                        <Thumbnail url={detail.copyOf.thumbnailUrl} />
                        <p>{copyText(detail.copyOf)}</p>
                    </div>
                ) : null}
                <Facts
                    rows={[
                        // Nothing for a new photograph that waits for its decision: that's every arrival, and its status says it's a draft.
                        // Nor for a failure whose strip above says it.
                        ...(response === SYSTEM_RESPONSE.new || failure ? [] : [{ label: 'What happened', value: response }]),
                        ...(detail.waiting ? [{ label: 'Waiting', value: `${sentence(detail.waiting)}. Act on it once they're ready.` }] : []),
                        // #17: a new photograph's pending merge says so under its unavailable approve instead.
                        ...(detail.bindWaiting?.kind === 'bind' ? [{ label: 'Bind waiting', value: bindWaitingText(detail.bindWaiting) }] : []),
                        // A processing failure says it in its strip above.
                        ...(retry && !failure ? [{ label: 'Retry waiting', value: retry }] : []),
                        // From the same placement lookup as `curation show`, which names what holds it by ID.
                        ...(detail.placedBy ? [{ label: 'Already placed', value: placedText(detail.references, view.series, placedReopened(detail)) }] : []),
                        ...(detail.unplacedSeries ? [{ label: 'No longer placed', value: deleted(detail.unplacedSeries) ? 'Reopen it to put it in another series.' : `To put it back, reopen it and approve it into ${labelOf(detail.unplacedSeries)}.` }] : []),
                    ]}
                />
                <TypeBox view={view} detail={detail} />
                {lacks ? (
                    <div className={styles.notice} data-tone="change" data-state="no-description">
                        <p>{lacks.text}</p>
                        {lacks.href ? (
                            <a className={styles.linkButton} href={lacks.href}>
                                Describe it
                            </a>
                        ) : null}
                    </div>
                ) : null}
                <ItemActions
                    key={detail.id}
                    detail={detail}
                    order={view.items.map((item) => item.id)}
                    // A held item waits for the library, so only another held one, as when releasing them, moves on to it.
                    open={view.items.filter((item) => item.group === 'judgment' && (detail.held || !item.held)).map((item) => item.id)}
                    activeRevisionId={view.activeRevisionId}
                    series={view.series}
                    gone={view.gone}
                    seriesProblem={view.seriesProblem}
                />
                <SourceFacts view={view} detail={detail} />
                {detail.decisions.length > 0 ? (
                    <details className={styles.more}>
                        <MoreSummary>History ({detail.decisions.length})</MoreSummary>
                        <ol className={styles.history}>
                            {detail.decisions.map((decision, index) => (
                                <li key={index}>
                                    <LocalTime at={decision.at} /> {decision.action} {whoText(decision.by)}
                                    {decision.detail ? `: ${decision.detail}` : ''}
                                </li>
                            ))}
                        </ol>
                    </details>
                ) : null}
            </div>
        </section>
    );
}
