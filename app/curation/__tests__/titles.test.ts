// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

// What the browser's tab says on an item and a series (m-280): its own name first, and the screen's when there's none to say.

const reads = vi.hoisted(() => ({ guard: vi.fn(async () => ({})), item: vi.fn(), series: vi.fn() }));
vi.mock('@/lib/curation/auth', () => ({ requireCurator: reads.guard }));
vi.mock('@/lib/curation/inbox', () => ({ loadInbox: vi.fn(), loadItemName: reads.item }));
vi.mock('@/lib/curation/series-form', () => ({ loadSeriesDetail: reads.series }));
vi.mock('../CuratorHeader', () => ({ default: () => null }));
vi.mock('../inbox/InboxList', () => ({ default: () => null }));
vi.mock('../inbox/InboxDetailView', () => ({ default: () => null }));
vi.mock('../inbox/InboxWatch', () => ({ default: () => null }));
vi.mock('../series/ChapterEditor', () => ({ default: () => null }));
vi.mock('../series/CoverForm', () => ({ default: () => null }));
vi.mock('../series/DescribeView', () => ({ default: () => null }));
vi.mock('../series/SequenceEditor', () => ({ default: () => null }));
vi.mock('../series/SeriesEditForm', () => ({ default: () => null }));

const inbox = await import('../inbox/page');
const series = await import('../series/[seriesId]/page');
const inboxTitle = async (query: Record<string, string>) => (await inbox.generateMetadata({ searchParams: Promise.resolve(query) })).title;
const seriesMeta = (query: Record<string, string> = {}) => series.generateMetadata({ params: Promise.resolve({ seriesId: 'ser_harbor' }), searchParams: Promise.resolve(query) });

beforeEach(() => vi.clearAllMocks());

describe("the curator's tab titles", () => {
    it("lead with the open item's file, and stay the Inbox's on the list or for an item with no name", async () => {
        reads.item.mockResolvedValueOnce('DSC_8123.jpg').mockResolvedValueOnce(null);
        expect(await inboxTitle({ item: 'evt_1' })).toBe('DSC_8123.jpg · Inbox');
        expect(await inboxTitle({ item: 'evt_2' })).toBe('Curation inbox');
        expect(await inboxTitle({ status: 'open' })).toBe('Curation inbox');
        expect(reads.item).toHaveBeenCalledTimes(2);
    });

    it("lead with the series' title, and stay the screen's when it can't be read", async () => {
        reads.series.mockResolvedValueOnce({ state: 'ready', detail: { title: 'Winter Lights' } });
        expect(await seriesMeta()).toEqual({ title: 'Winter Lights · Series', robots: { index: false, follow: false } });
        reads.series.mockResolvedValueOnce({ state: 'ready', detail: { title: 'Winter Lights' } });
        expect((await seriesMeta({ describe: '1' })).title).toBe('Winter Lights · Descriptions');
        reads.series.mockResolvedValueOnce({ state: 'not-found' });
        expect((await seriesMeta()).title).toBe('Page not found');
        reads.series.mockRejectedValueOnce(new Error('/a/host/path'));
        expect((await seriesMeta()).title).toBe('Curation series');
    });

    it('read nothing for a request the curator check refuses', async () => {
        reads.guard.mockRejectedValue(new Error('refused'));
        await expect(inboxTitle({ item: 'evt_1' })).rejects.toThrow('refused');
        await expect(seriesMeta()).rejects.toThrow('refused');
        expect(reads.item).not.toHaveBeenCalled();
        expect(reads.series).not.toHaveBeenCalled();
    });
});
