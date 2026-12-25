import { Fragment, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import styles from '../curator.module.css';
import FolderPick from './FolderPick';
import { ArrivingThumbnail, PictureNote, PictureWatch, RowThumbnail } from './ArrivingPicture';
import BulkActions, { PickBox, type BulkRow } from './BulkActions';
import EmptyArrival from './EmptyArrival';
import EventBadge from './EventBadge';
import FilterFold from './FilterFold';
import ReturnToRow from './ReturnToRow';
import { ageLabel, ANY_QUERY, bulkChoices, inboxQueryString, listPage, matchesQuery, rowLabels, STATUS_FILTERS, TYPE_FILTERS, type InboxQuery } from '@/lib/curation/inbox-list';
import { BADGE_LABELS, fileParts, itemName, summaryText, visibilityNote, titleAdds, type InboxItem, type InboxView, type ItemGroup } from '@/lib/curation/inbox-view';

type ReadyView = Extract<InboxView, { state: 'ready' }>;

/** Where a row is listed: its group, but approved photographs in no series, those left out on purpose, and the items the library holds, are listed apart. */
type ListGroup = ItemGroup | 'no-series' | 'left-out' | 'held';
const listGroupOf = (item: InboxItem): ListGroup => (item.held ? 'held' : item.leftOut ? 'left-out' : item.group === 'settled' && item.noSeries ? 'no-series' : item.group);

const GROUP_HEADINGS: Record<Exclude<ListGroup, 'judgment' | 'held'>, string> = {
    unplaced: 'No longer placed',
    waiting: 'Waiting',
    deferred: 'Left for later',
    'no-series': 'Approved, in no series',
    placed: 'Already placed',
    'left-out': 'Left out on purpose',
    settled: 'Settled',
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** A row's link, which keeps the list's filters and page, so a wide screen's list stays as it was beside the item. */
const rowHref = (item: Pick<InboxItem, 'id'>, query: InboxQuery) => `/curation/inbox${inboxQueryString(query, { item: item.id })}#item`;

/**
 * #14 (A8): a row's checkbox for the bulk actions, beside its link, never in it. It sends the row's item and the
 * version the page showed, and it's keyed by both, so a row the refresh after an action moved on starts unchecked.
 * It belongs to the bulk form by its `form` attribute, so the rows stay in the list's own lists, where they were
 * before A8. A row no bulk action can take keeps the column, empty, so the rows stay aligned.
 */
function Pick({ item, label, pickable }: { item: InboxItem; label: string; pickable: boolean }) {
    if (!pickable) return <span className={styles.pickSpacer} aria-hidden="true" />;
    return (
        <label className={styles.pick}>
            <PickBox key={`${item.id}:${item.version}`} id={`pick-${item.id}`} value={`${item.id}:${item.version}`} takes={item.noSeries ? 'leaveOut' : item.leftOut ? 'listAgain' : item.type === 'new' ? 'approve' : 'defer'} />
            <span className={styles.visuallyHidden}>Select {label}</span>
        </label>
    );
}

/**
 * A row leads with its file's name, which is what tells one photograph from
 * the next, then its type where that isn't a new photograph, as most rows are,
 * and the type's title only where it says more. One small line holds the age,
 * and the folder when no heading above the row says it (`folder`).
 */
function ItemLink({ item, selected, query, readAt, pick, folder }: { item: InboxItem; selected: boolean; query: InboxQuery; readAt: string; pick: { label: string; pickable: boolean } | null; folder: string | null }) {
    const age = ageLabel(readAt, item);
    const since = <time dateTime={item.observedAt}>{age}</time>;
    // A replacement that waits says so in words of its own, and is decided only once the page is read again.
    const making = item.making && !item.waiting;
    return (
        <li className={pick ? styles.pickRow : undefined}>
            {pick ? <Pick item={item} {...pick} /> : null}
            {/* `#item` lands on the item itself: on a phone it's all the page shows, and a keyboard starts in its form. */}
            <a className={styles.item} id={`row-${item.id}`} data-row={item.id} href={rowHref(item, query)} aria-current={selected ? 'true' : undefined}>
                {item.making ? <ArrivingThumbnail id={item.id} /> : <RowThumbnail url={item.thumbnailUrl} />}
                <span className={styles.itemText}>
                    <strong className={styles.itemName}>{itemName(item)}</strong>
                    {/* A screen reader can't see that a badge is missing, so the row's name still says it. */}
                    {item.type === 'new' ? <span className={styles.visuallyHidden}>{BADGE_LABELS.new}</span> : <EventBadge type={item.type} settled={item.group === 'settled'} />}
                    {titleAdds(item) ? <span className={styles.itemTitle}>{item.title}</span> : null}
                    <span className={styles.itemMeta}>
                        {folder === null ? null : <span className={styles.itemFile}>{folder}</span>}
                        {age ? (
                            <span className={styles.itemAge}>
                                {making ? <PictureNote id={item.id}>{since}</PictureNote> : since}
                            </span>
                        ) : null}
                    </span>
                    {item.waiting ? <span className={styles.waitingNote}>Waiting: {item.waiting}</span> : null}
                    {item.placedBy ? <span className={styles.waitingNote}>Already placed</span> : null}
                </span>
            </a>
        </li>
    );
}

const HELD_HEADING = 'On hold until the library is back';

interface FolderRun {
    /** The folder said once above the rows, or null where each row says its own. */
    heading: string | null;
    items: InboxItem[];
}

const folderOf = (item: InboxItem): string | null => (item.type === 'library-unavailable' ? null : fileParts(item.sourcePath).folder);

/** The rows in the list's own order, cut so that two or more in a row from one folder share a heading that names it. */
function folderRuns(items: readonly InboxItem[]): FolderRun[] {
    const runs: FolderRun[] = [];
    for (let at = 0; at < items.length; ) {
        const folder = folderOf(items[at]);
        let end = at + 1;
        while (end < items.length && folderOf(items[end]) === folder) end += 1;
        const heading = folder !== null && end - at > 1 ? folder : null;
        const last = runs.at(-1);
        if (heading === null && last?.heading === null) last.items.push(...items.slice(at, end));
        else runs.push({ heading, items: items.slice(at, end) });
        at = end;
    }
    return runs;
}

/** One group's rows, each folder named once above its own, by `heading`. `label` names the group's lists. */
function Rows({ items, label, row, heading }: { items: readonly InboxItem[]; label: string; row: (item: InboxItem, folder: string | null) => ReactNode; heading: (folder: string, items: readonly InboxItem[]) => ReactNode }) {
    const runs = folderRuns(items);
    // Under another folder's heading a file at the library's top would read as in that folder, so it says where it is.
    const top = runs.some((run) => run.heading !== null) ? 'Top folder' : null;
    const own = (item: InboxItem) => (folderOf(item) === null ? (item.type === 'library-unavailable' ? null : top) : `${folderOf(item)}/`);
    return runs.map((run) => (
        <Fragment key={run.items[0].id}>
            {run.heading === null ? null : heading(run.heading, run.items)}
            <ul className={styles.items} aria-label={run.heading === null ? label : `${label}, ${run.heading}`}>
                {run.items.map((item) => row(item, run.heading === null ? own(item) : null))}
            </ul>
        </Fragment>
    ));
}

/** #14 (A8): the Status and Type filters, a plain GET of the page, so they work before the page hydrates. */
function Filters({ query }: { query: InboxQuery }) {
    const filtered = query.status !== null || query.type !== null;
    return (
        <form className={styles.filters} method="get" action="/curation/inbox" role="search" aria-label="Filter the inbox">
            <div className={styles.filter}>
                <label htmlFor="inbox-filter-status">Status</label>
                <select className={styles.control} id="inbox-filter-status" name="status" defaultValue={query.status ?? ''}>
                    <option value="">Any status</option>
                    {STATUS_FILTERS.map((option) => (
                        <option key={option.value} value={option.value}>
                            {option.label}
                        </option>
                    ))}
                </select>
            </div>
            <div className={styles.filter}>
                <label htmlFor="inbox-filter-type">Type</label>
                <select className={styles.control} id="inbox-filter-type" name="type" defaultValue={query.type ?? ''}>
                    <option value="">Any type</option>
                    {TYPE_FILTERS.map((option) => (
                        <option key={option.value} value={option.value}>
                            {option.label}
                        </option>
                    ))}
                </select>
            </div>
            <div className={styles.filterActions}>
                {/* One word on screen, so the three fit one row; its name still says what it applies. */}
                <button type="submit" className={styles.button} aria-label="Apply filters">
                    Apply
                </button>
                {filtered ? (
                    <a className={styles.linkButton} href="/curation/inbox">
                        Clear filters
                    </a>
                ) : null}
            </div>
        </form>
    );
}

/** #14 (A8): Previous and Next page, which keep the filters, and where this page is. Only when there's more than one. */
function Pager({ query, page, pages }: { query: InboxQuery; page: number; pages: number }) {
    if (pages <= 1) return null;
    const at = (n: number) => `/curation/inbox${inboxQueryString({ ...query, page: n })}`;
    return (
        <nav className={styles.pager} aria-label="Inbox pages">
            {page > 1 ? (
                <a className={styles.linkButton} href={at(page - 1)} rel="prev">
                    Previous page
                </a>
            ) : null}
            <span className={styles.pagerAt}>
                Page {page} of {pages}
            </span>
            {page < pages ? (
                <a className={styles.linkButton} href={at(page + 1)} rel="next">
                    Next page
                </a>
            ) : null}
        </nav>
    );
}

/**
 * The list side of the Inbox: the summary, Refresh, and every item by group,
 * those that need judgment first. `listView` is a visit to the list itself
 * (no item in the URL), which is what a phone shows then.
 */
export default function InboxList({ view, listView = false, query = ANY_QUERY }: { view: ReadyView; listView?: boolean; query?: InboxQuery }) {
    const selectedId = view.selected?.id ?? null;
    // #14 (A8): the filters keep some items, 50 to a page, in the list's order, and the groups split what's shown.
    const shown = listPage(view.items, query);
    const listQuery: InboxQuery = { ...query, page: shown.page };
    const filtered = query.status !== null || query.type !== null;
    const labels = rowLabels(shown.items);
    const choices = new Map(shown.items.map((item) => [item.id, bulkChoices(item)]));
    const canDefer = [...choices.values()].some((choice) => choice.defer);
    const canUnassign = [...choices.values()].some((choice) => choice.unassigned);
    const picks = new Map([...choices].map(([id, choice]) => [id, Object.values(choice).some(Boolean)]));
    const bulk = [...picks.values()].some(Boolean);
    const pickOf = (item: InboxItem) => (bulk ? { label: labels.get(item.id) ?? itemName(item), pickable: picks.get(item.id) ?? false } : null);
    const judgment = shown.items.filter((item) => item.group === 'judgment' && !item.held);
    // #17's held items stand as a group of their own, in readItems()'s order.
    const others = (['unplaced', 'waiting', 'deferred', 'no-series', 'held', 'placed', 'left-out', 'settled'] as const).map((group) => ({ group, items: shown.items.filter((item) => listGroupOf(item) === group) }));
    const empty = view.items.length === 0 && view.problems.length === 0;
    const rows: Record<string, BulkRow> = Object.fromEntries(shown.items.map((item) => [item.id, { label: labels.get(item.id) ?? itemName(item), href: rowHref(item, listQuery), photoId: item.photoId }]));
    const intoSeries = view.series.map((option) => ({ id: option.id, label: `${option.label}${visibilityNote(option)}` }));
    const firstPick = shown.items.find((item) => pickOf(item)?.pickable)?.id ?? null;
    const making = shown.items.filter((item) => item.making && !item.waiting).map((item) => item.id);
    const range = shown.total === 0 ? null : shown.pages > 1 ? `Showing ${shown.from} to ${shown.to} of ${shown.total} items` : filtered ? `${shown.total} ${shown.total === 1 ? 'item matches' : 'items match'} these filters` : null;
    const link = (item: InboxItem, folder: string | null) => <ItemLink key={item.id} item={item} folder={folder} selected={item.id === selectedId} query={listQuery} readAt={view.readAt} pick={pickOf(item)} />;
    /** A folder's heading, which ticks its rows where a bulk action could take two or more of them. */
    const heading = (folder: string, items: readonly InboxItem[]) => {
        const boxes = items.filter((item) => pickOf(item)?.pickable).map((item) => `pick-${item.id}`);
        if (boxes.length < 2) return <p className={styles.folder}>{folder}/</p>;
        const all = shown.pages === 1 ? items.length : view.items.filter((item) => matchesQuery(item, query) && listGroupOf(item) === listGroupOf(items[0]) && folderOf(item) === folder).length;
        return <FolderPick folder={`${folder}/`} boxes={boxes} total={all > items.length ? all : undefined} />;
    };
    const groups = (
        <>
            {judgment.length > 0 ? (
                <Rows items={judgment} label="Needs a decision" row={link} heading={heading} />
            ) : view.items.length > 0 && !filtered ? (
                <p className={styles.empty} id="inbox-empty" tabIndex={-1}>
                    Nothing needs a decision right now.
                </p>
            ) : null}
            {others
                .filter(({ items }) => items.length > 0)
                .map(({ group, items }) =>
                    group === 'held' ? (
                        // Folded, since nothing in it can be decided until the library is back: open where it's what was asked for.
                        <details key={group} className={styles.heldGroup} open={items.length === shown.items.length || items.some((item) => item.id === selectedId)}>
                            <summary>
                                <h2 className={styles.groupHeading}>
                                    {HELD_HEADING} ({view.held})
                                </h2>
                            </summary>
                            <Rows items={items} label={HELD_HEADING} row={link} heading={heading} />
                        </details>
                    ) : (
                        <div key={group}>
                            <h2 className={styles.groupHeading} id={`group-${group}`}>
                                {GROUP_HEADINGS[group]}
                            </h2>
                            <Rows items={items} label={GROUP_HEADINGS[group]} row={link} heading={heading} />
                        </div>
                    ),
                )}
        </>
    );
    return (
        // tabIndex 0: on a wide screen the list scrolls on its own (#145), so a keyboard can reach it to scroll it.
        <section className={styles.list} id="inbox-list" aria-labelledby="inbox-heading" tabIndex={0}>
            <ReturnToRow key={listView ? 'list' : view.selected?.id} listView={listView} />
            <FilterFold
                filtered={filtered}
                heading={
                    <div>
                        {/* tabIndex -1: ReturnToRow focuses it when the row Back to inbox names isn't on this page, and it stays out of the tab order. */}
                        <h1 id="inbox-heading" tabIndex={-1}>
                            Curation inbox
                        </h1>
                        {/* An empty inbox says it once, in the empty state below. */}
                        {empty ? null : <p>{summaryText(view)}</p>}
                    </div>
                }
                end={
                    // A plain GET of the page: it reads the inbox again and changes nothing. It keeps an open item open; the list view
                    // opens none, so a phone stays on the list (a wide screen's plain URL selects the same first item again).
                    <form method="get" action="/curation/inbox">
                        {/* #14 (A8): the filters and the page stay as they are. */}
                        {listQuery.status ? <input type="hidden" name="status" value={listQuery.status} /> : null}
                        {listQuery.type ? <input type="hidden" name="type" value={listQuery.type} /> : null}
                        {listQuery.page > 1 ? <input type="hidden" name="page" value={listQuery.page} /> : null}
                        {selectedId && !listView ? <input type="hidden" name="item" value={selectedId} /> : null}
                        <button type="submit" className={styles.refresh} aria-label="Refresh inbox">
                            <RefreshCw size={17} aria-hidden="true" />
                        </button>
                    </form>
                }
                filters={empty ? null : <Filters query={query} />}
            >
                {/* The last decision's answer, when it left nothing else to decide. It opens the list itself, so only the list view takes it. */}
                {listView ? <EmptyArrival empty={view.needsJudgment === 0} /> : null}
            </FilterFold>
            {range ? <p className={styles.range}>{range}</p> : null}
            {filtered && shown.total === 0 && view.items.length > 0 ? (
                <p className={styles.empty} id="inbox-empty" tabIndex={-1}>
                    No item matches these filters.
                </p>
            ) : null}
            {empty ? (
                <div className={styles.empty}>
                    <h2 id="inbox-empty" tabIndex={-1}>
                        Nothing needs a decision
                    </h2>
                    <p>Add photographs to the library folder. The watcher picks them up, and each one shows up here. Nothing is published from the inbox.</p>
                    <a className={styles.linkButton} href="/curation/publish">
                        Preview &amp; publish
                    </a>
                </div>
            ) : null}
            {groups}
            {making.length > 0 ? <PictureWatch ids={making} /> : null}
            {/* The bulk form after the rows, which stay in lists of their own: each checkbox names the form. It's there while
                there are rows at all, so its answer outlasts the last row it could take. */}
            {shown.items.length > 0 ? <BulkActions base={view.activeRevisionId} rows={rows} canDefer={canDefer} canUnassign={canUnassign} series={intoSeries} firstPick={firstPick === null ? null : `pick-${firstPick}`} /> : null}
            <Pager query={listQuery} page={shown.page} pages={shown.pages} />
            {view.placementUnknown ? (
                <p className={styles.empty} role="status">
                    The inbox can&apos;t tell which new photographs are placed, since a revision or series can&apos;t be read, so every item counts by its stored status.
                </p>
            ) : null}
            {view.problems.length > 0 ? (
                <div className={styles.empty} role="status">
                    <h2>{plural(view.problems.length, "item can't", "items can't")} be read</h2>
                    <ul className={styles.history}>
                        {view.problems.map((problem) => (
                            <li key={problem.id}>
                                <span className={styles.mono}>{problem.id}</span>: {problem.message}
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}
        </section>
    );
}
