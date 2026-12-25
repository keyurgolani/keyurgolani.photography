import type { Metadata, ResolvingMetadata } from 'next';
import { headers } from 'next/headers';
import Failed from '@/components/site/Failed';
import KeepOnTurn from '@/components/site/KeepOnTurn';
import BackTravel from '@/components/site/BackTravel';
import KeepPlace from '@/components/site/KeepPlace';
import SiteNav from '@/components/site/SiteNav';
import SeriesCatalog from '@/components/work/SeriesCatalog';
import WorkFoot from '@/components/work/WorkFoot';
import { leadShareOf } from '@/lib/catalog/projections/share';
import { workRouteOf } from '@/lib/catalog/projections/work';
import { CatalogUnavailableError, getActiveCatalog, publicRoutes } from '@/lib/catalog/public-reader';
import { pageMetadata } from '@/lib/site/metadata';

// Per request, never at build: the image builds with no data root, so a build-time read would freeze Work.
export const dynamic = 'force-dynamic';

const readWork = async () => {
    const catalog = await getActiveCatalog();
    return { ...workRouteOf(catalog, publicRoutes), share: catalog.state === 'unavailable' ? null : leadShareOf(catalog.reader) };
};

/** Each request's answer, by its headers object, which Next keeps for the whole request. */
const answers = new WeakMap<object, ReturnType<typeof readWork>>();

/**
 * The page's one answer in this request, shared by the page and
 * generateMetadata, so the two never disagree. It's kept by the request, not
 * by cache(), whose scope is one render: when the page throws, Next renders
 * the error page's head in a second render, and a fresh catalog read there
 * would land Work's metadata after the error shell was sent. Next then
 * streams the title into the body, where a visitor without JavaScript keeps
 * it. Kept, the answer is there at once.
 */
async function workFor(): ReturnType<typeof readWork> {
    const request = await headers();
    let answer = answers.get(request);
    if (answer === undefined) {
        answer = readWork();
        answers.set(request, answer);
    }
    return answer;
}

/**
 * Work's own title, description, address (#3), and first cover, through the root
 * layout's title template and metadataBase. While the catalog is unavailable
 * it gives `{}`, as the series pages do, so #21's error page keeps the site's
 * defaults with its 500. Without a valid SITE_URL the base is localhost, so
 * the canonical link and og:url are left out, as on the series and Viewer
 * pages.
 */
export async function generateMetadata(_props: unknown, parent: ResolvingMetadata): Promise<Metadata> {
    const { kind, share } = await workFor();
    if (kind !== 'work') return {};
    return {
        title: 'Work',
        description: 'Photographic series by Keyur Golani.',
        ...(await pageMetadata('/work', parent, share)),
    };
}

/**
 * The series catalog (#3): the served revision's published series. With
 * nothing published, or a catalog that can't be read, it throws, so #21's
 * error page renders with its Try again.
 */
export default async function WorkPage() {
    const result = await workFor();
    switch (result.kind) {
        case 'unavailable':
            return <Failed error={new CatalogUnavailableError(result.reason)} />;
        case 'work':
            return (
                <>
                    {/* Outside main, so the nav landmark isn't part of the page's content. */}
                    <SiteNav />
                    <SeriesCatalog work={result.work} />
                    <WorkFoot />
                    <BackTravel />
                    <KeepPlace />
                    <KeepOnTurn />
                </>
            );
    }
}
