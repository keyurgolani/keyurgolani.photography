import sharp from 'sharp';
import { sizeHeaders } from '../http/contentLength';
import { SHARE_SIZE, type ShareFrame } from './shareFrame';

/** The site's dark ground, the share card's too. */
const GROUND = '#080a09';
/** Drawn pictures kept in memory, about 200 KB each. A crawler asks for few. */
const KEPT_CARDS = 48;

/**
 * Draw a share picture from a published variant's bytes: a JPEG, which every
 * app reads, with no metadata, since Sharp writes none unless asked.
 */
export async function drawShareCard(source: Buffer, frame: ShareFrame): Promise<Buffer> {
    const { width, height } = SHARE_SIZE;
    let card = sharp(source);
    if (frame === 'whole') {
        card = card.resize(width, height, { fit: 'contain', background: GROUND });
    } else {
        const size = await card.metadata();
        const scale = Math.max(width / size.width, height / size.height);
        const [w, h] = [Math.max(width, Math.round(size.width * scale)), Math.max(height, Math.round(size.height * scale))];
        const [x, y] = frame.split('-').map(Number);
        card = card.resize(w, h, { fit: 'fill' }).extract({ left: Math.round(((w - width) * x) / 100), top: Math.round(((h - height) * y) / 100), width, height });
    }
    return card.flatten({ background: GROUND }).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
}

const cards = new Map<string, Promise<Buffer>>();
let last: Promise<unknown> = Promise.resolve();

/** The picture for `key`, which names the source's bytes and the frame: drawn once, one at a time, and tried again after a failure. */
export function shareCard(key: string, source: Buffer, frame: ShareFrame): Promise<Buffer> {
    const kept = cards.get(key);
    if (kept) return kept;
    const drawn = last.then(() => drawShareCard(source, frame));
    cards.set(key, drawn);
    last = drawn.catch(() => cards.delete(key));
    if (cards.size > KEPT_CARDS) cards.delete(cards.keys().next().value as string);
    return drawn;
}

/** The answer for a drawn picture, with the caching its source has. */
export async function shareResponse(request: Request, { key, source, frame, cacheControl }: { key: string; source: Buffer; frame: ShareFrame; cacheControl: string }): Promise<Response> {
    const etag = `"${key}"`;
    const headers = { 'Cache-Control': cacheControl, ETag: etag, 'X-Content-Type-Options': 'nosniff' };
    if (request.headers.get('if-none-match')?.split(',').some((tag) => tag.trim().replace(/^W\//, '') === etag)) return new Response(null, { status: 304, headers });
    try {
        const data = await shareCard(key, source, frame);
        return new Response(data as Uint8Array<ArrayBuffer>, { status: 200, headers: { ...headers, 'Content-Type': 'image/jpeg', ...sizeHeaders(data.length) } });
    } catch (error) {
        console.warn(`[media] Could not draw the share picture ${key}: ${(error as Error).message}`);
        return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
    }
}
