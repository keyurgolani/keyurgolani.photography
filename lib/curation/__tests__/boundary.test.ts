// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { importGraph } from '../../../test/helpers/importGraph';
import { isCuratorFile } from '../../../test/helpers/routeInventory';
import { REPO_ROOT } from '../../../test/helpers/runTsx';

/**
 * No public page, route handler, or the proxy may load a curation module
 * other than 14-2's `lib/curation/auth/`, the boundary itself, or any of the
 * curator's own files, so no public route or API can reveal an inbox item or
 * offer a curator control. The curator's files, under `/curation` and
 * `/api/curation` by URL, are 14-3's inbox, #16's preview and Publish screen, #15's History on it, and #150's Series screen, and the route-inventory test
 * (__tests__/routeInventory.test.ts) checks every one of them is guarded.
 */

const AUTH = 'lib/curation/auth/';

function appFiles(): string[] {
    return fs.readdirSync(path.join(REPO_ROOT, 'app'), { recursive: true, encoding: 'utf8' })
        .map((name) => `app/${name.split(path.sep).join('/')}`)
        .filter((name) => /\.(?:ts|tsx)$/.test(name) && !name.includes('__tests__'));
}

/** Every app/ file outside the curator's URLs, plus the proxy and instrumentation, which every request reaches. */
function publicEntries(): string[] {
    return [...appFiles().filter((file) => !isCuratorFile(file)), 'proxy.ts', 'instrumentation.ts'].sort();
}

/** What `entry` loads that only the curator may: a curation module but the auth boundary, or a curator file. */
const curationModules = (entry: string) =>
    importGraph(entry).files.filter((file) => (file.startsWith('lib/curation/') && !file.startsWith(AUTH)) || (file !== entry && isCuratorFile(file)));

describe('the public routes', () => {
    it('include every route handler and page', () => {
        expect(publicEntries()).toEqual(expect.arrayContaining(['app/api/ready/route.ts', 'app/page.tsx', 'app/work/page.tsx', 'proxy.ts']));
    });

    it.each(publicEntries())('%s reaches no curation module but the auth boundary', (entry) => {
        expect(curationModules(entry)).toEqual([]);
    });

    it('reach an auth boundary that loads no other curation module', () => {
        for (const entry of ['lib/curation/auth/index.ts', 'lib/curation/auth/policy.ts', 'lib/curation/auth/login.ts']) expect(curationModules(entry)).toEqual([]);
    });

    // By URL, as the route inventory decides it, so a route group or a parallel slot counts too.
    it("leave the curator only its own files, 14-2b's login, 14-3's inbox, #16's preview and Publish screen, #15's History on it, and #150's Series screen", () => {
        const curator = appFiles().filter(isCuratorFile).sort();
        const preview = curator.filter((file) => file.startsWith('app/curation/preview/'));
        expect(preview).toEqual(expect.arrayContaining(['app/curation/preview/[draftId]/page.tsx', 'app/curation/preview/[draftId]/site/page.tsx']));
        expect(curator.filter((file) => !preview.includes(file))).toEqual([
            // Round five: the pictures made since the Inbox loaded, behind requireCurator().
            'app/api/curation/inbox/pictures/route.ts',
            // #14 (v2.0.0 A8): the summary the Inbox's poll reads, behind requireCurator().
            'app/api/curation/inbox/summary/route.ts',
            'app/api/curation/login/route.ts',
            'app/api/curation/logout/route.ts',
            'app/api/curation/media/[photoId]/[assetRevision]/[profileId]/[variant]/route.ts',
            'app/curation/CuratorHeader.tsx',
            // Round four: a submit button that says what its press is doing.
            'app/curation/PressButton.tsx',
            'app/curation/PressLost.tsx',
            'app/curation/SignOut.tsx',
            'app/curation/inbox/ArrivalStrip.tsx',
            // Round five: a row's picture that is still being made.
            'app/curation/inbox/ArrivingPicture.tsx',
            // #14 (v2.0.0 A8): the bulk form, the error summary, and the poll with its offline state.
            'app/curation/inbox/BulkActions.tsx',
            'app/curation/inbox/DraftNote.tsx',
            'app/curation/inbox/EmptyArrival.tsx',
            'app/curation/inbox/ErrorSummary.tsx',
            'app/curation/inbox/EventBadge.tsx',
            // The list's header and its filters' fold.
            'app/curation/inbox/FilterFold.tsx',
            // Round five: a folder's heading, which ticks its rows.
            'app/curation/inbox/FolderPick.tsx',
            // Opens the next item inside the page after an approval.
            'app/curation/inbox/InPage.tsx',
            'app/curation/inbox/InboxDetailView.tsx',
            'app/curation/inbox/InboxList.tsx',
            'app/curation/inbox/InboxWatch.tsx',
            'app/curation/inbox/ItemActions.tsx',
            'app/curation/inbox/LandOnItem.tsx',
            // #17: the library banner, which only the Inbox page loads, beside the watcher warning.
            'app/curation/inbox/LibraryNotice.tsx',
            'app/curation/inbox/LocalTime.tsx',
            'app/curation/inbox/MoreSummary.tsx',
            // Round five: New series… in the Inbox's lists of series.
            'app/curation/inbox/NewSeriesTitle.tsx',
            // Round four: words typed before an item changed, offered above the field they were typed in.
            'app/curation/inbox/OlderWords.tsx',
            'app/curation/inbox/ReturnToRow.tsx',
            // #14 (v2.0.0 A2): the watcher warning and its item pointer, which only the Inbox page and its item view load.
            'app/curation/inbox/WatcherNotice.tsx',
            'app/curation/inbox/actions.ts',
            // Round four: where the arrival strip takes the form's "Put it in … too".
            'app/curation/inbox/arrivalSlot.ts',
            'app/curation/inbox/journey.ts',
            'app/curation/inbox/loading.tsx',
            'app/curation/inbox/newSeries.ts',
            'app/curation/inbox/page.tsx',
            'app/curation/inbox/ticks.ts',
            // #14: the wait for hydration that the Inbox's bulk and item forms share.
            'app/curation/inbox/useHydrated.ts',
            // Round four: what this tab keeps of a reason, a path or a new series' title.
            'app/curation/inbox/useKeptText.ts',
            // A press that got no answer: the page stays, and PressLost says so.
            'app/curation/keepPage.ts',
            // Round four: the sign-in form's browser half, and how long a pause has left.
            'app/curation/login/LockLine.tsx',
            'app/curation/login/LoginForm.tsx',
            'app/curation/login/page.tsx',
            'app/curation/login/useLock.ts',
            'app/curation/page.tsx',
            // What the live revision changed.
            'app/curation/publish/EntryChanges.tsx',
            'app/curation/publish/HistoryContext.tsx',
            'app/curation/publish/HistorySection.tsx',
            // Round five: the approved photographs in no series.
            'app/curation/publish/InNoSeries.tsx',
            'app/curation/publish/PublishScreen.tsx',
            // One series' photographs told once, and the rows that never fold away.
            'app/curation/publish/SeriesSet.tsx',
            'app/curation/publish/actions.ts',
            'app/curation/publish/changed-load.ts',
            'app/curation/publish/comparison.tsx',
            'app/curation/publish/history-load.ts',
            'app/curation/publish/jump.ts',
            'app/curation/publish/load.ts',
            'app/curation/publish/page.tsx',
            'app/curation/publish/useInTheOpen.ts',
            // What Put it back did, on the page of the series it brought back.
            'app/curation/series/BackNotice.tsx',
            'app/curation/series/ChapterEditor.tsx',
            'app/curation/series/CoverForm.tsx',
            'app/curation/series/DeleteSeries.tsx',
            'app/curation/series/DeletedSeries.tsx',
            // Round five (curator-2): the photographs with no description, one after another, over the same form and action.
            'app/curation/series/DescribeView.tsx',
            'app/curation/series/NewSeriesForm.tsx',
            // Round four: the photographs under each list that names them.
            'app/curation/series/PhotoStrip.tsx',
            // Round four: a placed photograph's words, in its own row.
            'app/curation/series/PhotoWordsForm.tsx',
            // Round four: Move to position, in a photograph's own row.
            'app/curation/series/PlaceForm.tsx',
            'app/curation/series/SequenceEditor.tsx',
            'app/curation/series/SeriesAnswer.tsx',
            'app/curation/series/SeriesEditForm.tsx',
            'app/curation/series/SeriesList.tsx',
            'app/curation/series/Thumbnail.tsx',
            'app/curation/series/Turns.tsx',
            'app/curation/series/WorkOrder.tsx',
            'app/curation/series/[seriesId]/ViewChange.tsx',
            'app/curation/series/[seriesId]/page.tsx',
            'app/curation/series/actions.ts',
            'app/curation/series/deletePressed.ts',
            'app/curation/series/page.tsx',
            'app/curation/series/useMoves.ts',
            'app/curation/series/useOrder.ts',
            'app/curation/series/usePhotoWords.ts',
            // Keeps a step button where it was pressed.
            'app/curation/series/useStep.ts',
            'app/curation/series/useTurn.ts',
            'app/curation/series/wordsDraft.ts',
            // Round four: a required field left empty, said in the curator's own words.
            'app/curation/useMissing.ts',
        ]);
    });
});
