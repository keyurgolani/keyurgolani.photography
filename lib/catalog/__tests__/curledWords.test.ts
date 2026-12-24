// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { publishedHomeOf } from '../projections/home';
import { seriesPageOf } from '../projections/series';
import { leadShareOf } from '../projections/share';
import { viewerPhotoOf } from '../projections/viewer';
import { workCatalogOf } from '../projections/work';
import { createCatalogReader, createRouteBuilder } from '../reader';
import { buildTestCatalog } from '../testing';

// Every word of the owner's that a screen, a page's title, a link preview or a screen reader gets is curled
// (lib/site/curly.ts), and the revision it came from still holds what was typed.

const id = (n: number) => `ph_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PHOTOS = [id(1), id(2)];
const REVISION = `rev_${'e'.repeat(64)}`;
const TYPED = `It's "typed"`;
const SHOWN = 'It’s “typed”';

describe("the owner's words", () => {
    it('leave every projection curled, and the catalog as typed', async () => {
        const series = (slug: string, photoIds: string[]) => ({
            id: `ser_${slug}`,
            slug,
            title: `${TYPED} ${slug}`,
            shortStatement: `${TYPED} short.`,
            statement: `${TYPED} first.\n\n${TYPED} second.`,
            photoIds,
            chapters: [{ id: 'one', title: `${TYPED} chapter`, startPhotoId: photoIds[0] }],
        });
        const { content } = await buildTestCatalog({
            seed: 93,
            photos: PHOTOS.map((photoId) => ({
                id: photoId,
                title: `${TYPED} title`,
                caption: `${TYPED} note.`,
                location: `${TYPED} place`,
                alt: { kind: 'described' as const, text: `${TYPED} description.`, reviewed: true },
            })),
            series: [series('first', [PHOTOS[0]]), series('second', [PHOTOS[1]])],
            featuredSeriesIds: ['ser_first'],
        });
        const typed = JSON.stringify(content);
        const reader = createCatalogReader(content, { revisionId: REVISION, revisionNumber: 1 });
        const source = { ...reader, revisionId: REVISION };
        const routes = createRouteBuilder();
        const shown = {
            home: publishedHomeOf(source, routes, () => 0),
            work: workCatalogOf(source, routes),
            series: seriesPageOf(source, 'first', routes),
            viewer: viewerPhotoOf(source, 'first', PHOTOS[0]),
            share: leadShareOf(source),
        };
        for (const [screen, value] of Object.entries(shown)) {
            const strings: string[] = [];
            JSON.stringify(value, (_key, held: unknown) => {
                if (typeof held === 'string') strings.push(held);
                return held;
            });
            expect(strings.filter((held) => /['"]/.test(held)), screen).toEqual([]);
            expect(strings.filter((held) => held.includes(SHOWN)).length, screen).toBeGreaterThan(0);
        }
        // Title, statement twice, chapter, place, entry and cover words, next series, tab and preview.
        expect(JSON.stringify(shown.series).split('It’s').length - 1).toBeGreaterThan(9);
        expect(JSON.stringify(content)).toBe(typed);
    });
});
