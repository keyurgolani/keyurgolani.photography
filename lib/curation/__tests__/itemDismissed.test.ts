// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { dismissLeaves, systemResponse, type HolderRef, type SeriesOption } from '../inbox-view';
import { DRAFT, PUBLISHED } from './curationFixtures';
import { NO_ID, oneNew } from './itemWorld';

const SERIES = [
    { id: 'ser_kutch', label: 'Kutch', visibility: 'published', members: [] },
    { id: 'ser_attic', label: 'Attic', visibility: 'draft', members: [] },
] as SeriesOption[];
const held = (...ids: string[]): HolderRef[] => ids.map((id) => (id.startsWith('rev_') ? { kind: 'revision', id } : { kind: 'series', id }));
const item = (references: HolderRef[] | null, overrides = {}) => ({ type: 'new' as const, status: 'dismissed' as const, group: 'settled' as const, photoId: 'ph_9', unplacedSeries: null, placed: null, lastApprovedSeries: null, references, ...overrides });
const said = (references: HolderRef[] | null) => systemResponse(item(references), (id) => SERIES.find((one) => one.id === id)?.label ?? id);

describe('a photograph dismissed while a series holds it (gc-1)', () => {
    it('says where it still is, never that nothing changes', () => {
        expect(said(held('ser_kutch'))).toBe('Dismissed, so it needs no decision. It is still in Kutch, and goes live with it.');
        expect(said(held('rev_a', 'ser_kutch'))).toBe('Dismissed, so it needs no decision. It is still in Kutch, and live on the site.');
        expect(said(held('rev_a'))).toBe('Dismissed, so it needs no decision. The live site shows it until you publish.');
        expect(said(null)).toBe("Dismissed, so it needs no decision. Can't tell what shows it now: a file that says so can't be read.");
        expect(said([])).toBe('Dismissed, so it needs no decision. Nothing a visitor sees changed.');
    });

    it('says before the press what dismissing leaves, with the way to its row in each series', () => {
        expect(dismissLeaves(item(held('ser_kutch', 'ser_attic'), { status: 'open' }), SERIES)).toEqual({
            text: 'Dismissing leaves it in Kutch and Attic (draft), and it goes live with them. To keep it off the site, take it out there.',
            ways: [{ name: 'Kutch', href: '/curation/series/ser_kutch#row-ph_9' }, { name: 'Attic', href: '/curation/series/ser_attic#row-ph_9' }],
        });
        expect(dismissLeaves(item(held('rev_a', 'ser_kutch'), { status: 'open' }), SERIES)?.text).toBe('Dismissing leaves it in Kutch, and live on the site. To take it off the site, take it out there and publish.');
        expect(dismissLeaves(item(held('ser_kutch')), SERIES)?.text).toBe('To keep it off the site, take it out of Kutch.');
        expect(dismissLeaves(item([], { status: 'open' }), SERIES)).toBeNull();
        expect(dismissLeaves(item(held('rev_a'), { status: 'open' }), SERIES)).toBeNull();
        // Another type's Dismiss is about its file, not about placing the photograph.
        expect(dismissLeaves(item(held('ser_kutch'), { type: 'reappeared', status: 'open' }), SERIES)).toBeNull();
    });

    it.each([DRAFT, PUBLISHED])('takes it out of nothing, and the answer names the series: %s', async (into) => {
        const w = await oneNew();
        await w.send('approve', { series: into, decorative: 'off', description: 'Boats on sand.' });
        await w.send('reopen');
        const answer = await w.send('dismiss', { reason: 'Not good enough' });
        const { title, photoIds } = await w.series(into);
        expect(photoIds).toContain(w.photoId);
        expect(answer).toMatchObject({ status: 'done', message: `Dismissed. ${title} still holds this photograph, since dismissing takes it out of no series.` });
        expect(answer.status !== 'idle' && answer.message).not.toMatch(NO_ID);
        expect((await w.detail()).references).toContainEqual({ kind: 'series', id: into });
    });

    it('says only that it was dismissed when nothing holds it', async () => {
        const w = await oneNew();
        expect(await w.send('dismiss', { reason: 'Blurred' })).toMatchObject({ status: 'done', message: 'Dismissed.' });
    });
});
