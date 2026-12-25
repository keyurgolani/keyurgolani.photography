import type { Metadata } from 'next';
import Link from 'next/link';
import { cache } from 'react';
import { ArrowLeft } from 'lucide-react';
import CuratorHeader from '../../CuratorHeader';
import styles from '../../curator.module.css';
import BackNotice from '../BackNotice';
import ChapterEditor from '../ChapterEditor';
import CoverForm from '../CoverForm';
import DeletedSeries from '../DeletedSeries';
import DeleteSeries from '../DeleteSeries';
import DescribeView from '../DescribeView';
import SequenceEditor from '../SequenceEditor';
import SeriesEditForm from '../SeriesEditForm';
import { Turns } from '../Turns';
import series from '../series.module.css';
import ViewChange from './ViewChange';
import { requireCurator } from '@/lib/curation/auth';
import { loadSeriesDetail } from '@/lib/curation/series-form';
import { photoCountLabel, seriesName, VISIBILITY_LABEL } from '@/lib/curation/series-view';

/**
 * `/curation/series/<seriesId>` (#150): one series' sequence, which is what
 * the page is opened for most, then its title, statements and visibility, as
 * `photos edit` would open them (2a), and its cover, opening photograph and
 * chapters, as `photos sequence show` lists them (2b). It reads per request, behind requireCurator(), and writes
 * nothing; Save and every ordering form post to ../actions.ts with the
 * version this page showed. `?describe=` shows its photographs with no description one after another instead.
 */
export const dynamic = 'force-dynamic';

/** The page's one read of the series, shared with its title. */
const load = cache(loadSeriesDetail);

interface SeriesDetailPageProps {
    params: Promise<{ seriesId: string }>;
    /** `describe`: the describing view, on the photograph it names, or on the first with no description. */
    searchParams: Promise<{ describe?: string | string[] }>;
}

/** The series leads the title, so tabs and the Back list can be told apart. A read that fails is the page's to say. */
export async function generateMetadata({ params, searchParams }: SeriesDetailPageProps): Promise<Metadata> {
    await requireCurator({ read: true });
    const loaded = await load((await params).seriesId).catch(() => null);
    if (loaded?.state === 'not-found') return { title: 'Page not found', robots: { index: false, follow: false } };
    if (loaded?.state === 'deleted') return { title: `${loaded.title} was deleted · Series`, robots: { index: false, follow: false } };
    const describing = (await searchParams).describe !== undefined;
    return { title: loaded?.state === 'ready' ? `${seriesName(loaded.detail.title)} · ${describing ? 'Descriptions' : 'Series'}` : 'Curation series', robots: { index: false, follow: false } };
}

export default async function SeriesDetailPage({ params, searchParams }: SeriesDetailPageProps) {
    await requireCurator({ read: true });
    const { seriesId } = await params;
    const { describe } = await searchParams;
    let loaded: Awaited<ReturnType<typeof loadSeriesDetail>> | 'failed';
    try {
        loaded = await load(seriesId);
    } catch (error) {
        // A read error can name a host path, so the page says only that it failed. The server log keeps the rest.
        console.error('[curation] A series could not be read:', error);
        loaded = 'failed';
    }
    if (loaded !== 'failed' && loaded.state === 'not-found') {
        // Said here, behind the page's own guard, and not in a not-found.tsx, which requireCurator()'s refusals would end in too.
        return (
            <div className={styles.page}>
                <CuratorHeader active="series" />
                <main className={styles.state}>
                    <h1>That series isn&apos;t here</h1>
                    <p>The draft holds no series at this address. It may have been removed, or the link may be out of date.</p>
                    <Link className={styles.linkButton} href="/curation/series">
                        All series
                    </Link>
                </main>
            </div>
        );
    }
    if (loaded !== 'failed' && loaded.state === 'deleted') {
        return (
            <div className={styles.page}>
                <CuratorHeader active="series" />
                <DeletedSeries seriesId={seriesId} title={loaded.title} live={loaded.live} wasPublic={loaded.wasPublic} version={loaded.version} activeRevisionId={loaded.activeRevisionId} canPutBack={loaded.canPutBack} />
            </div>
        );
    }
    if (loaded !== 'failed' && loaded.state === 'ready' && describe !== undefined) {
        const { detail, order, activeRevisionId } = loaded;
        // One the address names is there though it has a description by now, as after a save whose answer was lost.
        const waiting = order.photos.filter((photo) => detail.undescribed?.includes(photo.id) || (photo.id === describe && photo.words)).map((photo) => photo.id);
        return (
            <div className={styles.page}>
                <CuratorHeader active="series" />
                <ViewChange describing name="Descriptions" />
                <main className={series.body}>
                    <Link href={`/curation/series/${encodeURIComponent(seriesId)}`} className={series.back}>
                        <ArrowLeft size={16} aria-hidden="true" />
                        {seriesName(detail.title)}
                    </Link>
                    <noscript>
                        <p className={series.lead}>Changes here need JavaScript. Nothing is written without it.</p>
                    </noscript>
                    <DescribeView seriesId={detail.id} photos={order.photos} waiting={waiting} start={waiting.find((id) => id === describe) ?? waiting[0] ?? null} activeRevisionId={activeRevisionId} />
                </main>
            </div>
        );
    }
    return (
        <div className={styles.page}>
            <CuratorHeader active="series" />
            {loaded !== 'failed' && loaded.state === 'ready' ? <ViewChange describing={false} name={seriesName(loaded.detail.title)} /> : null}
            {loaded === 'failed' || loaded.state === 'not-ready' ? (
                <main className={styles.state}>
                    <h1>This series can&apos;t be read right now</h1>
                    <p>{loaded === 'failed' ? "Something in the data root couldn't be read, so nothing is shown and nothing was written. The server log names what failed." : loaded.message}</p>
                    <a className={styles.linkButton} href={`/curation/series/${seriesId}`}>
                        Try again
                    </a>
                </main>
            ) : (
                <main className={`${series.body} ${series.detail}`}>
                    <Link href="/curation/series" className={series.back}>
                        <ArrowLeft size={16} aria-hidden="true" />
                        All series
                    </Link>
                    <h1>{seriesName(loaded.detail.title)}</h1>
                    <BackNotice detail={loaded.detail} />
                    <dl className={series.facts}>
                        <div>
                            <dt>Web address</dt>
                            <dd>/work/{loaded.detail.slug}</dd>
                        </div>
                        <div>
                            <dt>Visibility in the draft</dt>
                            <dd>{VISIBILITY_LABEL[loaded.detail.visibility]}</dd>
                        </div>
                        <div>
                            <dt>Photographs</dt>
                            <dd>{photoCountLabel(loaded.detail.photoCount)}</dd>
                        </div>
                        <div>
                            <dt>Work order</dt>
                            <dd>{loaded.detail.inWorkOrder ? 'Listed' : 'Not listed'}</dd>
                        </div>
                    </dl>
                    {/* The sequence runs far past a screen, so what's under it is a press away. */}
                    <nav className={series.jumps} aria-label="On this page">
                        <a className={styles.linkButton} href="#sequence-heading">
                            Sequence
                        </a>
                        <a className={styles.linkButton} href="#words-heading">
                            Words
                        </a>
                        <a className={styles.linkButton} href="#cover-heading">
                            Cover
                        </a>
                        <a className={styles.linkButton} href="#chapters-heading">
                            Chapters
                        </a>
                    </nav>
                    {/* Every post without it carries a "null" Origin, which the boundary refuses: said before anything is typed. */}
                    <noscript>
                        <p className={series.lead}>Changes here need JavaScript. Nothing is written without it.</p>
                    </noscript>
                    <Turns>
                        <div className={series.columns}>
                            <SequenceEditor seriesId={loaded.detail.id} order={loaded.order} undescribed={loaded.detail.undescribed} activeRevisionId={loaded.activeRevisionId} />
                            <div>
                                <section className={series.section} aria-labelledby="words-heading">
                                    <h2 id="words-heading">Words</h2>
                                    <SeriesEditForm detail={loaded.detail} activeRevisionId={loaded.activeRevisionId} />
                                </section>
                                <CoverForm seriesId={loaded.detail.id} order={loaded.order} activeRevisionId={loaded.activeRevisionId} />
                                <ChapterEditor seriesId={loaded.detail.id} order={loaded.order} activeRevisionId={loaded.activeRevisionId} />
                                <DeleteSeries detail={loaded.detail} activeRevisionId={loaded.activeRevisionId} />
                            </div>
                        </div>
                    </Turns>
                </main>
            )}
        </div>
    );
}
