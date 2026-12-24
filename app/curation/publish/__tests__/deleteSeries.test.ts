// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isDeletedSeries } from '@/lib/catalog/deleted-series';
import { readRevisionFile } from '@/lib/catalog/repository';
import { rollback } from '@/lib/catalog/rollback';
import type { AuthoredSeries } from '@/lib/catalog/types';
import { readActivePointer, readAuthoredRecord } from '@/lib/catalog/working-layer';
import { writeAuthoredRecord } from '@/lib/catalog/working-layer-writer';
import { loadInbox } from '@/lib/curation/inbox';
import { loadSeriesDetail, runSeriesAction } from '@/lib/curation/series-form';
import type { LedgerRow } from '@/lib/curation/publish-facts';
import { setDataDir } from '@/test/helpers/tempDataRoot';
import { createPublishFixture, fixBoth, LOW_TIDE, publishFromCli, SALT_ROADS, type PublishFixture } from '@/test/helpers/publishFixture';

// q-delete-series, past the draft: what Publish says of a deleted series, that it publishes, and that a restore of a
// revision that had it brings it whole, on Work and Home as it was.

vi.mock('@/lib/curation/auth', async (importOriginal) => ({ ...(await importOriginal<object>()), requireCurator: async () => ({}) }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
const quiet = { log: () => undefined };
const { loadPublishPage } = await import('../load');
const { loadHistoryView } = await import('../history-load');
const { publishAction } = await import('../actions');

let fixture: PublishFixture;
let restore: () => void;

beforeEach(async () => {
    fixture = await createPublishFixture();
    restore = setDataDir(fixture.root);
}, 60_000);

afterEach(async () => {
    restore();
    await fixture.cleanup();
});

const seriesOf = async (id: string) => (await readAuthoredRecord(fixture.root, 'series', id)) as AuthoredSeries;
const siteOf = async () => (await readAuthoredRecord(fixture.root, 'site', 'site'))!;
const live = async () => (await readActivePointer(fixture.root))!.revisionId;

let shown: string[] = [];

/** Everything ready to publish, then Low Tide Hours emptied and deleted, as its page does. */
async function deleteLowTide(): Promise<void> {
    await fixBoth(fixture);
    await publishFromCli(fixture);
    const before = await seriesOf(LOW_TIDE);
    shown = (await siteOf()).seriesOrder;
    const emptied = await writeAuthoredRecord({ ...before, photoIds: [], chapters: [], cover: null, openingPhotoId: undefined } as never, { expectedVersion: before.version, root: fixture.root, review: { baseRevisionId: await live(), origin: 'curator', actor: 'curator:web', reviewedAt: new Date().toISOString() } });
    const page = await loadSeriesDetail(LOW_TIDE);
    if (page.state !== 'ready') throw new Error(page.state);
    expect(page.detail.goes).toEqual({ live: true, wasPublic: true, onHome: true, onlyOnHome: false });
    const form = new FormData();
    for (const [name, value] of Object.entries({ seriesId: LOW_TIDE, version: emptied.version, base: await live(), onWork: 'yes', onHome: 'yes' })) form.set(name, String(value));
    expect(await runSeriesAction('delete', form)).toMatchObject({ status: 'done' });
}

describe('a deleted series that was public', { timeout: 60_000 }, () => {
    it('is said in plain words on Publish, publishes, and keeps its web address', async () => {
        await deleteLowTide();
        const { slug } = await seriesOf(LOW_TIDE);
        expect(slug).toBe('low-tide-hours');
        expect(await loadSeriesDetail(LOW_TIDE)).toMatchObject({ state: 'deleted', title: 'Low Tide Hours', live: true, canPutBack: true });
        const page = await loadPublishPage();
        if (page.state !== 'ready') throw new Error(page.state);
        const rows: LedgerRow[] = [...page.view.ledger.authored, ...page.view.ledger.derived, ...page.view.ledger.health];
        const row = rows.find((entry) => entry.summary === 'You deleted Low Tide Hours, so it leaves the site');
        expect(row, rows.map((entry) => entry.summary).join(' | ')).toMatchObject({ kind: 'Removed', review: 'reviewed', blocks: false, detail: expect.stringMatching(/^Reviewed on /) });
        // The panel shows Work as it will be, not as it is.
        expect(page.view.panel.draftSrc).toMatch(/\/site\/work$/);
        expect(page.view.panel.count).toBe('Work, without Low Tide Hours.');
        expect(row!.putBack).toEqual({ seriesId: LOW_TIDE, version: (await seriesOf(LOW_TIDE)).version, name: 'Low Tide Hours' });
        // Its own page is gone, so nothing sends the owner there.
        expect(JSON.stringify(rows)).not.toContain(`/curation/series/${LOW_TIDE}`);
        expect(page.view.blockers).toEqual([]);
        // A new series can't take an address a restore needs.
        const typed = new FormData();
        for (const [name, value] of Object.entries({ base: await live(), title: 'Tides', slug })) typed.set(name, value);
        expect(await runSeriesAction('create', typed)).toMatchObject({ status: 'invalid', field: 'slug', message: expect.stringMatching(/^A series you deleted had that web address/) });
        const same = new FormData();
        for (const [name, value] of Object.entries({ base: await live(), title: 'Low Tide Hours' })) same.set(name, value);
        expect(await runSeriesAction('create', same)).toMatchObject({ status: 'done', message: 'Made Low Tide Hours, a draft. Its web address is /work/low-tide-hours-2, since the Low Tide Hours you deleted keeps the old one. Nothing is public until you publish.' });
        const inbox = await loadInbox(null);
        if (inbox.state !== 'ready') throw new Error(inbox.state);
        expect(inbox.series.map((option) => option.id)).not.toContain(LOW_TIDE);
        expect(inbox.gone).toEqual([{ id: LOW_TIDE, label: 'Low Tide Hours' }]);

        await publishFromCli(fixture);
        const { content } = (await readRevisionFile(fixture.root, await live()))!;
        expect(content.series.map((entry) => entry.id)).not.toContain(LOW_TIDE);
        expect(isDeletedSeries(await seriesOf(LOW_TIDE))).toBe(true);
        // Published, it's History's to bring back.
        expect(await loadSeriesDetail(LOW_TIDE)).toMatchObject({ state: 'deleted', live: false, wasPublic: true, canPutBack: false });
        const late = new FormData();
        for (const [name, value] of Object.entries({ seriesId: LOW_TIDE, version: (await seriesOf(LOW_TIDE)).version, base: await live() })) late.set(name, String(value));
        expect(await runSeriesAction('undelete', late)).toMatchObject({ status: 'stale', message: expect.stringMatching(/^The delete was published/) });
    });

    it('is put back from its row on Publish, in its place on Work and Home, however late in the draft', async () => {
        await deleteLowTide();
        const home = (await readRevisionFile(fixture.root, await live()))!.content.site.featuredSeriesIds;
        // Writes since have let the versions from before the delete go: the live revision still says where it was.
        const site = await siteOf();
        for (const version of [site.version, site.version + 1]) await writeAuthoredRecord({ ...(await siteOf()) } as never, { expectedVersion: version, root: fixture.root });
        expect((await siteOf()).version).toBe(site.version + 2);
        const page = await loadPublishPage();
        if (page.state !== 'ready') throw new Error(page.state);
        const row = page.view.ledger.authored.find((entry) => entry.putBack)!;
        const form = new FormData();
        for (const [name, value] of Object.entries({ intent: 'put-back-series', rowId: row.id, seriesId: row.putBack!.seriesId, version: row.putBack!.version, active: await live() })) form.set(name, String(value));
        const start = { serial: 0, intent: null, answer: null, result: null };
        const said = (await publishAction(start, form)).answer;
        expect(said).toEqual({ kind: 'reverted', text: 'Low Tide Hours is back in the draft, on Work and featured on Home. Check it again before you publish.' });
        expect((await seriesOf(LOW_TIDE)).visibility).toBe('published');
        expect((await siteOf()).seriesOrder).toEqual(shown);
        expect((await siteOf()).featuredSeriesIds).toEqual(home);
        // A second press finds it back, and writes nothing.
        const { version } = await seriesOf(LOW_TIDE);
        expect((await publishAction(start, form)).answer).toEqual(said);
        expect((await seriesOf(LOW_TIDE)).version).toBe(version);
    });

    it('is left off Home by a restore of a revision that featured it, which nothing on Publish could settle', async () => {
        await fixBoth(fixture);
        await publishFromCli(fixture);
        const featured = await live();
        const before = await siteOf();
        await writeAuthoredRecord({ ...before, featuredSeriesIds: before.featuredSeriesIds.filter((id) => id !== LOW_TIDE) } as never, { expectedVersion: before.version, root: fixture.root, review: { baseRevisionId: featured, origin: 'curator', actor: 'curator:web', reviewedAt: new Date().toISOString() } });
        await publishFromCli(fixture);
        const without = await live();
        const record = await seriesOf(LOW_TIDE);
        const emptied = await writeAuthoredRecord({ ...record, photoIds: [], chapters: [], cover: null, openingPhotoId: undefined } as never, { expectedVersion: record.version, root: fixture.root });
        const form = new FormData();
        for (const [name, value] of Object.entries({ seriesId: LOW_TIDE, version: emptied.version, base: without, onWork: 'yes', onHome: 'no' })) form.set(name, String(value));
        expect(await runSeriesAction('delete', form)).toMatchObject({ status: 'done' });
        await rollback({ dataRoot: fixture.root, revisionId: featured, expectedActiveRevisionId: without, actor: 'keyur', reason: 'test', logger: quiet });
        expect(isDeletedSeries(await seriesOf(LOW_TIDE))).toBe(true);
        expect((await siteOf()).featuredSeriesIds).not.toContain(LOW_TIDE);
        const page = await loadPublishPage();
        if (page.state !== 'ready') throw new Error(page.state);
        // Only the usual question after a restore, which Publish itself settles in one press; not a series Home can't show.
        expect(page.view.blockers.map(({ field, link }) => [field, link.type])).toEqual([['featured series', 'restamp']]);
        expect(JSON.stringify(page.view.blockers)).not.toContain('is not a published series');
    });

    it('comes back whole when an earlier revision is restored, and goes again when the later one is', async () => {
        await deleteLowTide();
        const had = await live();
        const published = (await readRevisionFile(fixture.root, had))!.content;
        await publishFromCli(fixture);
        const without = await live();
        await rollback({ dataRoot: fixture.root, revisionId: had, expectedActiveRevisionId: without, actor: 'keyur', reason: 'test', logger: quiet });
        const back = await seriesOf(LOW_TIDE);
        const was = published.series.find((entry) => entry.id === LOW_TIDE)!;
        expect(back).toMatchObject({ visibility: 'published', title: was.title, slug: was.slug, statement: was.statement, photoIds: was.photoIds });
        expect(back.conflicts ?? []).toEqual([]);
        expect(await loadSeriesDetail(LOW_TIDE)).toMatchObject({ state: 'ready' });
        const site = await siteOf();
        expect(site.seriesOrder).toEqual(shown);
        expect(site.featuredSeriesIds).toEqual(published.site.featuredSeriesIds);
        expect(site.featuredSeriesIds).toContain(SALT_ROADS);
        const page = await loadPublishPage();
        if (page.state !== 'ready') throw new Error(page.state);
        expect(page.view.kind).toBe('nothing');
        // Forward again it's Hidden, not deleted, and the dialog says so before it's asked.
        const { plans } = await loadHistoryView(fixture.root, { draftPending: false });
        const forward = Object.values(plans).find((plan) => plan.revisionId === without)!;
        expect(forward.draftNote).toContain('Low Tide Hours stays in it as Hidden, with its photographs, even if you had deleted it.');
        await rollback({ dataRoot: fixture.root, revisionId: without, expectedActiveRevisionId: had, actor: 'keyur', reason: 'test', logger: quiet });
        expect(await seriesOf(LOW_TIDE)).toMatchObject({ visibility: 'hidden', photoIds: was.photoIds });
        expect(await loadSeriesDetail(LOW_TIDE)).toMatchObject({ state: 'ready' });
    });
});
