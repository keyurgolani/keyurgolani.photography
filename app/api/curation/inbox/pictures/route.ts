import { requireCurator } from '@/lib/curation/auth';
import { loadInboxPictures } from '@/lib/curation/inbox';
import { INBOX_PAGE_SIZE } from '@/lib/curation/inbox-list';

/**
 * The thumbnails of the Inbox's rows that were still being made when the page
 * loaded, which its list asks for every 10 s until each settles
 * (app/curation/inbox/ArrivingPicture.tsx). It takes one page of items at
 * most, each as `item`, and answers a curator-only thumbnail URL, as the page
 * itself holds, or null for a picture that can't be made. Never a path or a
 * file name.
 *
 * As the summary beside it: requireCurator() runs first, before the query or
 * the data root is read, proxy.ts has already answered a request without a
 * session with a 401, it takes GET only, and every answer is `no-store`.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const HEADERS = { 'Cache-Control': 'private, no-store', 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff' };

const EVENT_ID_RE = /^evt_[0-9a-f]{24}$/;

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: HEADERS });

export async function GET(request: Request): Promise<Response> {
    await requireCurator({ read: true });
    const { searchParams } = new URL(request.url);
    const items = searchParams.getAll('item');
    if ([...searchParams.keys()].some((name) => name !== 'item') || items.length === 0 || items.length > INBOX_PAGE_SIZE || !items.every((id) => EVENT_ID_RE.test(id))) return answer(400, { error: 'bad-query' });
    try {
        const pictures = await loadInboxPictures(items);
        return pictures === null ? answer(503, { state: 'not-ready' }) : answer(200, { pictures });
    } catch (error) {
        // A read error can name a host path, so the answer says only that it failed. The server log keeps the rest.
        console.error('[curation] The inbox pictures could not be read:', error);
        return answer(500, { error: 'unreadable' });
    }
}
