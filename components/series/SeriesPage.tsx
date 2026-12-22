import Link from 'next/link';
import type { CSSProperties } from 'react';
import { coverTravelName } from '@/components/coverTravel';
import IntentPrefetchLink from '@/components/IntentPrefetchLink';
import type { PublishedSeriesPage, SeriesFacts } from '@/lib/catalog/projections/series';
import { workEntryId } from '@/components/work/titleId';
import SeriesPhoto from './SeriesPhoto';
import SeriesReturn from './SeriesReturn';
import SeriesSequence from './SeriesSequence';
import { coverSizes } from './seriesCopy';
import { altOf, capturedSource, coverEntryName, locationLines, yearsLabel } from './seriesLabels';
import { COVER_ID } from './returnPosition';
import styles from './SeriesPage.module.css';

export { ENTRY_SIZES, SEQUENCE_HEADING } from './seriesCopy';

export interface SeriesPageProps {
    page: PublishedSeriesPage;
}

/** Interface copy for the derived facts, apart from the authored text. */
export const FACTS_HEADING = 'From the published photographs';
export const ALL_WORK = 'All work';
export const NEXT_SERIES = 'Next series';
/**
 * The top All work link's name (#5). Both links go to this series' entry on Work, and the contract's rule 2 gives every control a name of
 * its own, so the top one says where it goes. It starts with the visible words (WCAG 2.5.3), and the end one keeps
 * plain ALL_WORK.
 */
export const ALL_WORK_TOP_NAME = `${ALL_WORK}, back to the series list`;

/** The derived facts, each with where it came from, so none reads as authored copy. */
function Facts({ facts, total }: { facts: SeriesFacts; total: number }) {
    const captured = facts.captured;
    return (
        <section className={styles.facts} aria-labelledby="series-facts">
            <h2 id="series-facts" className={styles.factsHeading}>
                {FACTS_HEADING}
            </h2>
            <dl className={styles.factList}>
                <div className={styles.fact}>
                    <dt>Photographs</dt>
                    <dd data-source={facts.photoCount.source}>
                        {facts.photoCount.value}
                        <span className={styles.source}>Counted from the published sequence</span>
                    </dd>
                </div>
                {captured !== null && (
                    <div className={styles.fact}>
                        <dt>Captured</dt>
                        <dd data-source={captured.source}>
                            {yearsLabel(captured)}
                            <span className={styles.source}>
                                {capturedSource(captured.datedCount, total)}
                            </span>
                        </dd>
                    </div>
                )}
                {facts.locations !== null && (
                    <div className={styles.fact}>
                        <dt>{facts.locations.values.length === 1 ? 'Location' : 'Locations'}</dt>
                        <dd data-source={facts.locations.source}>
                            <ul>
                                {locationLines(facts.locations.values).map((line) => (
                                    <li key={line}>{line}</li>
                                ))}
                            </ul>
                            <span className={styles.source}>From the photograph records</span>
                        </dd>
                    </div>
                )}
            </dl>
        </section>
    );
}

/**
 * A published series in Gallery After Hours (#5): the title, the authored
 * statement, the cover as the one decisive photograph, the derived facts set
 * apart under it, then the authored sequence, cut into its chapters without
 * reordering. An All work link sits above the title and another at the end,
 * so the way back is there at both ends of a long sequence, and before the
 * end one a link to the next series in the owner's order, by its title
 * alone; after the last series there's none. The sequence is
 * SeriesSequence, which shows the server's page and loads the rest on Show
 * more and, after a deep entry (`?photo=`, B5), Show earlier (#6); every
 * prop it takes comes from the projection's allowlist.
 * The cover and each entry link to their canonical Viewer URL. Entries carry
 * `id="photo-<photoId>"` and the cover `id="series-cover"`, so SeriesReturn
 * (whose props are the series path, slug, revision, total, the server
 * page's first position, and the photograph `?photo=` resolved to) and #9 can put focus back on the one
 * that opened the Viewer, or on the one a deep link names. `main` carries the
 * revision the page came from (`data-catalog-revision`), as Work's list and
 * Home's main do, for #12's freshness checks; generateMetadata puts the same
 * one in a `catalog-revision` meta tag.
 */
export default function SeriesPage({ page }: SeriesPageProps) {
    const { total, cover } = page;
    // Back to this series' own entry, not to the top of a list many screens long.
    const workHref = `${page.workHref}#${workEntryId(page.slug)}`;
    return (
        <main className={styles.page} data-catalog-revision={page.catalogRevision}>
            <article aria-labelledby="series-title">
                <header className={styles.header}>
                    {/* A paragraph, not a nav: SiteNav is the page's one navigation landmark. */}
                    <p className={styles.back}>
                        <Link href={workHref} className={styles.allWork} aria-label={ALL_WORK_TOP_NAME}>
                            {ALL_WORK}
                        </Link>
                    </p>
                    <h1 id="series-title" className={styles.title}>
                        {page.authored.title}
                    </h1>
                    {page.authored.statement.length > 0 && (
                        <div className={styles.statement}>
                            {page.authored.statement.map((paragraph, index) => (
                                <p key={index}>{paragraph}</p>
                            ))}
                        </div>
                    )}
                </header>

                {cover && (
                    <figure className={styles.stage}>
                        {/* The cover opens its photograph's Viewer too. The ratio sizes the link to the photograph, so its ring fits it. */}
                        <Link
                            id={COVER_ID}
                            href={cover.href}
                            prefetch={false}
                            aria-label={coverEntryName({ title: cover.title, alt: altOf(cover.description), position: cover.position, total })}
                            className={styles.coverLink}
                            style={{ '--ratio': `${cover.image.width} / ${cover.image.height}` } as CSSProperties}
                            // The focus ring clears the cover's surround (--ring-room, SeriesPage.module.css).
                            data-ring-room=""
                        >
                            {/* alt="" inside the named link, and no fallback text, which would have to be part of the name (WCAG 2.5.3). */}
                            <SeriesPhoto
                                image={cover.image}
                                alt=""
                                sizes={coverSizes(cover.image)}
                                priority
                                focalPoint={cover.focalPoint}
                                crop={cover.crop}
                                intrinsic
                                frameClassName={styles.coverFrame}
                                travelName={coverTravelName(page.slug)}
                            />
                        </Link>
                        <figcaption className={styles.stageNote}>
                            Photograph {cover.position} of {total}
                        </figcaption>
                    </figure>
                )}

                {/* After the cover, so the words lead straight to the first photograph. */}
                <Facts facts={page.facts} total={total} />

                {/* Keyed by revision, series, and the server's page, so a new revision's page, or another page after a refresh for
                    ?photo= (B5), starts its own sequence and drops the old one's pages. */}
                <SeriesSequence
                    key={`${page.catalogRevision}:${page.slug}:${page.entries[0]?.position ?? 1}`}
                    revisionId={page.catalogRevision}
                    slug={page.slug}
                    href={page.href}
                    entries={page.entries}
                    total={total}
                    prevHref={page.prevHref}
                    nextHref={page.nextHref}
                    chapters={page.chapters}
                />

                {/* Outside the sequence section, which SeriesSequence renders. */}
                <SeriesReturn
                    path={page.href}
                    slug={page.slug}
                    revisionId={page.catalogRevision}
                    total={total}
                    firstPosition={page.entries[0]?.position ?? 1}
                    focusPhotoId={page.focusPhotoId}
                />

                <div className={styles.end}>
                    {page.next !== null && (
                        <p className={styles.next}>
                            <IntentPrefetchLink href={page.next.href} className={styles.nextLink}>
                                <span className={styles.nextLabel}>{NEXT_SERIES}</span>{' '}
                                <span className={styles.nextTitle}>{page.next.title}</span>
                            </IntentPrefetchLink>
                        </p>
                    )}
                    <p>
                        <Link href={workHref} className={styles.allWork}>
                            {ALL_WORK}
                        </Link>
                    </p>
                </div>
            </article>
        </main>
    );
}
