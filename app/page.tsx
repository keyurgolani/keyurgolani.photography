import type { Metadata, ResolvingMetadata } from 'next';
import CatalogHome from '../components/home/CatalogHome';
import { NO_SCRIPT_HOME_STYLE } from '../components/home/noScriptStyle';
import Failed from '../components/site/Failed';
import KeepPlace from '../components/site/KeepPlace';
import { artist } from '../data/artist';
import { homeStartPick } from '../lib/catalog/homePick';
import { CatalogUnavailableError, getActiveCatalog, publicRoutes } from '../lib/catalog/public-reader';
import { homeRouteOf } from '../lib/catalog/projections/home';
import { leadShareOf } from '../lib/catalog/projections/share';
import { pageMetadata } from '../lib/site/metadata';
import { aboutPortraitView } from '../lib/siteConfig/portraitVariants';

// A build-time render would freeze Home at the data root the build saw, which is none, so `/` renders per request.
// That also reads About's portrait per request, so a swapped file shows in the intro and the badge without a build.
export const dynamic = 'force-dynamic';

/**
 * Home's own address and Work's first cover as its share image, over the root layout's title and description, so a copy
 * with a tracking code counts as this page. `{}` while the catalog is
 * unavailable, as on Work: the error page keeps the site's defaults.
 */
export async function generateMetadata(_props: unknown, parent: ResolvingMetadata): Promise<Metadata> {
    const catalog = await getActiveCatalog();
    if (catalog.state === 'unavailable') return {};
    return pageMetadata('/', parent, leadShareOf(catalog.reader));
}

/**
 * `/` for the catalog as this request finds it: rendered only from the
 * served revision. With nothing published, or a catalog that can't be read,
 * it throws to app/error.tsx, and never lists the library.
 * This render picks the featured series Home starts on, at random, so the
 * first photograph, its preload and hydration all agree, with no cookie or
 * stored state.
 * The intro and the badge show About's portrait from the site config folder,
 * the same files About serves, or none without a usable one.
 */
export default async function HomePage() {
    const route = homeRouteOf(await getActiveCatalog(), publicRoutes, homeStartPick());
    if (route.kind === 'unavailable') return <Failed error={new CatalogUnavailableError(route.reason)} />;
    const portrait = await aboutPortraitView(artist.profile.name);
    return (
        <>
            <noscript>
                <style>{NO_SCRIPT_HOME_STYLE}</style>
            </noscript>
            <CatalogHome home={route.home} portrait={portrait} />
            <KeepPlace home />
        </>
    );
}
