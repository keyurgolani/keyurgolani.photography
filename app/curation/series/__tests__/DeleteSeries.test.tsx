import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SeriesActionState, SeriesDetail } from '@/lib/curation/series-view';

// Delete on a series' page: why not while it holds photographs, one question that names what goes, and the page that
// follows, with any words this tab still held.

const sent = vi.hoisted(() => ({ forms: [] as Record<string, string>[], answer: null as SeriesActionState | null }));
vi.mock('../actions', () => ({
    deleteSeries: async (_previous: SeriesActionState, form: FormData) => {
        sent.forms.push(Object.fromEntries([...form].map(([name, value]) => [name, String(value)])));
        return sent.answer ?? { status: 'done', action: 'delete', seriesId: 'ser_harbor', message: 'Deleted.', serial: sent.forms.length };
    },
    putBackSeries: async (_previous: SeriesActionState, form: FormData) => {
        sent.forms.push(Object.fromEntries([...form].map(([name, value]) => [name, String(value)])));
        return sent.answer ?? { status: 'done', action: 'undelete', seriesId: 'ser_harbor', message: 'Back.', serial: sent.forms.length };
    },
}));
const { default: BackNotice } = await import('../BackNotice');
const { default: DeleteSeries } = await import('../DeleteSeries');
const { default: DeletedSeries } = await import('../DeletedSeries');
const { holdsDrafts, rememberDraft } = await import('../../inbox/journey');

const LIVE = `rev_${'b'.repeat(64)}`;
const detail = (overrides: Partial<SeriesDetail> = {}): SeriesDetail => ({ id: 'ser_harbor', version: 4, title: 'Harbor', slug: 'harbor', statement: '', shortStatement: '', visibility: 'published', photoCount: 0, carriedOver: false, inWorkOrder: true, hasCover: false, goes: { live: true, wasPublic: true, onHome: true, onlyOnHome: true }, ...overrides });
const show = (overrides?: Partial<SeriesDetail>) => render(<DeleteSeries detail={detail(overrides)} activeRevisionId={LIVE} />);
const GONE = { seriesId: 'ser_harbor', title: 'Harbor', live: false, wasPublic: false, version: 5, activeRevisionId: LIVE, canPutBack: true };
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })));

beforeEach(() => {
    sent.forms = [];
    sent.answer = null;
    window.sessionStorage.clear();
});

describe('Delete this series', () => {
    it("says why it can't while it holds photographs, with the way to take them out, and offers no button", () => {
        show({ photoCount: 12, goes: undefined });
        const section = screen.getByRole('region', { name: 'Delete this series' });
        expect(section).toHaveTextContent("It holds 12 photographs, so it can't be deleted. Take them all out of its sequence first. They stay in the library.");
        expect(within(section).getByRole('link', { name: 'Go to its sequence' })).toHaveAttribute('href', '#sequence-heading');
        expect(within(section).queryByRole('button')).toBeNull();
    });

    it('asks once, naming the series and what goes with it, and sends what the question said', async () => {
        show();
        await press('Delete series');
        expect(sent.forms).toEqual([]);
        const question = screen.getByText('Delete the series Harbor? Its words go with it, and its places on Work and Home. No photograph is deleted.');
        expect(question).toHaveFocus();
        const group = screen.getByRole('group', { name: /^Delete the series Harbor\?/ });
        expect(group).toHaveTextContent('Visitors go on seeing it until you publish. Then its page, /work/harbor, is gone.');
        expect(group).toHaveTextContent('You can put it back until you publish, and after that from History.');
        expect(group).toHaveTextContent("It's the only series Home features, so choose another before you publish.");
        await press('Yes, delete it');
        expect(sent.forms).toEqual([{ seriesId: 'ser_harbor', version: '4', base: LIVE, onWork: 'yes', onHome: 'yes' }]);
    });

    it('cancels back to its button, and says only what is so for a series nobody has seen', async () => {
        show({ inWorkOrder: false, visibility: 'draft', goes: { live: false, wasPublic: false, onHome: false, onlyOnHome: false } });
        await press('Delete series');
        expect(screen.getByRole('group')).toHaveTextContent("Delete the series Harbor? Its words go with it. No photograph is deleted.It isn't on the site, so visitors see no change.You can put it back until you next publish or restore a revision, but not after that.");
        await press('Cancel');
        expect(screen.queryByRole('group')).toBeNull();
        expect(screen.getByRole('button', { name: 'Delete series' })).toHaveFocus();
        expect(sent.forms).toEqual([]);
    });

    it('shows a refusal alone, with the way on, and takes the focus to it', async () => {
        sent.answer = { status: 'stale', action: 'delete', seriesId: 'ser_harbor', message: "This series holds 1 photograph now, so it wasn't deleted.", serial: 1 };
        const { rerender } = show();
        await press('Delete series');
        await press('Yes, delete it');
        expect(screen.getByRole('status')).toHaveTextContent("This series holds 1 photograph now, so it wasn't deleted.");
        expect(screen.getByRole('status')).toHaveFocus();
        expect(screen.queryByRole('group', { name: /^Delete the series/ })).toBeNull();
        expect(screen.queryByText('It holds no photographs, so it can be deleted.')).toBeNull();
        expect(screen.getByRole('link', { name: 'Refresh' })).toBeInTheDocument();
        rerender(<DeleteSeries detail={detail({ version: 5, photoCount: 1, goes: undefined })} activeRevisionId={LIVE} />);
        expect(screen.queryByRole('button', { name: 'Yes, delete it' })).toBeNull();
        expect(screen.getByRole('region')).toHaveTextContent("It holds 1 photograph, so it can't be deleted. Take it out of its sequence first. It stays in the library.");
    });
});

describe("a deleted series' page", () => {
    it('says it was deleted and what visitors see, and takes the focus only where Delete was pressed', async () => {
        const { unmount } = render(<DeletedSeries {...GONE} live />);
        const heading = () => screen.getByRole('heading', { name: 'Harbor was deleted' });
        expect(heading()).not.toHaveFocus();
        expect(screen.getByRole('main')).toHaveTextContent('It leaves the site when you publish. Until then visitors still see it. No photograph was deleted.');
        unmount();
        const page = show();
        await press('Delete series');
        await press('Yes, delete it');
        page.unmount();
        render(<DeletedSeries {...GONE} />);
        expect(heading()).toHaveFocus();
        expect(screen.getByRole('main')).toHaveTextContent("It's gone from the draft, and was never on the site, so visitors see no change. No photograph was deleted.");
    });

    it('shows words typed in this tab and never saved, until each is let go', async () => {
        rememberDraft('ser_harbor', 'what it was typed over', { statement: 'Typed and not saved.' });
        rememberDraft('visibility:ser_harbor', 'published', { visibility: 'hidden' });
        render(<DeletedSeries {...GONE} />);
        expect(screen.getByRole('group', { name: 'The statement typed here and not saved' })).toHaveTextContent('Typed and not saved.');
        expect(holdsDrafts()).toBe(true);
        await press('Discard: statement');
        expect(screen.queryByRole('group')).toBeNull();
        expect(holdsDrafts()).toBe(false);
    });

    it('puts it back in one press, and the series page that follows says where it is and takes the focus', async () => {
        const gone = render(<DeletedSeries {...GONE} />);
        await press('Put it back');
        expect(sent.forms).toEqual([{ seriesId: 'ser_harbor', version: '5', base: LIVE }]);
        gone.unmount();
        const back = render(<BackNotice detail={detail()} />);
        const said = screen.getByText('Harbor is back in the draft, on Work and featured on Home. Nothing is public until you publish.');
        expect(said).toHaveFocus();
        back.unmount();
        // Only there: another tab, or the next visit, says nothing.
        const { container } = render(<BackNotice detail={detail()} />);
        expect(container).toBeEmptyDOMElement();
    });

    it('says it is gone from the site once that was published, with the way to History only where a revision had it', () => {
        const { rerender } = render(<DeletedSeries {...GONE} wasPublic canPutBack={false} />);
        expect(screen.getByRole('main')).toHaveTextContent("It's gone from the draft and the site. No photograph was deleted.To bring it back, restore a revision that had it, in History.");
        expect(screen.getByRole('link', { name: 'Open History' })).toHaveAttribute('href', '/curation/publish#history');
        rerender(<DeletedSeries {...GONE} canPutBack={false} />);
        expect(screen.queryByRole('link', { name: 'Open History' })).toBeNull();
        expect(screen.getByRole('main')).not.toHaveTextContent('until you publish');
    });

    it("offers no way back once there's none, and says why a press was refused", async () => {
        const { unmount } = render(<DeletedSeries {...GONE} canPutBack={false} />);
        expect(screen.queryByRole('button', { name: 'Put it back' })).toBeNull();
        unmount();
        sent.answer = { status: 'stale', action: 'undelete', seriesId: 'ser_harbor', message: 'The delete was published.', serial: 1 };
        render(<DeletedSeries {...GONE} />);
        await press('Put it back');
        expect(screen.getByRole('status')).toHaveTextContent('The delete was published.');
        expect(screen.getByRole('status')).toHaveFocus();
    });
});
