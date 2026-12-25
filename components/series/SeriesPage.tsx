import Link from 'next/link';
import type { CSSProperties } from 'react';
import { coverTravelName } from '@/components/coverTravel';
import { keepRoads } from '@/components/keepRoads';
import Copyright from '@/components/site/Copyright';
import LinkPending from '@/components/site/LinkPending';
import type { PublishedSeriesPage, SeriesFacts } from '@/lib/catalog/projections/series';
import { workEntryId } from '@/components/work/titleId';
import { COVER_FIRST_SCRIPT } from './coverFirstScript';
import NextSeries from './NextSeries';
import SeriesEndLinks from './SeriesEndLinks';
import SeriesPhoto from './SeriesPhoto';
import SeriesReturn from './SeriesReturn';
import SeriesSequence from './SeriesSequence';
import { coverSizes } from './seriesCopy';
import { altOf, coverEntryName, datedNote, placedNote, yearsLabel } from './seriesLabels';
import { COVER_ID } from './returnPosition';
import styles from './SeriesPage.module.css';

export { SEQUENCE_HEADING } from './seriesCopy';

export interface SeriesPageProps {
    page: PublishedSeriesPage;
}

/** Interface copy for the derived facts, apart from the authored text. */
export const FACTS_HEADING = 'In this series';
export const ALL_WORK = 'All bodies of work';
export const NEXT_SERIES = 'Next series';
/**
 * The top All bodies of work link's name (#5). Both links go to this series' entry on Work, and the contract's rule 2 gives every control a name of
 * its own, so the top one says where it goes. It starts with the visible words (WCAG 2.5.3), and the end one keeps
 * plain ALL_WORK.
 */
export const ALL_WORK_TOP_NAME = `${ALL_WORK}, back to the series list`;

/**
 * The derived facts, under a heading of their own, so none reads as authored copy. A fact that only some of the photographs
 * carry says how many. How many there are is under the cover ("4 of 20"), so with no year and no place there's no block.
 */
function Facts({ facts, total }: { facts: SeriesFacts; total: number }) {
    const captured = facts.captured;
    if (captured === null && facts.locations === null) return null;
    const dated = captured && datedNote(captured.datedCount, total);
    const placed = facts.locations && placedNote(facts.locations.placedCount, total);
    return (
        <section className={styles.facts} aria-labelledby="series-facts">
            <h2 id="series-facts" className={styles.factsHeading}>
                {FACTS_HEADING}
            </h2>
            <dl className={styles.factList}>
                {captured !== null && (
                    <div className={styles.fact}>
                        <dt>Captured</dt>
                        <dd data-source={captured.source}>
                            {yearsLabel(captured)}
                            {dated !== null && <span className={styles.source}>{dated}</span>}
                        </dd>
                    </div>
                )}
                {facts.locations !== null && (
                    <div className={`${styles.fact} ${styles.places}`}>
                        <dt>{facts.locations.values.length === 1 ? 'Location' : 'Locations'}</dt>
                        <dd data-source={facts.locations.source}>
                            <ul role="list">
                                {facts.locations.values.map((place) => (
                                    <li key={place}>{keepRoads(place)}</li>
                                ))}
                            </ul>
                            {placed !== null && <span className={styles.source}>{placed}</span>}
                        </dd>
                    </div>
                )}
            </dl>
        </section>
    );
}

/**
 * A published series in Gallery After Hours (#5): the title, the cover as
 * the one decisive photograph, the authored statement, then the authored
 * sequence, cut into its chapters without reordering, and the derived facts
 * set apart after it. An All bodies of work link sits above the title and another at the end,
 * with Work's own end links (SeriesEndLinks), so the way on is there at both ends of a long sequence, and before the
 * end ones a link to the next series in the owner's order, by its cover and
 * its title; after the last series there's none. The sequence is
 * SeriesSequence, which shows the server's page and loads the rest on Show
 * more and, after a deep entry (`?photo=`, #195), Show earlier (#6); every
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
            <article aria-labelledby="series-title" data-cover={cover ? '' : undefined} style={cover ? ({ '--ratio': `${cover.image.width} / ${cover.image.height}`, '--file-width': `${cover.image.variants.w1920.webp.width}px` } as CSSProperties) : undefined}>
                <header className={styles.header}>
                    {/* A paragraph, not a nav: SiteNav is the page's one navigation landmark. */}
                    <p className={styles.back} data-no-print="">
                        <Link href={workHref} className={styles.allWork} aria-label={ALL_WORK_TOP_NAME}>
                            {ALL_WORK}
                            <LinkPending />
                        </Link>
                    </p>
                    <h1 id="series-title" className={styles.title}>
                        {keepRoads(page.authored.title)}
                    </h1>
                </header>

                {cover && (
                    <figure className={styles.stage}>
                        {/* The cover opens its photograph's Viewer too. The article's --ratio sizes the link to the photograph, so its ring fits it. */}
                        <Link
                            id={COVER_ID}
                            href={cover.href}
                            prefetch={false}
                            aria-label={coverEntryName({ title: cover.title, alt: altOf(cover.description), position: cover.position, total })}
                            className={styles.coverLink}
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
                            <LinkPending />
                        </Link>
                        <figcaption className={styles.stageNote}>
                            {cover.title === null ? 'Photograph' : keepRoads(`${cover.title},`)} {cover.position} of {total}
                        </figcaption>
                    </figure>
                )}

                {/* After the cover, so a series opens on its photograph on a phone too. On a wide screen it stands under the title, beside the cover. */}
                {page.authored.statement.length > 0 && (
                    <div className={styles.statement}>
                        {page.authored.statement.map((paragraph, index) => (
                            <p key={index}>{keepRoads(paragraph)}</p>
                        ))}
                    </div>
                )}

                {/* Keyed by revision, series, and the server's page, so a new revision's page, or another page after a refresh for
                    ?photo= (#195), starts its own sequence and drops the old one's pages. */}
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

                {/* After the photographs, for someone who has looked and wants the years and the places. */}
                <Facts facts={page.facts} total={total} />

                {/* Outside the sequence section, which SeriesSequence renders. */}
                <SeriesReturn
                    path={page.href}
                    slug={page.slug}
                    revisionId={page.catalogRevision}
                    total={total}
                    firstPosition={page.entries[0]?.position ?? 1}
                    focusPhotoId={page.focusPhotoId}
                />

                <script dangerouslySetInnerHTML={{ __html: COVER_FIRST_SCRIPT }} />

                <div className={styles.end} data-no-print="">
                    {page.next !== null && <NextSeries next={page.next} label={NEXT_SERIES} />}
                    <SeriesEndLinks workHref={workHref} allWork={ALL_WORK} />
                </div>
                <Copyright />
            </article>
        </main>
    );
}
